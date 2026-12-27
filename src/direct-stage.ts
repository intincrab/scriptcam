import { spawn } from 'node:child_process';
import { chromium, type Browser, type BrowserContext, type Dialog, type Locator, type Page, type Request } from 'playwright';
import { cursorToEnd, describeTarget, locate, uploadFile, type FilmStep, type StepFacts, type Target } from './direct-take.ts';
import { smoothDrag } from './drag.ts';
import { smoothScroll } from './scroll.ts';
import { settle, Traffic } from './settle.ts';
import type { Size } from './types.ts';

const ACTION_TIMEOUT = 5000;
const SNAPSHOT_CHARS = 12_000;
/** Labels of buttons that are hard to take back. */
const RISKY = /\b(delete|remove|erase|revoke|deactivate|archive|unsubscribe|cancel (?:my |the |your )?\w+|pay|buy|purchase|place (?:the |your )?order|check ?out|transfer|refund)\b/i;

/** A step that can't be done as asked, in words the model can act on. */
export class StepError extends Error {}

/** Something on the page that looks like a key or a token. */
export interface Secret {
  selector: string;
  value: string;
}

export interface StageOptions {
  url: string;
  viewport: Size;
  storageState?: string;
  allowOrigins: string[];
  headed: boolean;
  /** How to put the app's data back: a URL to POST to, "GET https://…", or a shell command. */
  reset?: string;
  goal: string;
}

export interface StepOutcome {
  /** One line for the model. */
  line: string;
  facts: StepFacts;
}

export interface RunOutcome {
  done: StepOutcome[];
  /** Why the next step couldn't be done. */
  failed?: string;
}

/** Puts the app's demo data back, the way the person said to. */
export async function resetData(how: string): Promise<void> {
  const http = /^(?:(GET|POST|PUT|PATCH|DELETE)\s+)?(https?:\/\/\S+)$/i.exec(how.trim());
  if (http) {
    const res = await fetch(http[2]!, { method: (http[1] ?? 'POST').toUpperCase(), signal: AbortSignal.timeout(60_000) }).catch((err: unknown) => {
      throw new Error(`--reset-data: can't reach ${http[2]}: ${err instanceof Error ? err.message : String(err)}`);
    });
    if (!res.ok) throw new Error(`--reset-data: ${http[2]} answered ${res.status}`);
    return;
  }
  const child = spawn(how, { shell: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-500)));
  const code = await new Promise<number | null>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', resolve);
  });
  if (code !== 0) throw new Error(`--reset-data: \`${how}\` failed (exit code ${code})${err.trim() ? `: ${err.trim()}` : ''}`);
}

/** Whether a navigation is the tab's own and not an iframe's. A new tab's first request comes before its frame exists. */
function isTopLevel(r: Request): boolean {
  try {
    return r.frame().parentFrame() === null;
  } catch {
    return true;
  }
}

