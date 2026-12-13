import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

export interface CodegenOptions {
  /** The page to start on. */
  url: string;
  /** The take file to write, such as `signup.take.ts`. */
  out: string;
  /** A saved session to start from, such as one `scriptcam login` wrote; the take uses it too. */
  storageState?: string;
  /** Viewport in CSS pixels. Default 1280×800, as a take's. */
  viewport?: { width: number; height: number };
}

export interface CodegenResult {
  file: string;
  /** Actions in the take. */
  actions: number;
  /** Fields typed into that looked like passwords: the take reads them from TAKE_PASSWORD instead. */
  passwords: number;
}

/**
 * Opens a browser with Playwright's recorder: click through the flow, close the window,
 * and the steps are written as a take, typed at a readable speed with pauses to see
 * each result.
 */
export async function codegen(opts: CodegenOptions): Promise<CodegenResult> {
  const dir = await mkdtemp(path.join(tmpdir(), 'scriptcam-codegen-'));
  const raw = path.join(dir, 'recorded.js');
  try {
    const require = createRequire(import.meta.url);
    const cli = path.join(path.dirname(require.resolve('playwright/package.json')), 'cli.js');
    const vp = opts.viewport ?? { width: 1280, height: 800 };
    const args = [cli, 'codegen', '--target', 'javascript', '--output', raw, '--viewport-size', `${vp.width},${vp.height}`];
    if (opts.storageState) args.push('--load-storage', path.resolve(opts.storageState));
    args.push(opts.url);
    const code = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(process.execPath, args, { stdio: 'inherit' });
      child.once('error', reject);
      child.once('exit', resolve);
    });
    // The recorder writes as it goes; it may also exit non-zero when its window is closed.
    const source = await readFile(raw, 'utf8').catch(() => undefined);
    if (!source) throw new Error(`the recorder ${code === 0 ? 'closed without recording anything' : `stopped (exit ${code})`}`);
    const file = path.resolve(opts.out);
    const storageState = opts.storageState ? path.relative(path.dirname(file), path.resolve(opts.storageState)) : undefined;
    const take = takeFromCodegen(source, {
      ...(storageState ? { storageState } : {}),
      ...(opts.viewport ? { viewport: opts.viewport } : {}),
    });
    await writeFile(file, take.code);
    return { file, actions: take.actions, passwords: take.passwords };
  } finally {
    // The recorder's own file holds whatever was typed, passwords included.
    await rm(dir, { recursive: true, force: true });
  }
}

