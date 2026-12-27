import type { Locator, Page } from 'playwright';
import type { Size } from './types.ts';

/**
 * How `scriptcam direct` points at an element. The model writes these instead of code,
 * so nothing it writes is run as JavaScript: scriptcam turns them into Playwright calls.
 */
export interface Target {
  by: 'role' | 'label' | 'placeholder' | 'text' | 'testId' | 'css';
  /** The role ("button"), or the label, placeholder, text, test id or CSS selector. */
  value: string;
  /** With `by: 'role'`: the accessible name, such as "Save". */
  name?: string;
  /** Match the name or text exactly instead of as a substring. */
  exact?: boolean;
  /** Which match, from 0, when several elements match. */
  nth?: number;
  /** When it is inside an iframe: the iframe's CSS selector. */
  frame?: string;
}

export const STEP_KINDS = [
  'click', 'dblclick', 'hover', 'fill', 'type', 'press', 'select', 'check', 'uncheck', 'drag', 'upload', 'goto', 'back', 'close_tab', 'scroll', 'wait_for',
  'pause', 'mark', 'callout', 'say',
] as const;
export type StepKind = (typeof STEP_KINDS)[number];

/** One thing to do, the same whether it is being tried out or filmed. */
export interface FilmStep {
  do: StepKind;
  target?: Target;
  /** drag: what to drop it on. */
  to?: Target;
  /** fill, type: the text; press: the key ("Enter", "Meta+K"); select: the option's label; goto: a URL or path; upload: the file's name. */
  value?: string;
  /** mark: the chapter; callout: the note; say: the line spoken; upload: what the file holds. */
  text?: string;
  /** scroll: CSS px down (negative is up); drag without `to`: CSS px to the right; pause: ms. */
  amount?: number;
  /** What to answer when this step makes the browser ask "Are you sure?". Default: dismiss. */
  dialog?: 'accept' | 'dismiss';
  /** The goal really asks for this, though it looks like it deletes, cancels or buys something. */
  confirm?: boolean;
}

/** What running a step on the live page taught, so the take can do exactly the same. */
export interface StepFacts {
  /** The field takes its value whole (a date, a colour, a range) and can't be typed into. */
  whole?: boolean;
  /** The field already had something in it, which the new text replaces. */
  replaces?: boolean;
  /** Several elements matched and one was visible: that one. */
  nth?: number;
  /** It opened a new tab. */
  opensTab?: boolean;
  /** How many characters of new text it put on the page: something to read. */
  reads?: number;
}

