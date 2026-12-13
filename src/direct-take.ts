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
}

export const ACTIONS = ['click', 'dblclick', 'hover', 'fill', 'press', 'select', 'check', 'uncheck', 'goto', 'scroll', 'back', 'wait'] as const;
export type ActionKind = (typeof ACTIONS)[number];

/** One thing to do on the live page while exploring. */
export interface Action {
  action: ActionKind;
  target?: Target;
  /** fill: the text; press: the key ("Enter", "Meta+K"); select: the option's label; goto: a URL or path. */
  value?: string;
  /** scroll: CSS px down (negative is up); wait: ms. */
  amount?: number;
}

export const STEP_KINDS = ['click', 'dblclick', 'hover', 'fill', 'press', 'select', 'check', 'uncheck', 'goto', 'scroll', 'pause', 'mark', 'callout', 'say'] as const;
export type StepKind = (typeof STEP_KINDS)[number];

/** One line of the take to film. */
export interface FilmStep {
  do: StepKind;
  target?: Target;
  /** As `Action.value`. */
  value?: string;
  /** mark: the chapter; callout: the note; say: the line spoken. */
  text?: string;
  /** scroll: CSS px; pause: ms. */
  amount?: number;
}

const BY = ['role', 'label', 'placeholder', 'text', 'testId', 'css'] as const;
const NEEDS_TARGET = new Set(['click', 'dblclick', 'hover', 'fill', 'select', 'check', 'uncheck', 'callout']);
const NEEDS_VALUE = new Set(['fill', 'press', 'select', 'goto']);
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
  onlyKeys(v, ['by', 'value', 'name', 'exact', 'nth'], what);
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
  return t;
}

function checkAmount(v: unknown, what: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new Error(`${what} must be a number from ${min} to ${max}`);
  return Math.round(v);
}

/** Checks one exploration action the model sent. */
export function checkAction(v: unknown): Action {
  if (!isObject(v)) throw new Error('the input must be an object');
  onlyKeys(v, ['action', 'target', 'value', 'amount'], 'the action');
  if (!ACTIONS.includes(v.action as ActionKind)) throw new Error(`action must be one of ${ACTIONS.join(', ')}`);
  const a: Action = { action: v.action as ActionKind };
  if (v.target !== undefined && v.target !== null) a.target = checkTarget(v.target);
  if (NEEDS_TARGET.has(a.action) && !a.target) throw new Error(`${a.action} needs a target`);
  if (v.value !== undefined && v.value !== null) {
    if (typeof v.value !== 'string' || v.value.length > MAX_TEXT) throw new Error(`value must be a string of at most ${MAX_TEXT} characters`);
    a.value = v.value;
  }
  if (NEEDS_VALUE.has(a.action) && a.value === undefined) throw new Error(`${a.action} needs a value`);
  if (a.action === 'scroll') a.amount = checkAmount(v.amount, 'amount', -20000, 20000);
  if (a.action === 'wait') a.amount = checkAmount(v.amount, 'amount', 0, 5000);
  return a;
}

/** Checks the list of steps the model wants filmed. */
export function checkSteps(v: unknown, narrate: boolean): FilmStep[] {
  if (!Array.isArray(v) || v.length === 0) throw new Error('steps must be a non-empty list');
  if (v.length > 120) throw new Error('a take has at most 120 steps; film a shorter flow');
  return v.map((raw, i) => {
    const what = `steps[${i}]`;
    if (!isObject(raw)) throw new Error(`${what} must be an object`);
    onlyKeys(raw, ['do', 'target', 'value', 'text', 'amount'], what);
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
    if (s.do === 'scroll') s.amount = checkAmount(raw.amount, `${what}.amount`, -20000, 20000);
    if (s.do === 'pause') s.amount = checkAmount(raw.amount, `${what}.amount`, 0, 10000);
    return s;
  });
}

/** The live Playwright locator for a target. */
export function locate(page: Page, t: Target): Locator {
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
  return t.nth === undefined ? name : `${name} #${t.nth}`;
}

