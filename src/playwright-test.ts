/**
 * What `@playwright/test` is while scriptcam films a spec. Specs import it as they
 * would in Playwright Test; `test()` and `test.describe()` register tests here instead
 * of with the runner, and `expect`, `devices` and the rest are Playwright's own.
 */
import playwrightTest from 'playwright/test';

const pw = playwrightTest as unknown as Record<string, unknown>;
export const expect = pw.expect;
export const devices = pw.devices;
export const errors = pw.errors;
export const request = pw.request;
export const chromium = pw.chromium;
export const firefox = pw.firefox;
export const webkit = pw.webkit;
export const selectors = pw.selectors;
export const mergeExpects = pw.mergeExpects;

type Fn = (...args: any[]) => any;
/** A fixture as `test.extend` declares it: a value, a function, or `[either, options]`. */
export type FixtureDef = unknown;

export interface SpecTest {
  /** The describes' titles and the test's, joined with › as Playwright prints them. */
  title: string;
  titlePath: string[];
  fn: Fn;
  /** Fixtures from `test.extend`, in the order they were declared. */
  fixtures: [string, FixtureDef][];
  /** `test.use` options, outermost first. */
  use: Record<string, unknown>[];
  beforeAll: Fn[];
  beforeEach: Fn[];
  /** Innermost first, the order they run in. */
  afterEach: Fn[];
  afterAll: Fn[];
  skipped: boolean;
  only: boolean;
}

interface Suite {
  title: string;
  use: Record<string, unknown>[];
  beforeAll: Fn[];
  beforeEach: Fn[];
  afterEach: Fn[];
  afterAll: Fn[];
  skipped: boolean;
  only: boolean;
}

const newSuite = (title: string): Suite => ({ title, use: [], beforeAll: [], beforeEach: [], afterEach: [], afterAll: [], skipped: false, only: false });

let tests: SpecTest[] = [];
let stack: Suite[] = [newSuite('')];

/** Starts collecting the tests of a file about to be imported. */
export function startCollecting(): void {
  tests = [];
  stack = [newSuite('')];
}

/** The tests the file registered since `startCollecting`. */
export function collected(): SpecTest[] {
  return tests;
}

/** What `test.step()` and `test.info()` reach while a test runs. */
export interface Running {
  mark: (label: string) => void;
  info: Record<string, unknown>;
}

let running: Running | undefined;

export function setRunning(r: Running | undefined): void {
  running = r;
}

/** Thrown by `test.skip()` or `test.fixme()` inside a test that is being filmed. */
export class SkipError extends Error {}

function makeTest(fixtures: [string, FixtureDef][]) {
  const register = (args: unknown[], flags: { skipped?: boolean; only?: boolean } = {}): void => {
    const title = String(args[0]);
    const fn = args.find((a, i) => i > 0 && typeof a === 'function') as Fn | undefined;
    if (!fn) throw new Error(`test(${JSON.stringify(title)}) has no function`);
    const suites = stack.slice(1);
    tests.push({
      title: [...suites.map((s) => s.title).filter(Boolean), title].join(' › '),
      titlePath: [...suites.map((s) => s.title).filter(Boolean), title],
      fn,
      fixtures,
      use: stack.flatMap((s) => s.use),
      beforeAll: stack.flatMap((s) => s.beforeAll),
      beforeEach: stack.flatMap((s) => s.beforeEach),
      afterEach: stack.flatMap((s) => s.afterEach).reverse(),
      afterAll: stack.flatMap((s) => s.afterAll).reverse(),
      skipped: !!flags.skipped || stack.some((s) => s.skipped),
      only: !!flags.only || stack.some((s) => s.only),
    });
  };

  const describe = (args: unknown[], flags: { skipped?: boolean; only?: boolean } = {}): void => {
    const title = typeof args[0] === 'string' ? args[0] : '';
    const fn = args.find((a) => typeof a === 'function') as Fn | undefined;
    if (!fn) throw new Error(`test.describe(${JSON.stringify(title)}) has no function`);
    const suite = newSuite(title);
    suite.skipped = !!flags.skipped;
    suite.only = !!flags.only;
    stack.push(suite);
    try {
      fn();
    } finally {
      stack.pop();
    }
  };

  /** test.skip(), test.fixme(): a test to leave out, or, called bare, the current describe or test. */
  const skipper = (args: unknown[]): void => {
    if (typeof args[0] === 'string' && args.some((a) => typeof a === 'function')) {
      register(args, { skipped: true });
      return;
    }
    const condition = args.length === 0 || typeof args[0] === 'string' ? true : typeof args[0] === 'function' ? undefined : !!args[0];
    if (condition === undefined) return; // test.skip(({ browserName }) => …): fixtures decide; scriptcam films in Chromium only
    if (running) {
      if (condition) throw new SkipError(`the test skips itself${typeof args[1] === 'string' ? `: ${args[1]}` : ''}`);
      return;
    }
    if (condition) stack.at(-1)!.skipped = true;
  };

  const test = (...args: unknown[]) => register(args);
  const describeFn = Object.assign((...args: unknown[]) => describe(args), {
    only: (...args: unknown[]) => describe(args, { only: true }),
    skip: (...args: unknown[]) => describe(args, { skipped: true }),
    fixme: (...args: unknown[]) => describe(args, { skipped: true }),
    serial: Object.assign((...args: unknown[]) => describe(args), {
      only: (...args: unknown[]) => describe(args, { only: true }),
      skip: (...args: unknown[]) => describe(args, { skipped: true }),
    }),
    parallel: Object.assign((...args: unknown[]) => describe(args), {
      only: (...args: unknown[]) => describe(args, { only: true }),
    }),
    configure: () => {},
  });
  const hook = (key: 'beforeAll' | 'beforeEach' | 'afterEach' | 'afterAll') => (...args: unknown[]) => {
    const fn = args.find((a) => typeof a === 'function') as Fn | undefined;
    if (fn) stack.at(-1)![key].push(fn);
  };

  return Object.assign(test, {
    only: (...args: unknown[]) => register(args, { only: true }),
    skip: (...args: unknown[]) => skipper(args),
    fixme: (...args: unknown[]) => skipper(args),
    fail: Object.assign((...args: unknown[]) => (typeof args[0] === 'string' ? register(args) : undefined), { only: (...args: unknown[]) => register(args, { only: true }) }),
    slow: () => {},
    setTimeout: () => {},
    describe: describeFn,
    beforeAll: hook('beforeAll'),
    beforeEach: hook('beforeEach'),
    afterEach: hook('afterEach'),
    afterAll: hook('afterAll'),
    use: (options: Record<string, unknown>) => void stack.at(-1)!.use.push(options),
    /** A step becomes a mark: a chapter in the video and a label in the steps. */
    step: async (title: string, fn: Fn) => {
      running?.mark(title);
      return fn();
    },
    info: () => {
      if (!running) throw new Error('test.info() can only be called while a test is running');
      return running.info;
    },
    extend: (more: Record<string, FixtureDef>) => makeTest([...fixtures, ...Object.entries(more)]),
    expect,
    /** @internal What mergeTests reads. */
    _fixtures: fixtures,
  });
}

export const test = makeTest([]);
export default test;

/** Joins tests made with `test.extend`. */
export function mergeTests(...all: { _fixtures: [string, FixtureDef][] }[]) {
  return makeTest(all.flatMap((t) => t._fixtures));
}

/** playwright.config.ts: kept as written; scriptcam reads its `use`. */
export function defineConfig(...configs: Record<string, unknown>[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const c of configs) Object.assign(out, c, { use: { ...(out.use as object), ...(c.use as object) } });
  return out;
}