const BY = ['role', 'label', 'placeholder', 'text', 'testId', 'css'] as const;
const NEEDS_TARGET = new Set(['click', 'dblclick', 'hover', 'fill', 'select', 'check', 'uncheck', 'drag', 'upload', 'wait_for', 'callout']);
const NEEDS_VALUE = new Set(['fill', 'type', 'press', 'select', 'goto', 'upload']);
const NEEDS_TEXT = new Set(['mark', 'callout', 'say']);
/** Locators that point at a password field: the take reads TAKE_PASSWORD instead. */
const PASSWORD = /password|passwort|contraseña|mot de passe|passcode|\bpin\b/i;
const MAX_TEXT = 2000;

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown, what: string): string {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${what} must be a non-empty string`);
  if (v.length > MAX_TEXT) throw new Error(`${what} is longer than ${MAX_TEXT} characters`);
  return v;
}

function onlyKeys(o: Record<string, unknown>, keys: string[], what: string): void {
  const extra = Object.keys(o).filter((k) => !keys.includes(k));
  if (extra.length) throw new Error(`${what} has unknown field${extra.length > 1 ? 's' : ''} ${extra.join(', ')}`);
}

/** Checks a target the model sent. Throws with a message the model can act on. */
export function checkTarget(v: unknown, what = 'target'): Target {
  if (!isObject(v)) throw new Error(`${what} must be an object like {"by":"role","value":"button","name":"Save"}`);
  onlyKeys(v, ['by', 'value', 'name', 'exact', 'nth', 'frame'], what);
  if (!BY.includes(v.by as Target['by'])) throw new Error(`${what}.by must be one of ${BY.join(', ')}`);
  const t: Target = { by: v.by as Target['by'], value: str(v.value, `${what}.value`) };
  if (t.by === 'role' && !/^[a-z]+$/.test(t.value)) throw new Error(`${what}.value must be an ARIA role such as button, link or textbox`);
  if (v.name !== undefined && v.name !== null) {
    if (t.by !== 'role') throw new Error(`${what}.name only goes with by "role"`);
    t.name = str(v.name, `${what}.name`);
  }
  if (v.exact !== undefined && v.exact !== null) {
    if (typeof v.exact !== 'boolean') throw new Error(`${what}.exact must be true or false`);
    t.exact = v.exact;
  }
  if (v.nth !== undefined && v.nth !== null) {
    if (!Number.isInteger(v.nth) || (v.nth as number) < 0 || (v.nth as number) > 1000) throw new Error(`${what}.nth must be a whole number from 0`);
    t.nth = v.nth as number;
  }
  if (v.frame !== undefined && v.frame !== null) t.frame = str(v.frame, `${what}.frame`);
  return t;
}

function checkAmount(v: unknown, what: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new Error(`${what} must be a number from ${min} to ${max}`);
  return Math.round(v);
}

/** Checks a list of steps the model sent. Throws with a message it can act on. */
export function checkSteps(v: unknown, narrate: boolean): FilmStep[] {
  if (!Array.isArray(v) || v.length === 0) throw new Error('steps must be a non-empty list');
  if (v.length > 120) throw new Error('a take has at most 120 steps; film a shorter flow');
  return v.map((raw, i) => {
    const what = `steps[${i}]`;
    if (!isObject(raw)) throw new Error(`${what} must be an object`);
    onlyKeys(raw, ['do', 'target', 'to', 'value', 'text', 'amount', 'dialog', 'confirm'], what);
    if (!STEP_KINDS.includes(raw.do as StepKind)) throw new Error(`${what}.do must be one of ${STEP_KINDS.join(', ')}`);
    const s: FilmStep = { do: raw.do as StepKind };
    if (s.do === 'say' && !narrate) throw new Error(`${what}: narration is off for this run, so leave out say steps (use mark or callout)`);
    if (raw.target !== undefined && raw.target !== null) s.target = checkTarget(raw.target, `${what}.target`);
    if (NEEDS_TARGET.has(s.do) && !s.target) throw new Error(`${what} (${s.do}) needs a target`);
    if (raw.value !== undefined && raw.value !== null) {
      if (typeof raw.value !== 'string' || raw.value.length > MAX_TEXT) throw new Error(`${what}.value must be a string`);
      s.value = raw.value;
    }
    if (NEEDS_VALUE.has(s.do) && s.value === undefined) throw new Error(`${what} (${s.do}) needs a value`);
    if (raw.text !== undefined && raw.text !== null) s.text = str(raw.text, `${what}.text`);
    if (NEEDS_TEXT.has(s.do) && !s.text) throw new Error(`${what} (${s.do}) needs text`);
    if (raw.to !== undefined && raw.to !== null) s.to = checkTarget(raw.to, `${what}.to`);
    if (raw.dialog !== undefined && raw.dialog !== null) {
      if (raw.dialog !== 'accept' && raw.dialog !== 'dismiss') throw new Error(`${what}.dialog must be accept or dismiss`);
      s.dialog = raw.dialog;
    }
    if (raw.confirm === true) s.confirm = true;
    if (s.do === 'drag' && !s.to) s.amount = checkAmount(raw.amount, `${what} (drag) needs "to", or amount:`, -4000, 4000);
    if (s.do === 'upload' && /[\\/]/.test(s.value!)) throw new Error(`${what}.value must be a file name such as report.csv, not a path; its contents go in text`);
    if (s.do === 'scroll') s.amount = checkAmount(raw.amount, `${what}.amount`, -20000, 20000);
    if (s.do === 'pause') s.amount = checkAmount(raw.amount, `${what}.amount`, 0, 10000);
    return s;
  });
}

/** The live Playwright locator for a target. */
export function locate(top: Page, t: Target): Locator {
  const page = t.frame ? top.frameLocator(t.frame) : top;
  const exact = t.exact === undefined ? {} : { exact: t.exact };
  let loc: Locator;
  switch (t.by) {
    case 'role':
      // The role is checked to be lowercase letters; Playwright rejects one it doesn't know.
      loc = page.getByRole(t.value as Parameters<Page['getByRole']>[0], { ...(t.name ? { name: t.name } : {}), ...exact });
      break;
    case 'label':
      loc = page.getByLabel(t.value, exact);
      break;
    case 'placeholder':
      loc = page.getByPlaceholder(t.value, exact);
      break;
    case 'text':
      loc = page.getByText(t.value, exact);
      break;
    case 'testId':
      loc = page.getByTestId(t.value);
      break;
    case 'css':
      loc = page.locator(t.value);
      break;
  }
  return t.nth === undefined ? loc : loc.nth(t.nth);
}

/** A target as a short phrase for logs: `button "Save"`. */
export function describeTarget(t: Target): string {
  const name = t.by === 'role' ? `${t.value}${t.name ? ` "${t.name}"` : ''}` : `${t.by} "${t.value}"`;
  return `${name}${t.nth === undefined ? '' : ` #${t.nth}`}${t.frame ? ` in ${t.frame}` : ''}`;
}

/** Source code for a target, such as `page.getByRole('button', { name: "Save" })`. */
export function targetCode(t: Target, page = 'page'): string {
  const q = (s: string) => JSON.stringify(s);
  const opts = (fields: Record<string, Json>) => {
    const parts = Object.entries(fields).map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
    return parts.length ? `, { ${parts.join(', ')} }` : '';
  };
  const exact: Record<string, Json> = t.exact === undefined ? {} : { exact: t.exact };
  const root = t.frame ? `${page}.frameLocator(${q(t.frame)})` : page;
  let code: string;
  switch (t.by) {
    case 'role':
      code = `${root}.getByRole(${q(t.value)}${opts({ ...(t.name ? { name: t.name } : {}), ...exact })})`;
      break;
    case 'label':
      code = `${root}.getByLabel(${q(t.value)}${opts(exact)})`;
      break;
    case 'placeholder':
      code = `${root}.getByPlaceholder(${q(t.value)}${opts(exact)})`;
      break;
    case 'text':
      code = `${root}.getByText(${q(t.value)}${opts(exact)})`;
      break;
    case 'testId':
      code = `${root}.getByTestId(${q(t.value)})`;
      break;
    case 'css':
      code = `${root}.locator(${q(t.value)})`;
      break;
  }
  return t.nth === undefined ? code : `${code}.nth(${t.nth})`;
}

export function looksLikePassword(t: Target): boolean {
  return PASSWORD.test([t.value, t.name ?? ''].join(' '));
}

export interface TakeSource {
  /** The page the take starts on, as a full URL. */
  url: string;
  goal: string;
  steps: FilmStep[];
  /** What trying each step taught, by its place in `steps`. */
  facts?: (StepFacts | undefined)[];
  /** CSS selectors of what must not be readable. */
  hide?: string[];
  viewport?: Size;
  /** Relative to the take file. */
  storageState?: string;
  /** Module the take imports `defineTake` from. Default 'scriptcam'. */
  importFrom?: string;
}

/** Runs in the page: puts the text cursor after what a field or a rich-text editor holds. */
export function cursorToEnd(el: HTMLElement | SVGElement): void {
  el.focus();
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.setSelectionRange(el.value.length, el.value.length);
    return;
  }
  getSelection()?.selectAllChildren(el);
  getSelection()?.collapseToEnd();
}
/** The same, written into a take. */
const CURSOR_TO_END =
  '(el) => { el.focus(); if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.setSelectionRange(el.value.length, el.value.length); getSelection()?.selectAllChildren(el); getSelection()?.collapseToEnd(); }';

/** Long enough to read what a step changed, and over a second for anything worth reading. */
function hold(f: StepFacts | undefined): number {
  if (!f) return 1300;
  const chars = f.reads ?? 0;
  return chars < 3 ? 600 : Math.round(Math.min(2400, 1300 + chars * 12) / 100) * 100;
}

/** A file made up for an upload, as Playwright takes it. */
export function uploadFile(s: FilmStep): { name: string; mimeType: string; text: string } {
  const ext = /\.([a-z0-9]+)$/i.exec(s.value!)?.[1]?.toLowerCase() ?? 'txt';
  const types: Record<string, string> = { csv: 'text/csv', json: 'application/json', md: 'text/markdown', html: 'text/html', svg: 'image/svg+xml', pdf: 'application/pdf', png: 'image/png' };
  return { name: s.value!, mimeType: types[ext] ?? 'text/plain', text: s.text ?? '' };
}

/** Writes a take: the steps as Playwright calls, typed at a readable speed, each result settled and held long enough to read. */
export function compileTake(src: TakeSource): { code: string; actions: number; passwords: number } {
  const start = new URL(src.url);
  const q = (s: string) => JSON.stringify(s);
  const body: string[] = ['await pause(800);'];
  let actions = 0;
  let passwords = 0;
  const used = new Set<string>(['page', 'pause']);
  // The tab the take is on, and the ones behind it.
  const tabs = ['page'];
  let opened = 1;
  src.steps.forEach((s, i) => {
    const f = src.facts?.[i];
    const tab = tabs.at(-1)!;
    const at = (t: Target) => targetCode(t.nth === undefined && f?.nth !== undefined && t === s.target ? { ...t, nth: f.nth } : t, tab);
    const target = s.target ? at(s.target) : '';
    /** An action, then its result: settled, then held. */
    const act = (call: string, ms = hold(f)) => {
      actions++;
      used.add('settle');
      if (s.dialog === 'accept') body.push(`${tab}.once('dialog', (d) => void d.accept());`);
      if (f?.opensTab) {
        used.add('context');
        const next = `tab${++opened}`;
        body.push(`const [${next}] = await Promise.all([context.waitForEvent('page'), ${call}]);`);
        tabs.push(next);
      } else body.push(`await ${call};`);
      body.push('await settle();', `await pause(${ms});`);
    };
    switch (s.do) {
      case 'mark':
        used.add('mark');
        body.push(`mark(${q(s.text!)});`);
        return;
      case 'say':
        used.add('say');
        body.push(`await say(${q(s.text!)});`);
        return;
      case 'callout':
        used.add('callout');
        body.push(`await callout(${target}, ${q(s.text!)});`);
        return;
      case 'pause':
        body.push(`await pause(${s.amount});`);
        return;
      case 'wait_for':
        body.push(`await ${target}.first().waitFor({ timeout: 30_000 });`, `await pause(${hold(f)});`);
        return;
      case 'scroll':
        used.add('scroll');
        actions++;
        body.push(`await scroll(${s.amount});`, 'await pause(900);');
        return;
      case 'drag':
        used.add('drag');
        act(`drag(${target}, ${s.to ? at(s.to) : `{ dx: ${s.amount}, dy: 0 }`})`);
        return;
      case 'goto': {
        const to = new URL(s.value!, start);
        act(`${tab}.goto(${q(to.origin === start.origin ? to.pathname + to.search + to.hash : to.href)})`);
        return;
      }
      case 'back':
        act(`${tab}.goBack()`);
        return;
      case 'close_tab':
        if (tabs.length > 1) tabs.pop();
        act(`${tab}.close()`);
        return;
      case 'upload': {
        const file = uploadFile(s);
        act(`${target}.setInputFiles({ name: ${q(file.name)}, mimeType: ${q(file.mimeType)}, buffer: Buffer.from(${q(file.text)}) })`);
        return;
      }
      case 'fill': {
        if (looksLikePassword(s.target!)) {
          passwords++;
          act(`${target}.fill(process.env.TAKE_PASSWORD ?? '')`, 600);
          return;
        }
        if (f?.whole) {
          act(`${target}.fill(${q(s.value!)})`, 900);
          return;
        }
        // Selected first, so typing replaces it: fill('') would show as a Delete key press.
        if (f?.replaces) body.push(`await ${target}.selectText();`);
        const delay = s.value!.length > 60 ? 30 : 80;
        act(`${target}.pressSequentially(${q(s.value!)}, { delay: ${delay} })`, Math.max(700, hold(f)));
        return;
      }
      case 'type':
        // Moved by script: a key such as End would show in the video, and differs per system.
        if (s.target) body.push(`await ${target}.evaluate(${CURSOR_TO_END});`);
        act(`${tab}.keyboard.type(${q(s.value!)}, { delay: ${s.value!.length > 60 ? 30 : 80} })`, Math.max(700, hold(f)));
        return;
      case 'press':
        act(s.target ? `${target}.press(${q(s.value!)})` : `${tab}.keyboard.press(${q(s.value!)})`);
        return;
      case 'select':
        act(`${target}.selectOption({ label: ${q(s.value!)} })`, Math.max(900, hold(f)));
        return;
      case 'hover':
        act(`${target}.hover()`);
        return;
      default:
        // click, dblclick, check, uncheck
        act(`${target}.${s.do}()`);
    }
  });
  // The end is what a viewer remembers.
  body.push('await pause(1800);');
  const config: Record<string, Json> = { baseURL: start.origin, url: start.pathname + start.search + start.hash };
  // The pauses are there to read by: only what is longer, such as slow loading, is sped up.
  config.look = { speedUpIdle: { minIdle: 3400, keepAfter: 2600 } };
  if (src.viewport) config.viewport = { width: src.viewport.width, height: src.viewport.height };
  if (src.storageState) config.storageState = src.storageState;
  if (src.hide?.length) {
    config.redact = src.hide;
    config.redactStyle = 'block';
  }
  const configCode = `{ ${Object.entries(config).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ')} }`;
  const ctx = ['page', 'context', 'mark', 'pause', 'settle', 'scroll', 'drag', 'callout', 'say'].filter((n) => used.has(n));
  const goal = src.goal.replace(/\s+/g, ' ').trim().slice(0, 300);
  const code = [
    `import { defineTake } from ${q(src.importFrom ?? 'scriptcam')};`,
    '',
    `// Written by \`scriptcam direct\` for: ${goal}`,
    'export default defineTake(',
    `  ${configCode},`,
    `  async ({ ${ctx.join(', ')} }) => {`,
    ...body.map((l) => `    ${l}`),
    '  },',
    ');',
    '',
  ].join('\n');
  return { code, actions, passwords };
}