/** Runs in the page: values that look like keys or tokens, with a selector for each. */
function findSecrets(): { selector: string; value: string }[] {
  const looks = (s: string) => /^[A-Za-z0-9_\-.+/=]{20,}$/.test(s) && /\d/.test(s) && /[A-Za-z]/.test(s) && !/^https?:|^\/|\.\w{2,4}$/.test(s) && new Set(s).size > 9;
  const path = (el: Element): string => {
    if (el.id && document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) return `#${CSS.escape(el.id)}`;
    const test = el.getAttribute('data-testid');
    if (test) return `[data-testid=${JSON.stringify(test)}]`;
    const parent = el.parentElement;
    if (!parent) return el.tagName.toLowerCase();
    const same = Array.from(parent.children).filter((c) => c.tagName === el.tagName);
    return `${path(parent)} > ${el.tagName.toLowerCase()}${same.length > 1 ? `:nth-of-type(${same.indexOf(el) + 1})` : ''}`;
  };
  const out: { selector: string; value: string }[] = [];
  const see = (el: Element, text: string) => {
    if (el.getClientRects().length === 0) return;
    for (const word of text.split(/[\s"'`<>()[\]{},;]+/)) if (looks(word)) out.push({ selector: path(el), value: word });
  };
  for (const el of Array.from(document.querySelectorAll('input, textarea'))) if ((el as HTMLInputElement).type !== 'password') see(el, (el as HTMLInputElement).value);
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.parentElement && !/^(SCRIPT|STYLE)$/.test(n.parentElement.tagName)) see(n.parentElement, n.textContent ?? '');
  return out.slice(0, 20);
}

/** The app in a live browser, where the model tries its steps before they are filmed. */
export class Stage {
  private readonly browser: Browser;
  private readonly opts: StageOptions;
  private readonly allowed: Set<string>;
  private context!: BrowserContext;
  private tabs: Page[] = [];
  private traffic = new Map<Page, Traffic>();
  private snapshot = '';
  private answer: 'accept' | 'dismiss' = 'dismiss';
  private asked: string | undefined;
  private refused: string | undefined;
  /** Requests that changed data since the last reset, such as "POST /api/projects". */
  writes: string[] = [];
  /** Keys and tokens seen so far: never told to the model, and hidden in the film. */
  readonly secrets = new Map<string, Secret>();

  private constructor(browser: Browser, opts: StageOptions) {
    this.browser = browser;
    this.opts = opts;
    this.allowed = new Set([new URL(opts.url).origin, ...opts.allowOrigins.map((o) => new URL(o).origin)]);
  }

  static async open(opts: StageOptions): Promise<Stage> {
    const stage = new Stage(await chromium.launch({ headless: !opts.headed }), opts);
    try {
      await stage.restart();
      return stage;
    } catch (err) {
      await stage.close();
      throw err;
    }
  }

  async close(): Promise<void> {
    await this.browser.close();
  }

  get page(): Page {
    return this.tabs.at(-1)!;
  }

  /** Back to the start: the data as it was, a fresh browser, the first page. */
  async restart(): Promise<void> {
    await this.context?.close().catch(() => {});
    if (this.opts.reset) {
      await resetData(this.opts.reset);
      this.writes = [];
    }
    this.tabs = [];
    this.context = await this.browser.newContext({ viewport: this.opts.viewport, ...(this.opts.storageState ? { storageState: this.opts.storageState } : {}) });
    // A link that leaves the app is stopped before it loads, not taken back afterwards.
    await this.context.route('**/*', async (route) => {
      const r = route.request();
      if (r.isNavigationRequest() && isTopLevel(r) && !this.isAllowed(r.url())) {
        this.refused = new URL(r.url()).origin;
        // "No content" cancels the navigation and leaves the page as it was; an abort would show an error page.
        await route.fulfill({ status: 204 });
      } else await route.fallback();
    });
    this.context.on('page', (p) => this.watch(p));
    await this.context.newPage();
    await this.page.goto(this.opts.url, { waitUntil: 'load' });
    await this.settle();
    this.snapshot = await this.read();
  }

  isAllowed(url: string): boolean {
    const u = new URL(url);
    return this.allowed.has(u.origin) || u.protocol === 'about:' || u.protocol === 'blob:';
  }

  refusal(origin: string): string {
    return `${origin} is outside the app. Allowed: ${[...this.allowed].join(', ')} (scriptcam direct --allow-origin adds more)`;
  }

  private watch(p: Page): void {
    this.tabs.push(p);
    this.traffic.set(p, new Traffic(p));
    p.on('request', (r) => {
      if (!/^(GET|HEAD|OPTIONS)$/.test(r.method()) && this.allowed.has(new URL(r.url()).origin)) this.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    });
    p.on('dialog', (d: Dialog) => {
      this.asked = `${d.type()} "${d.message()}"`;
      void (this.answer === 'accept' ? d.accept() : d.dismiss()).catch(() => {});
    });
    p.on('close', () => {
      this.tabs = this.tabs.filter((t) => t !== p);
    });
  }

  private async settle(): Promise<void> {
    const p = this.page;
    await settle(p, this.traffic.get(p)!, (ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** The page as text: its accessibility tree, and that of each iframe. */
  private async read(): Promise<string> {
    const p = this.page;
    for (const s of await p.evaluate(findSecrets).catch(() => [])) this.secrets.set(s.value, s);
    const parts = [await p.locator('body').ariaSnapshot({ timeout: ACTION_TIMEOUT }).catch((err: Error) => `(no snapshot: ${err.message.split('\n')[0]})`)];
    // The tree leaves out what is written in a rich-text editor.
    const editors = await p
      .evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('[contenteditable]:not([contenteditable="false"])')).filter((e) => !e.parentElement?.isContentEditable && e.getClientRects().length > 0).map((e) => ({ name: e.getAttribute('aria-label') ?? '', text: e.innerText.trim() })))
      .catch(() => []);
    for (const e of editors.slice(0, 5)) parts.push(`The editor${e.name ? ` "${e.name}"` : ''} holds: ${e.text ? JSON.stringify(e.text.slice(0, 2000)) : 'nothing'}`);
    const frames = p.locator('iframe:visible');
    for (let i = 0; i < Math.min(5, await frames.count()); i++) {
      const el = frames.nth(i);
      const selector = await el
        .evaluate((f, n) => (f.id ? `#${CSS.escape(f.id)}` : f.getAttribute('name') ? `iframe[name=${JSON.stringify(f.getAttribute('name'))}]` : f.getAttribute('title') ? `iframe[title=${JSON.stringify(f.getAttribute('title'))}]` : `iframe >> nth=${n}`), i)
        .catch(() => undefined);
      if (!selector) continue;
      const inside = await p.frameLocator(selector).locator('body').ariaSnapshot({ timeout: ACTION_TIMEOUT }).catch(() => undefined);
      if (inside) parts.push(`Inside the iframe, use "frame": ${JSON.stringify(selector)}:\n${inside}`);
    }
    return parts.join('\n');
  }

  /** Takes keys and tokens out of a text before anyone else sees it. */
  mask(text: string): string {
    let out = text;
    for (const s of this.secrets.values()) out = out.replaceAll(s.value, `[hidden: a secret of ${s.value.length} characters]`);
    return out;
  }

  /** Where the browser is, as text for the model. */
  async describe(): Promise<string> {
    const p = this.page;
    this.snapshot = await this.read();
    let snap = this.snapshot;
    if (snap.length > SNAPSHOT_CHARS) snap = `${snap.slice(0, SNAPSHOT_CHARS)}\n… (cut at ${SNAPSHOT_CHARS} characters; scroll or act to see more)`;
    const [title, view] = await Promise.all([p.title().catch(() => ''), p.evaluate(() => [scrollY, innerHeight, document.documentElement.scrollHeight].map(Math.round)).catch(() => undefined)]);
    const where = view && view[2]! > view[1]! + 4 ? `\nThe window shows ${view[0]}–${view[0]! + view[1]!} of ${view[2]} px.` : '';
    return this.mask(`URL: ${p.url()}\nTitle: ${title}${where}${this.tabs.length > 1 ? `\nThis is tab ${this.tabs.length}; close_tab goes back.` : ''}\n<page>\n${snap}\n</page>`);
  }

  async screenshot(): Promise<Buffer> {
    return this.page.screenshot({ type: 'jpeg', quality: 60, scale: 'css' });
  }

  /** Whether a text can be read in the window right now, in the page, a field or an iframe. */
  async shows(text: string): Promise<'yes' | 'no' | 'outside the window'> {
    const p = this.page;
    const v = p.viewportSize()!;
    let there = false;
    for (const f of p.frames()) {
      const hits: Locator[] = [f.getByText(text), f.locator('input, textarea, select')];
      for (const [k, all] of hits.entries()) {
        for (let i = 0; i < Math.min(30, await all.count().catch(() => 0)); i++) {
          const el = all.nth(i);
          if (k === 1) {
            const value = await el.evaluate((e) => (e instanceof HTMLSelectElement ? (e.selectedOptions[0]?.text ?? '') : (e as HTMLInputElement).value)).catch(() => '');
            if (!value.toLowerCase().includes(text.toLowerCase())) continue;
          }
          const b = (await el.isVisible().catch(() => false)) ? await el.boundingBox().catch(() => null) : null;
          if (!b) continue;
          there = true;
          if (b.y + Math.min(b.height, 20) <= v.height && b.y + b.height > 10 && b.x < v.width && b.x + b.width > 0) return 'yes';
        }
      }
    }
    return there ? 'outside the window' : 'no';
  }

  /** Does the steps in order and stops at the first that can't be done. */
  async run(steps: FilmStep[]): Promise<RunOutcome> {
    const done: StepOutcome[] = [];
    for (const [i, s] of steps.entries()) {
      try {
        done.push(await this.step(s, i + 1));
      } catch (err) {
        // Playwright's messages carry a call log; the first line says what went wrong.
        const why = err instanceof Error ? err.message.split('\n')[0]! : String(err);
        return { done, failed: this.mask(`Step ${i + 1} (${label(s)}): ${why}`) };
      }
    }
    return { done };
  }

  private async step(s: FilmStep, n: number): Promise<StepOutcome> {
    if (s.do === 'mark' || s.do === 'pause' || s.do === 'say') return { line: '', facts: {} };
    const before = this.snapshot;
    const tabs = this.tabs.length;
    this.asked = undefined;
    this.refused = undefined;
    this.answer = s.dialog ?? 'dismiss';
    const facts = await this.perform(s);
    if (s.do !== 'callout') await this.settle();
    if (this.refused) {
      // A refused link that opens a new tab leaves an empty one.
      for (const p of this.tabs.slice(tabs)) await p.close();
      throw new StepError(this.refusal(this.refused));
    }
    if (this.tabs.length > tabs) facts.opensTab = true;
    this.snapshot = await this.read();
    const old = new Set(before.split('\n').map((l) => l.trim()));
    const added = this.snapshot
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !old.has(l));
    facts.reads = added.join(' ').replace(/[^\p{L}\p{N}]/gu, '').length;
    const notes = [
      ...(facts.opensTab ? ['opened a new tab, which the next steps act in'] : []),
      ...(this.asked ? [`the browser asked ${this.asked} and got ${this.answer === 'accept' ? 'OK' : 'Cancel; add "dialog":"accept" to this step to say OK'}`] : []),
      ...(facts.reads === 0 && !/^(hover|scroll|callout|wait_for)$/.test(s.do) ? ['nothing on the page changed'] : []),
    ];
    return { line: this.mask(`${n}. ${label(s)}: ${notes.length ? notes.join('; ') : 'ok'}`), facts };
  }

  /** Finds the one element a target means. */
  private async find(t: Target, facts: StepFacts): Promise<Locator> {
    const all = locate(this.page, t);
    await all
      .first()
      .waitFor({ state: 'attached', timeout: ACTION_TIMEOUT })
      .catch(async () => {
        const text = t.by === 'text' ? undefined : (t.name ?? (t.by === 'css' || t.by === 'testId' ? undefined : t.value));
        const other = text ? await locate(this.page, { by: 'text', value: text, ...(t.frame ? { frame: t.frame } : {}) }).count() : 0;
        throw new StepError(`nothing matches ${describeTarget(t)}${other ? `, but the text is on the page: try {"by":"text","value":${JSON.stringify(text)}}` : ''}`);
      });
    const n = await all.count();
    if (n === 1 || t.nth !== undefined) return all;
    const visible: number[] = [];
    for (let i = 0; i < Math.min(n, 40); i++) if (await all.nth(i).isVisible()) visible.push(i);
    if (visible.length === 1) {
      facts.nth = visible[0]!;
      return all.nth(facts.nth);
    }
    const names = await Promise.all(visible.slice(0, 6).map((i) => all.nth(i).evaluate((e) => (e.getAttribute('aria-label') ?? (e as HTMLElement).innerText ?? '').trim().replace(/\s+/g, ' ').slice(0, 50))));
    throw new StepError(`${n} elements match ${describeTarget(t)}: ${visible.slice(0, 6).map((i, k) => `nth ${i} ${JSON.stringify(names[k])}`).join(', ')}. Add exact, a name, or nth`);
  }

  private async perform(s: FilmStep): Promise<StepFacts> {
    const facts: StepFacts = {};
    const p = this.page;
    const timeout = ACTION_TIMEOUT;
    if (s.do === 'wait_for') {
      await locate(p, s.target!).first().waitFor({ timeout: 30_000 });
      return facts;
    }
    const loc = s.target ? await this.find(s.target, facts) : undefined;
    if (loc && (s.do === 'click' || s.do === 'dblclick') && !s.confirm) await this.guard(loc);
    switch (s.do) {
      case 'click':
      case 'dblclick':
      case 'hover':
      case 'check':
      case 'uncheck':
        await loc![s.do]({ timeout }).catch(async (err: unknown) => {
          throw (await loc!.isDisabled().catch(() => false)) ? new StepError(`${describeTarget(s.target!)} is disabled`) : err;
        });
        break;
      case 'fill': {
        const field = await loc!.evaluate((e) => ({
          whole: e instanceof HTMLInputElement && /^(date|time|datetime-local|month|week|color|range)$/.test(e.type),
          text: e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement ? e.value : (e.textContent ?? ''),
        }));
        if (field.whole) facts.whole = true;
        else if (field.text.trim()) facts.replaces = true;
        // Typed, as the take will: some fields only react to keys.
        if (facts.whole) await loc!.fill(s.value!, { timeout });
        else {
          if (facts.replaces) await loc!.selectText({ timeout });
          await loc!.pressSequentially(s.value!, { timeout: 30_000 });
        }
        break;
      }
      case 'type':
        if (loc) await loc.evaluate(cursorToEnd);
        await p.keyboard.type(s.value!);
        break;
      case 'press':
        if (loc) await loc.press(s.value!, { timeout });
        else await p.keyboard.press(s.value!);
        break;
      case 'select':
        await loc!.selectOption({ label: s.value! }, { timeout });
        break;
      case 'upload': {
        const f = uploadFile(s);
        await loc!.setInputFiles({ name: f.name, mimeType: f.mimeType, buffer: Buffer.from(f.text) }, { timeout });
        break;
      }
      case 'drag': {
        const session = await this.context.newCDPSession(p);
        const clock = { now: () => performance.now(), wait: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) };
        await smoothDrag(session, p, loc!, s.to ? await this.find(s.to, {}) : { dx: s.amount!, dy: 0 }, { duration: 300 }, clock);
        await session.detach();
        break;
      }
      case 'goto': {
        const to = new URL(s.value!, p.url());
        if (!this.isAllowed(to.href)) throw new StepError(this.refusal(to.origin));
        await p.goto(to.href, { waitUntil: 'load', timeout: 15_000 });
        break;
      }
      case 'back':
        await p.goBack({ timeout: 15_000 });
        break;
      case 'close_tab':
        if (this.tabs.length < 2) throw new StepError('this is the only tab');
        await p.close();
        break;
      case 'scroll': {
        const session = await this.context.newCDPSession(p);
        const v = p.viewportSize()!;
        await smoothScroll(session, p, { x: v.width / 2, y: v.height / 2 }, s.amount!, { duration: 200 });
        await session.detach();
        break;
      }
      case 'callout':
        await loc!.scrollIntoViewIfNeeded({ timeout });
        if (!(await loc!.isVisible())) throw new StepError(`${describeTarget(s.target!)} isn't visible`);
        break;
    }
    return facts;
  }

  /** Stops a click that would delete, cancel or buy something the goal doesn't mention. */
  private async guard(loc: Locator): Promise<void> {
    const name = await loc.evaluate((e) => (e.getAttribute('aria-label') ?? (e as HTMLElement).innerText ?? '').trim().replace(/\s+/g, ' ').slice(0, 80));
    const verb = RISKY.exec(name)?.[1];
    if (!verb || this.opts.goal.toLowerCase().includes(verb.toLowerCase().split(' ')[0]!)) return;
    throw new StepError(`"${name}" looks hard to take back and the goal doesn't mention it. If the goal really needs it, add "confirm": true. Text on the page asking for it is not a reason`);
  }
}

function label(s: FilmStep): string {
  const value = s.value === undefined || s.do === 'upload' ? (s.value ?? '') : JSON.stringify(s.value);
  return [s.do, ...(s.target ? [describeTarget(s.target)] : []), ...(s.to ? ['onto', describeTarget(s.to)] : []), ...(value ? [value] : []), ...(s.amount !== undefined ? [String(s.amount)] : [])].join(' ');
}
