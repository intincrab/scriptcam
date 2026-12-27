import { existsSync, readFileSync } from 'node:fs';
import module from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { collected, setRunning, SkipError, startCollecting, type FixtureDef, type SpecTest } from './playwright-test.ts';
import type { Take, TakeConfig, TakeContext } from './types.ts';

/** The module specs get for `@playwright/test`: the .ts beside this file from source, the .js once built. */
const SHIM = new URL(`./playwright-test${path.extname(fileURLToPath(import.meta.url))}`, import.meta.url).href;

const PLAYWRIGHT_TEST = new Set(['@playwright/test', 'playwright/test']);
const EXTENSIONS = ['.ts', '.tsx', '.mts', '.js', '.mjs', '/index.ts', '/index.js'];

let installed = false;

/**
 * Lets Node import a Playwright project's specs as Playwright Test would:
 * `@playwright/test` is scriptcam's stand-in, relative imports may leave out the
 * extension, TypeScript that only strips can't run (enums, parameter properties) is
 * transformed, and files with `import` or `export` are ES modules whatever package.json says.
 */
export function installSpecHooks(): void {
  if (installed) return;
  installed = true;
  const { registerHooks, stripTypeScriptTypes } = module as unknown as {
    registerHooks?: (hooks: Record<string, Fn>) => void;
    stripTypeScriptTypes?: (code: string, opts: { mode: 'strip' | 'transform' }) => string;
  };
  if (!registerHooks) return; // Node before 22.15; engines asks for 22.18
  // Playwright projects are seldom "type": "module", and Node warns about each spec it
  // reparses, and about the transform below; Playwright Test doesn't, so neither does this.
  const emit = process.emitWarning.bind(process);
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const text = typeof warning === 'string' ? warning : warning.message;
    const code = typeof rest[0] === 'object' && rest[0] ? (rest[0] as { code?: string }).code : rest[1];
    if (code === 'MODULE_TYPELESS_PACKAGE_JSON' || /stripTypeScriptTypes/.test(text)) return;
    (emit as (...a: unknown[]) => void)(warning, ...rest);
  }) as typeof process.emitWarning;
  registerHooks({
    resolve(specifier: string, context: { parentURL?: string }, next: Fn) {
      if (PLAYWRIGHT_TEST.has(specifier) && context.parentURL !== SHIM) return { url: SHIM, shortCircuit: true };
      try {
        return next(specifier, context);
      } catch (err) {
        const parent = context.parentURL;
        if (!/^\.{1,2}\//.test(specifier) || !parent?.startsWith('file:') || parent.includes('/node_modules/') || (err as { code?: string }).code !== 'ERR_MODULE_NOT_FOUND') throw err;
        for (const ext of EXTENSIONS) {
          const url = new URL(specifier + ext, parent);
          if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
        }
        throw err;
      }
    },
    load(url: string, context: { format?: string | null }, next: Fn) {
      if (!isProjectModule(url, context.format)) return next(url, context);
      const file = fileURLToPath(url);
      if (!stripTypeScriptTypes || !/\.(?:tsx?|mts)$/.test(file)) return next(url, { ...context, format: 'module' });
      const code = readFileSync(file, 'utf8');
      let source: string;
      try {
        source = stripTypeScriptTypes(code, { mode: 'strip' }); // keeps line numbers
      } catch (err) {
        if ((err as { code?: string }).code !== 'ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX') throw err;
        source = stripTypeScriptTypes(code, { mode: 'transform' });
      }
      return { format: 'module', source, shortCircuit: true };
    },
  });
}

type Fn = (...args: any[]) => any;