const ACTION = /^await (\w+)\.(.+)\.(click|dblclick|check|uncheck|selectOption|press|hover|setInputFiles|fill)\((.*)\);$/;
const GOTO = /^await (\w+)\.goto\((['"])(.*)\2\);$/;
/** Locators that point at a password field. */
const PASSWORD = /password|passwort|contraseña|mot de passe|passcode|\bpin\b/i;

/**
 * Turns the script Playwright's recorder writes (its `javascript` target) into a take:
 * the first page becomes the take's `url`, typing is shown key by key, and each action
 * gets a pause to see its result. Lines it doesn't know are kept as they are.
 */
export function takeFromCodegen(
  source: string,
  opts: { storageState?: string; viewport?: { width: number; height: number } } = {},
): { code: string; actions: number; passwords: number } {
  const lines = source.split('\n');
  const begin = lines.findIndex((l) => /^\s*const page = await context\.newPage\(\);\s*$/.test(l));
  const end = lines.findIndex((l, i) => i > begin && /^\s*\/\/ -{5,}/.test(l));
  if (begin < 0 || end < 0) throw new Error("this doesn't look like a script from Playwright's recorder (its javascript target)");
  const body = lines.slice(begin + 1, end).map((l) => l.trim()).filter(Boolean);

  // The page the recording started on is where the take opens, before the clock starts.
  let startUrl: URL | undefined;
  const first = GOTO.exec(body[0] ?? '');
  if (first && first[1] === 'page') {
    startUrl = new URL(first[3]!);
    body.shift();
  }
  const sameOrigin = (href: string): string => {
    try {
      const u = new URL(href);
      return startUrl && u.origin === startUrl.origin ? u.pathname + u.search + u.hash : href;
    } catch {
      return href;
    }
  };

  const out: string[] = [];
  let actions = 0;
  let passwords = 0;
  const pause = (ms: number) => out.push(`await pause(${ms});`);
  for (let i = 0; i < body.length; i++) {
    const line = body[i]!;
    const next = body[i + 1] ?? '';
    const go = GOTO.exec(line);
    if (go) {
      const href = sameOrigin(go[3]!);
      out.push('', `mark(${js(`Open ${href}`)});`, `await ${go[1]}.goto(${js(href)});`);
      pause(1000);
      actions++;
      continue;
    }
    const a = ACTION.exec(line);
    if (!a) {
      out.push(line);
      continue;
    }
    const [, subject, locator, method, args] = a as unknown as [string, string, string, string, string];
    const target = `${subject}.${locator}`;
    actions++;
    if (method === 'fill') {
      const text = parseString(args);
      if (text === undefined || text === '') {
        out.push(line);
        continue;
      }
      if (PASSWORD.test(locator)) {
        passwords++;
        out.push(`await ${target}.fill(process.env.TAKE_PASSWORD ?? '');`);
        continue;
      }
      // fill() pastes the whole text at once; typing it reads better on video.
      out.push(`await ${target}.fill('');`, `await ${target}.pressSequentially(${js(text)}, { delay: ${text.length > 60 ? 30 : 80} });`);
      if (!next.startsWith(`await ${target}.press(`)) pause(600);
      continue;
    }
    out.push(line);
    if (method === 'hover') continue;
    // Clicking into a field just before typing in it needs no pause of its own.
    if (method === 'click' && ACTION.exec(next)?.[3] === 'fill' && next.startsWith(`await ${target}.fill(`)) continue;
    pause(method === 'press' ? 1200 : 900);
  }

  const used = new Set(['page', 'mark', 'pause']);
  if (out.some((l) => /\bcontext\./.test(l))) used.add('context');
  const config: string[] = [];
  if (startUrl) config.push(`baseURL: ${js(startUrl.origin)}`, `url: ${js(startUrl.pathname + startUrl.search + startUrl.hash)}`);
  if (opts.storageState) config.push(`storageState: ${js(opts.storageState)}`);
  if (opts.viewport) config.push(`viewport: { width: ${opts.viewport.width}, height: ${opts.viewport.height} }`);
  const head = [
    "import { defineTake } from 'scriptcam';",
    '',
    '// Recorded with `scriptcam codegen`. Film it with `npx scriptcam record <this file>`.',
    '// mark() names a chapter; say(\'…\') speaks a line over the video (add `say` to the list below).',
    ...(passwords ? ['// Password fields read TAKE_PASSWORD from the environment, so the password is never saved here.'] : []),
    `export default defineTake({ ${config.join(', ')} }, async ({ ${[...used].join(', ')} }) => {`,
  ];
  const indented = ['await pause(800);', "mark('Start');", ...out, 'await pause(1500);']
    .map((l) => (l ? `  ${l}` : ''))
    // No blank line straight after another, or at the very start.
    .filter((l, k, all) => l !== '' || (k > 0 && all[k - 1] !== ''));
  return { code: [...head, ...indented, '});', ''].join('\n'), actions, passwords };
}

/** A JavaScript string literal, single-quoted. */
function js(s: string): string {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`;
}

/** The value of a single string literal argument as the recorder writes it ('…' or "…"), if that is all `args` is. */
function parseString(args: string): string | undefined {
  const m = /^(['"`])((?:\\.|(?!\1).)*)\1$/s.exec(args.trim());
  if (!m) return undefined;
  if (m[1] === '"') {
    try {
      return JSON.parse(`"${m[2]}"`) as string;
    } catch {
      return undefined;
    }
  }
  return m[2]!.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g, (_, c: string) =>
    c[0] === 'u' || c[0] === 'x' ? String.fromCharCode(parseInt(c.slice(1), 16)) : ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' } as Record<string, string>)[c] ?? c,
  );
}
