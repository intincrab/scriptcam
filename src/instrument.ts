/**
 * Runs inside the page (added with `addInitScript`, so it survives navigation)
 * and reports every user-visible action to Node through a binding. Times are
 * epoch milliseconds from the event itself, on the same clock as Chrome's
 * screencast timestamps.
 *
 * It runs in iframes too, reporting in the frame's own coordinates; a scroll of
 * the frame's document comes without a target.
 *
 * This function is serialised with `toString()`: it must not reference anything
 * outside its own body.
 */
export function pageInstrument(binding: string): void {
  // Iframes report in their own coordinates; Node moves them onto the page (frames.ts).
  const flag = '__scriptcamInstalled';
  const win = window as unknown as Record<string, unknown>;
  if (win[flag]) return;
  win[flag] = true;

  const emit = (payload: object): void => {
    const fn = win[binding];
    if (typeof fn === 'function') (fn as (p: object) => unknown)(payload);
  };
  const at = (e: Event): number => performance.timeOrigin + e.timeStamp;

  const LABEL_MAX = 60;
  const clean = (s: string | null | undefined): string | undefined => {
    const v = (s ?? '').replace(/\s+/g, ' ').trim();
    if (!v) return undefined;
    return v.length > LABEL_MAX ? v.slice(0, LABEL_MAX - 1) + '…' : v;
  };

  // Inputs you type into, not checkboxes, radios, sliders or buttons (which also fire `input`).
  const TEXT_INPUTS = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number']);
  const isEditable = (el: Element): boolean =>
    (el instanceof HTMLInputElement && TEXT_INPUTS.has(el.type)) ||
    el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLElement && el.isContentEditable);

  // Elements the take redacts (see redactPage) are named "[hidden]", never by their text.
  const redacted = (el: Element): boolean => {
    const sel = win.__scriptcamRedact;
    return typeof sel === 'string' && sel !== '' && el.closest(sel) !== null;
  };

  // An element's text, with any redacted elements inside it read as "[hidden]".
  const visibleText = (el: HTMLElement): string => {
    const sel = win.__scriptcamRedact;
    const hidden = typeof sel === 'string' && sel ? Array.from(el.querySelectorAll(sel)) : [];
    if (!hidden.length) return el.innerText;
    const parts: string[] = [];
    const walk = (node: Node): void => {
      if (node instanceof Element && hidden.includes(node)) {
        parts.push(' [hidden] ');
        return;
      }
      if (node.nodeType === Node.TEXT_NODE) parts.push(node.textContent ?? '');
      else if (node instanceof Element && getComputedStyle(node).display === 'none') return;
      else node.childNodes.forEach(walk);
      if (node instanceof Element && getComputedStyle(node).display !== 'inline') parts.push(' ');
    };
    walk(el);
    return parts.join('');
  };

  const labelOf = (el: Element): string | undefined => {
    if (redacted(el)) return '[hidden]';
    const aria = el.getAttribute('aria-label');
    if (aria) return clean(aria);
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ');
      if (clean(text)) return clean(text);
    }
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      const forLabel = el.labels?.[0]?.textContent;
      if (clean(forLabel)) return clean(forLabel);
      const ph = el.getAttribute('placeholder');
      if (ph) return clean(ph);
      return clean(el.getAttribute('name'));
    }
    // Never read the text of an editable region: that is what the user typed.
    if (!isEditable(el) && el instanceof HTMLElement) {
      const text = clean(visibleText(el));
      if (text) return text;
    }
    return clean(el.getAttribute('title') ?? el.getAttribute('alt'));
  };

  const selectorOf = (el: Element): string => {
    const parts: string[] = [];
    let node: Element | null = el;
    while (node && node !== document.documentElement && parts.length < 8) {
      if (node.id) {
        parts.unshift(`#${CSS.escape(node.id)}`);
        break;
      }
      const testId = node.getAttribute('data-testid');
      if (testId) {
        parts.unshift(`[data-testid="${CSS.escape(testId)}"]`);
        break;
      }
      const tag = node.tagName.toLowerCase();
      const parent: Element | null = node.parentElement;
      if (!parent) {
        parts.unshift(tag);
        break;
      }
      const same = Array.from(parent.children).filter((c) => c.tagName === node!.tagName);
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(node) + 1})` : tag);
      node = parent;
    }
    return parts.join(' > ');
  };

  // Clicks often land on an icon or span inside the real control; report the control.
  const INTERACTIVE = 'a,button,input,select,textarea,label,summary,[role],[contenteditable=""],[contenteditable="true"],[tabindex]';
  const actionable = (el: Element): Element => el.closest(INTERACTIVE) ?? el;

  const describe = (raw: EventTarget | null): object | undefined => {
    if (!(raw instanceof Element)) return undefined;
    const el = actionable(raw);
    const r = el.getBoundingClientRect();
    return {
      tag: el.tagName.toLowerCase(),
      label: labelOf(el),
      role: el.getAttribute('role') ?? undefined,
      id: el.id || undefined,
      testId: el.getAttribute('data-testid') ?? undefined,
      selector: selectorOf(el),
      box: { x: r.x, y: r.y, width: r.width, height: r.height },
    };
  };

  const opts = { capture: true, passive: true } as const;

  window.addEventListener(
    'pointerdown',
    (e) => emit({ kind: 'click', at: at(e), x: e.clientX, y: e.clientY, button: e.button, target: describe(e.target) }),
    opts,
  );

  let lastMove = 0;
  window.addEventListener(
    'pointermove',
    (e) => {
      const t = at(e);
      if (t - lastMove < 16) return; // one sample per frame is plenty
      lastMove = t;
      emit({ kind: 'cursor', at: t, x: e.clientX, y: e.clientY });
    },
    opts,
  );

  window.addEventListener(
    'input',
    (e) => {
      if (!(e.target instanceof Element) || !isEditable(e.target)) return;
      const ie = e as InputEvent;
      const chars = ie.inputType?.startsWith('insert') ? (ie.data?.length ?? 1) : 0;
      emit({ kind: 'input', at: at(e), chars, target: describe(e.target) });
    },
    opts,
  );

  const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']);
  window.addEventListener(
    'keydown',
    (e) => {
      if (MODIFIERS.has(e.key)) return;
      const chord = e.ctrlKey || e.metaKey || e.altKey;
      // Printable characters show up as typing; only named keys and shortcuts are worth a chip.
      if (e.key.length === 1 && !chord) return;
      const combo = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta', e.key]
        .filter(Boolean)
        .join('+');
      const target = e.target instanceof Element && e.target !== document.body ? describe(e.target) : undefined;
      emit({ kind: 'key', at: at(e), key: combo, target });
    },
    opts,
  );

  window.addEventListener(
    'change',
    (e) => {
      const el = e.target;
      let state: string | undefined;
      let option: string | undefined;
      if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
        state = el.checked ? 'checked' : 'unchecked';
      } else if (el instanceof HTMLSelectElement) {
        state = 'selected';
        if (!redacted(el)) option = el.selectedOptions[0]?.textContent?.trim().slice(0, 80) || undefined;
      }
      if (state) emit({ kind: 'change', at: at(e), state, ...(option ? { option } : {}), target: describe(el) });
    },
    opts,
  );

  window.addEventListener(
    'scroll',
    (e) => {
      const el = e.target;
      if (el === document || el === document.documentElement || el === document.body) {
        emit({ kind: 'scroll', at: at(e), x: window.scrollX, y: window.scrollY });
      } else if (el instanceof Element) {
        emit({ kind: 'scroll', at: at(e), x: el.scrollLeft, y: el.scrollTop, target: describe(el) });
      }
    },
    opts,
  );
}

/** The style that hides redacted elements: blurred, or a grey block. Also used by `recapture`. */
export function redactCss(selectors: string[], style: 'blur' | 'block'): string {
  const sel = selectors.join(',');
  const is = `:is(${sel})`;
  return style === 'block'
    ? // A grey block: no text, no pictures and no backgrounds left to read.
      `${is} { background: rgb(128 128 140 / 0.42) !important; border-color: transparent !important; box-shadow: none !important; border-radius: 4px !important; }