/** Source code for a target, such as `page.getByRole('button', { name: "Save" })`. */
export function targetCode(t: Target): string {
  const q = (s: string) => JSON.stringify(s);
  const opts = (fields: Record<string, Json>) => {
    const parts = Object.entries(fields).map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
    return parts.length ? `, { ${parts.join(', ')} }` : '';
  };
  const exact: Record<string, Json> = t.exact === undefined ? {} : { exact: t.exact };
  let code: string;
  switch (t.by) {
    case 'role':
      code = `page.getByRole(${q(t.value)}${opts({ ...(t.name ? { name: t.name } : {}), ...exact })})`;
      break;
    case 'label':
      code = `page.getByLabel(${q(t.value)}${opts(exact)})`;
      break;
    case 'placeholder':
      code = `page.getByPlaceholder(${q(t.value)}${opts(exact)})`;
      break;
    case 'text':
      code = `page.getByText(${q(t.value)}${opts(exact)})`;
      break;
    case 'testId':
      code = `page.getByTestId(${q(t.value)})`;
      break;
    case 'css':
      code = `page.locator(${q(t.value)})`;
      break;
  }
  return t.nth === undefined ? code : `${code}.nth(${t.nth})`;
}

function looksLikePassword(t: Target): boolean {
  return PASSWORD.test([t.value, t.name ?? ''].join(' '));
}

export interface TakeSource {
  /** The page the take starts on, as a full URL. */
  url: string;
  goal: string;
  steps: FilmStep[];
  viewport?: Size;
  /** Relative to the take file. */
  storageState?: string;
  /** Module the take imports `defineTake` from. Default 'scriptcam'. */
  importFrom?: string;
}

/** Writes a take: the steps as Playwright calls, typed at a readable speed, with pauses to see each result. */
export function compileTake(src: TakeSource): { code: string; actions: number; passwords: number } {
  const start = new URL(src.url);
  const q = (s: string) => JSON.stringify(s);
  const body: string[] = ['await pause(800);'];
  let actions = 0;
  let passwords = 0;
  const used = new Set<string>(['page', 'pause']);
  for (const s of src.steps) {
    const target = s.target ? targetCode(s.target) : '';
    switch (s.do) {
      case 'mark':
        used.add('mark');
        body.push(`mark(${q(s.text!)});`);
        continue;
      case 'say':
        used.add('say');
        body.push(`await say(${q(s.text!)});`);
        continue;
      case 'callout':
        used.add('callout');
        body.push(`await callout(${target}, ${q(s.text!)});`);
        continue;
      case 'pause':
        body.push(`await pause(${s.amount});`);
        continue;
      case 'scroll':
        used.add('scroll');
        body.push(`await scroll(${s.amount});`, 'await pause(600);');
        actions++;
        continue;
      case 'goto': {
        const to = new URL(s.value!, start);
        body.push(`await page.goto(${q(to.origin === start.origin ? to.pathname + to.search + to.hash : to.href)});`, 'await pause(900);');
        actions++;
        continue;
      }
      case 'fill': {
        actions++;
        if (looksLikePassword(s.target!)) {
          passwords++;
          body.push(`await ${target}.fill(process.env.TAKE_PASSWORD ?? '');`, 'await pause(600);');
          continue;
        }
        // Typed into the field as it is: fill('') would show as a Delete key press.
        const delay = s.value!.length > 60 ? 30 : 80;
        body.push(`await ${target}.pressSequentially(${q(s.value!)}, { delay: ${delay} });`, 'await pause(600);');
        continue;
      }
      case 'press':
        actions++;
        body.push(s.target ? `await ${target}.press(${q(s.value!)});` : `await page.keyboard.press(${q(s.value!)});`, 'await pause(1200);');
        continue;
      case 'select':
        actions++;
        body.push(`await ${target}.selectOption({ label: ${q(s.value!)} });`, 'await pause(900);');
        continue;
      case 'hover':
        actions++;
        body.push(`await ${target}.hover();`, 'await pause(500);');
        continue;
      default:
        // click, dblclick, check, uncheck
        actions++;
        body.push(`await ${target}.${s.do}();`, 'await pause(900);');
    }
  }
  body.push('await pause(1500);');
  const config: Record<string, Json> = { baseURL: start.origin, url: start.pathname + start.search + start.hash };
  if (src.viewport) config.viewport = { width: src.viewport.width, height: src.viewport.height };
  if (src.storageState) config.storageState = src.storageState;
  const configCode = `{ ${Object.entries(config).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ')} }`;
  const ctx = ['page', 'mark', 'pause', 'scroll', 'callout', 'say'].filter((n) => used.has(n));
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
