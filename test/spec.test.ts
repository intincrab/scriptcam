import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadTake, record } from '../src/record.ts';
import { serveStatic } from '../src/serve.ts';
import { fixtureNames, pickTest } from '../src/spec.ts';
import type { SpecTest } from '../src/playwright-test.ts';
import type { Track } from '../src/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));

/** A Playwright project as people write them: no "type": "module", a page object, extensionless imports. */
const project = (spec: string, config = '') => {
  const root = mkdtempSync(path.join(tmpdir(), 'scriptcam-spec-'));
  writeFileSync(path.join(root, 'package.json'), '{"name":"app","private":true}');
  mkdirSync(path.join(root, 'tests', 'pages'), { recursive: true });
  if (config) writeFileSync(path.join(root, 'playwright.config.ts'), config);
  writeFileSync(
    path.join(root, 'tests', 'pages', 'home.ts'),
    `import type { Page } from '@playwright/test';
export enum Where { Home = '/' }
export class HomePage {
  constructor(private readonly page: Page) {}
  async open() { await this.page.goto(Where.Home); }
}
`,
  );
  const file = path.join(root, 'tests', 'app.spec.ts');
  writeFileSync(file, spec);
  return { root, file };
};

const t = (title: string, more: Partial<SpecTest> = {}): SpecTest => ({
  title,
  titlePath: [title],
  fn: async () => {},
  fixtures: [],
  use: [],
  beforeAll: [],
  beforeEach: [],
  afterEach: [],
  afterAll: [],
  skipped: false,
  only: false,
  ...more,
});

test('fixture names are read from the test function as Playwright reads them', () => {
  assert.deepEqual(fixtureNames(async ({ page, context: c, home = 1 }: any) => [page, c, home]), ['page', 'context', 'home']);
  assert.deepEqual(fixtureNames(async () => {}), []);
  assert.deepEqual(fixtureNames(async function ({ page }: any) { return page; }), ['page']);
  assert.equal(fixtureNames(async (all: any) => all), undefined);
  assert.equal(fixtureNames(async ({ ...all }: any) => all), undefined);
});

test('the test to film is the only one, the one --grep matches, or an exact title', () => {
  assert.equal(pickTest([t('a')], undefined, 'x').title, 'a');
  assert.equal(pickTest([t('signs up'), t('signs in')], 'up', 'x').title, 'signs up');
  assert.equal(pickTest([t('a (b)'), t('a')], 'a (b)', 'x').title, 'a (b)');
  assert.equal(pickTest([t('a'), t('b', { only: true })], undefined, 'x').title, 'b');
  assert.equal(pickTest([t('a', { skipped: true }), t('b')], undefined, 'x').title, 'b');
  assert.throws(() => pickTest([t('a'), t('b')], undefined, 'x.spec.ts'), /2 tests; pick one with --grep:\n {2}a\n {2}b/);
  assert.throws(() => pickTest([t('a')], 'zzz', 'x.spec.ts'), /No test in x.spec.ts matches/);
  assert.throws(() => pickTest([t('a', { skipped: true })], undefined, 'x.spec.ts'), /every test is skipped/);
});

test('a spec takes its settings from playwright.config, then test.use', async () => {
  const { file, root } = project(
    `import { test } from '@playwright/test';
test.use({ viewport: { width: 900, height: 600 } });
test('one', async ({ page }) => { void page; });
`,
    `import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  use: { baseURL: 'http://localhost:3000', viewport: { width: 1440, height: 900 }, storageState: 'auth.json' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
`,
  );
  const take = await loadTake(file);
  assert.equal(take.title, 'one');
  assert.deepEqual(take.config, { baseURL: 'http://localhost:3000', viewport: { width: 900, height: 600 }, storageState: path.join(root, 'auth.json') });
});

test('a file that is neither a take nor a spec says what it must be', async () => {
  const { file } = project('export const x = 1;\n');
  await assert.rejects(loadTake(file), /defineTake\(\.\.\.\)`, or be a Playwright spec/);
});

test('a spec is filmed with its fixtures, hooks, steps and expect, and its teardown runs', async () => {
  const server = await serveStatic(path.join(here, 'fixtures', 'app'));
  try {
    const log = path.join(tmpdir(), `scriptcam-spec-log-${process.pid}.txt`);
    const { file, root } = project(
      `import { test as base, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { HomePage } from './pages/home';

const seen: string[] = [];
const test = base.extend<{ home: HomePage }>({
  home: async ({ page }, use) => { seen.push('setup'); await use(new HomePage(page)); seen.push('teardown'); },
});

test.describe('app', () => {
  test.beforeEach(async ({ home }) => { await home.open(); });
  test.afterAll(async () => { writeFileSync(${JSON.stringify(log)}, seen.join(',')); });

  test('looks around', async ({ page }) => {
    await test.step('The page', async () => {
      await expect(page.locator('body')).toBeVisible();
    });
    seen.push(test.info().title);
  });
  test.skip('not this one', async () => {});
  test('another', async () => {});
});
`,
      `export default { use: { baseURL: ${JSON.stringify(server.url)} } };\n`,
    );
    const result = await record({ script: file, outDir: path.join(root, 'out'), test: 'looks', noVideo: true });
    const track = JSON.parse(readFileSync(result.track, 'utf8')) as Track;
    assert.equal(track.test, 'app › looks around');
    assert.ok(track.events.some((e) => e.kind === 'mark' && e.label === 'The page'));
    // afterAll runs before fixtures are torn down, as in Playwright Test.
    assert.equal(readFileSync(log, 'utf8'), 'setup,looks around');
  } finally {
    await server.close();
  }
});

test('a failing expect fails the take', async () => {
  const server = await serveStatic(path.join(here, 'fixtures', 'app'));
  try {
    const { file, root } = project(
      `import { test, expect } from '@playwright/test';
test('fails', async ({ page }) => {
  await page.goto('/');
  expect(1).toBe(2);
});
`,
      `export default { use: { baseURL: ${JSON.stringify(server.url)} } };\n`,
    );
    await assert.rejects(record({ script: file, outDir: path.join(root, 'out'), noVideo: true }), /toBe/);
  } finally {
    await server.close();
  }
});