${is} * { background: transparent !important; border-color: transparent !important; box-shadow: none !important; }
${is}, ${is} *, ${is}::before, ${is}::after, ${is} *::before, ${is} *::after, ${is}::placeholder, ${is} *::placeholder {
  color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; caret-color: transparent !important; text-decoration-color: transparent !important; }
${is} :is(img, svg, video, canvas, picture, iframe, object, embed) { opacity: 0 !important; }
${is}:is(img, video) { object-position: -99999px 0 !important; }
${is}:is(svg, canvas, iframe, object, embed) { opacity: 0 !important; }`
    : // Blur in proportion to the text size, so small and large text are equally unreadable.
      `${sel} { filter: blur(max(7px, 0.6em)) !important; }`;
}

/**
 * Blurs the elements matching `selectors` in every page and frame, from the first
 * paint on, and tells pageInstrument to name them "[hidden]". Added with
 * `addInitScript` before pageInstrument; serialised like it, so self-contained.
 */
export function redactPage(opts: { selectors: string[]; css: string }): void {
  const sel = opts.selectors.join(',');
  (window as unknown as Record<string, unknown>).__scriptcamRedact = sel;
  const css = opts.css;
  // A style keeps to its own tree: a shadow root needs one of its own, kept there
  // when the component replaces its contents.
  const keep = (root: Document | ShadowRoot): void => {
    const style = document.createElement('style');
    style.setAttribute('data-scriptcam', 'redact');
    style.textContent = css;
    const parent = (): Node => (root instanceof Document ? (root.head ?? root.documentElement) : root);
    parent().appendChild(style);
    // An app that rewrites <head> or a component's shadow root would take the blur away: put it back.
    new MutationObserver(() => {
      if (!style.isConnected) parent().appendChild(style);
    }).observe(root instanceof Document ? root.documentElement : root, { childList: true, subtree: true });
  };
  const roots = new WeakSet<ShadowRoot>();
  const covered = (root: ShadowRoot | null): void => {
    if (!root || roots.has(root)) return;
    roots.add(root);
    keep(root);
    root.querySelectorAll('*').forEach((el) => covered(el.shadowRoot));
  };
  // Shadow roots made by script, open or closed, get the style as they are made.
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit): ShadowRoot {
    const root = attach.call(this, init);
    covered(root);
    return root;
  };
  // Shadow roots written in the HTML (<template shadowrootmode>) are open: find them as they arrive.
  const scan = (): void => {
    keep(document);
    document.querySelectorAll('*').forEach((el) => covered(el.shadowRoot));
    new MutationObserver((records) => {
      for (const r of records) {
        r.addedNodes.forEach((n) => {
          if (!(n instanceof Element)) return;
          covered(n.shadowRoot);
          n.querySelectorAll('*').forEach((el) => covered(el.shadowRoot));
        });
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  };
  if (document.documentElement) scan();
  else {
    new MutationObserver((_, obs) => {
      if (!document.documentElement) return;
      obs.disconnect();
      scan();
    }).observe(document, { childList: true });
  }
}