/** A line that starts an import or export statement, which only an ES module can hold. */
const MODULE_SYNTAX = /^(?:import\s*(?:["'{*]|[\w$]+\s*(?:,|from\b)|type\b)|export\s*(?:[{*]|(?:default|const|let|var|function|class|async|enum|interface|type|abstract)\b))/m;

/**
 * Whether a file of the project's, rather than a package's, is an ES module. Node goes by
 * package.json first, so in a `"type": "commonjs"` project, which is what `npm init` makes,
 * it would read a take as CommonJS and fail on its first import.
 */
function isProjectModule(url: string, format: string | null | undefined): boolean {
  if (!url.startsWith('file:') || url.includes('/node_modules/')) return false;
  const file = fileURLToPath(url);
  if (!/\.(?:tsx?|mts|js)$/.test(file)) return false; // .cts and .cjs say what they are
  return !!format?.startsWith('module') || file.endsWith('.mts') || MODULE_SYNTAX.test(readFileSync(file, 'utf8'));
}

const seen = new Map<string, { mod: { default?: unknown }; tests: SpecTest[] }>();

/** Imports a take or spec, with the tests it registered. Imported again only when the URL changes (`record --watch`). */
export async function importCollecting(url: string): Promise<{ mod: { default?: unknown }; tests: SpecTest[] }> {
  const known = seen.get(url);
  if (known) return known;
  installSpecHooks();
  startCollecting();
  const mod = (await import(url)) as { default?: unknown };
  const result = { mod, tests: collected() };
  seen.set(url, result);
  return result;
}

export const PLAYWRIGHT_CONFIGS = ['playwright.config.ts', 'playwright.config.mts', 'playwright.config.js', 'playwright.config.mjs'];

/** The nearest playwright.config at or above `dir`, up to the project's root. */
export function findPlaywrightConfig(dir: string): string | undefined {
  let at = path.resolve(dir);
  for (;;) {
    for (const name of PLAYWRIGHT_CONFIGS) {
      const file = path.join(at, name);
      if (existsSync(file)) return file;
    }
    if (existsSync(path.join(at, 'package.json')) || existsSync(path.join(at, '.git'))) return undefined;
    const up = path.dirname(at);
    if (up === at) return undefined;
    at = up;
  }
}

/** Options from `use` that scriptcam films with. */
function takeConfig(use: Record<string, unknown>, base: string): TakeConfig {
  const cfg: TakeConfig = {};
  if (typeof use.baseURL === 'string') cfg.baseURL = use.baseURL;
  const vp = use.viewport as { width?: unknown; height?: unknown } | null | undefined;
  if (vp && typeof vp.width === 'number' && typeof vp.height === 'number') cfg.viewport = { width: vp.width, height: vp.height };
  // Playwright resolves storageState from the config's folder; the take resolves it from the spec's.
  if (typeof use.storageState === 'string') cfg.storageState = path.resolve(base, use.storageState);
  return cfg;
}

/** Picks the test to film: the one matching `grep`, or the only one. */
export function pickTest(tests: SpecTest[], grep: string | undefined, file: string): SpecTest {
  const only = tests.some((t) => t.only);
  const runnable = tests.filter((t) => !t.skipped && (!only || t.only));
  let matches = runnable;
  // A track names its test by its full title, which may hold characters a regex reads otherwise.
  const exact = grep ? runnable.find((t) => t.title === grep) : undefined;
  if (exact) return exact;
  if (grep) {
    let re: RegExp;
    try {
      re = new RegExp(grep, 'i');
    } catch {
      re = new RegExp(grep.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    }
    matches = runnable.filter((t) => re.test(t.title));
  }
  const list = (ts: SpecTest[]) => ts.map((t) => `\n  ${t.title}`).join('');
  if (matches.length === 1) return matches[0]!;
  if (!runnable.length) throw new Error(`${file} has no tests to film${tests.length ? ': every test is skipped' : ''}`);
  if (!matches.length) throw new Error(`No test in ${file} matches --grep ${JSON.stringify(grep)}. Its tests:${list(runnable)}`);
  throw new Error(`${file} has ${matches.length} tests${grep ? ` matching --grep ${JSON.stringify(grep)}` : ''}; pick one with --grep:${list(matches)}`);
}

/**
 * A spec's test as a take. The settings come from playwright.config's `use`, then the
 * spec's `test.use` calls; fixtures, hooks and `test.step` run as Playwright Test runs
 * them, with `page` and `context` the ones scriptcam films.
 */
export async function specTake(script: string, tests: SpecTest[], grep: string | undefined): Promise<Take & { title: string }> {
  const t = pickTest(tests, grep, path.basename(script));
  const pwConfig = findPlaywrightConfig(path.dirname(script));
  let use: Record<string, unknown> = {};
  let base = path.dirname(script);
  if (pwConfig) {
    const { mod } = await importCollecting(pathToFileURL(pwConfig).href);
    const cfg = mod.default as { use?: Record<string, unknown> } | undefined;
    use = { ...cfg?.use };
    base = path.dirname(pwConfig);
  }
  for (const u of t.use) use = { ...use, ...u };
  return {
    title: t.title,
    config: takeConfig(use, base),
    run: (ctx) => runTest(t, use, ctx),
  };
}

interface Live {
  value: unknown;
  teardown?: () => Promise<void>;
}

/** The fixture names a function destructures from its first argument, as Playwright reads them; undefined for all. */
export function fixtureNames(fn: Fn): string[] | undefined {
  const src = fn.toString();
  const open = src.indexOf('(');
  const arrow = /^\s*(async\s+)?([A-Za-z_$][\w$]*)\s*=>/.exec(src);
  if (arrow) return arrow[2] === '_' ? [] : undefined;
  if (open < 0) return undefined;
  const rest = src.slice(open + 1).trimStart();
  if (rest.startsWith(')')) return [];
  if (!rest.startsWith('{')) return /^_\s*[,)]/.test(rest) ? [] : undefined;
  let depth = 0;
  let end = 0;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '{') depth++;
    else if (rest[i] === '}' && --depth === 0) {
      end = i;
      break;
    }
  }
  const names: string[] = [];
  let level = 0;
  let part = '';
  for (const ch of rest.slice(1, end) + ',') {
    if ('{[('.includes(ch)) level++;
    if ('}])'.includes(ch)) level--;
    if (ch === ',' && level === 0) {
      const name = part.trim().split(/[:=]/)[0]!.trim();
      if (name.startsWith('...')) return undefined;
      if (name) names.push(name);
      part = '';
    } else part += ch;
  }
  return names;
}

async function runTest(t: SpecTest, use: Record<string, unknown>, ctx: TakeContext): Promise<void> {
  const defs = new Map<string, FixtureDef[]>();
  for (const [name, def] of t.fixtures) defs.set(name, [...(defs.get(name) ?? []), def]);
  const live = new Map<string, Live>();
  const order: Live[] = [];
  const outputDir = path.join(tmpdir(), 'scriptcam-spec');
  const info: Record<string, unknown> = {
    title: t.titlePath.at(-1),
    titlePath: t.titlePath,
    project: { name: 'scriptcam', use },
    retry: 0,
    repeatEachIndex: 0,
    workerIndex: 0,
    parallelIndex: 0,
    outputDir,
    annotations: [],
    attachments: [],
    status: 'passed',
    expectedStatus: 'passed',
    timeout: 0,
    outputPath: (...parts: string[]) => path.join(outputDir, ...parts),
    snapshotPath: (...parts: string[]) => path.join(outputDir, ...parts),
    attach: async () => {},
    skip: (...args: unknown[]) => {
      if (args.length === 0 || args[0]) throw new SkipError('the test skips itself');
    },
    fixme: (...args: unknown[]) => {
      if (args.length === 0 || args[0]) throw new SkipError('the test is marked fixme');
    },
    fail: () => {},
    slow: () => {},
    setTimeout: () => {},
  };
  const builtins: Record<string, unknown> = {
    ...use,
    page: ctx.page,
    context: ctx.context,
    browser: ctx.context.browser(),
    browserName: 'chromium',
    request: ctx.context.request,
    playwright: undefined,
  };

  /** Sets up a fixture and what it needs, once; overrides see the one they replace under the same name. */
  const get = async (name: string, level = (defs.get(name)?.length ?? 0) - 1): Promise<unknown> => {
    const key = `${name}#${level}`;
    const have = live.get(key);
    if (have) return have.value;
    if (level < 0) {
      if (name in builtins) return builtins[name];
      throw new Error(`Fixture "${name}" isn't defined`);
    }
    let def = defs.get(name)![level];
    let options: { option?: boolean } = {};
    if (Array.isArray(def) && def.length === 2 && typeof def[1] === 'object' && def[1] !== null && !Array.isArray(def[1])) {
      options = def[1] as { option?: boolean };
      def = def[0];
    }
    let entry: Live;
    if (options.option && name in use) entry = { value: use[name] };
    else if (typeof def !== 'function') entry = { value: def };
    else entry = await setUp(name, def as Fn, (dep) => get(dep, dep === name ? level - 1 : undefined));
    live.set(key, entry);
    order.push(entry);
    return entry.value;
  };

  const setUp = async (name: string, fn: Fn, need: (dep: string) => Promise<unknown>): Promise<Live> => {
    const args = await resolve(fn, need);
    let provide!: (v: unknown) => void;
    const provided = new Promise<unknown>((r) => (provide = r));
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    const done = Promise.resolve(
      fn(
        args,
        async (value: unknown) => {
          provide(value);
          await released;
        },
        info,
      ),
    );
    const value = await Promise.race([provided, done.then(() => Promise.reject(new Error(`Fixture "${name}" finished without calling use()`)))]);
    return { value, teardown: () => (release(), done) };
  };

  const resolve = async (fn: Fn, need: (dep: string) => Promise<unknown> = (dep) => get(dep)): Promise<Record<string, unknown>> => {
    const names = fixtureNames(fn) ?? [...new Set([...Object.keys(builtins), ...defs.keys()])];
    const args: Record<string, unknown> = {};
    for (const n of names) args[n] = await need(n);
    return args;
  };

  // Fixtures marked auto run for every test.
  const autos = t.fixtures.filter(([, d]) => Array.isArray(d) && (d[1] as { auto?: boolean } | undefined)?.auto).map(([n]) => n);

  setRunning({ mark: ctx.mark, info });
  let failure: unknown;
  try {
    for (const n of new Set(autos)) await get(n);
    for (const fn of [...t.beforeAll, ...t.beforeEach]) await fn(await resolve(fn), info);
    await t.fn(await resolve(t.fn), info);
  } catch (err) {
    failure = err;
  }
  for (const fn of [...t.afterEach, ...t.afterAll]) {
    try {
      await fn(await resolve(fn), info);
    } catch (err) {
      failure ??= err;
    }
  }
  for (const f of order.reverse()) {
    try {
      await f.teardown?.();
    } catch (err) {
      failure ??= err;
    }
  }
  setRunning(undefined);
  if (failure) throw failure;
}
