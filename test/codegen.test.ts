import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { takeFromCodegen } from '../src/codegen.ts';
import { record } from '../src/record.ts';
import { serveStatic } from '../src/serve.ts';
import type { Track } from '../src/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), 'scriptcam-codegen-'));
after(() => rmSync(out, { recursive: true, force: true }));

/** What Playwright's recorder writes with `--target javascript`, as its generator formats it. */
const recorded = (origin: string) => `const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({
    headless: false
  });
  const context = await browser.newContext({
    viewport: {
      height: 600,
      width: 960
    }
  });
  const page = await context.newPage();
  await page.goto('${origin}/');
  await page.getByRole('textbox', { name: 'Write a note' }).click();
  await page.getByRole('textbox', { name: 'Write a note' }).fill('It\\'s done');
  await page.getByRole('textbox', { name: 'Write a note' }).press('Enter');
  await page.getByRole('checkbox', { name: 'I agree' }).check();
  await page.getByRole('button', { name: 'Go' }).click();
  await page.goto('${origin}/next.html');

  // ---------------------
  await context.close();
  await browser.close();
})();`;

test('a recording becomes a take: it opens on the first page and types key by key', () => {
  const { code, actions, passwords } = takeFromCodegen(recorded('http://localhost:3000'));
  assert.equal(actions, 6);
  assert.equal(passwords, 0);
  assert.match(code, /^import \{ defineTake \} from 'scriptcam';/);
  assert.match(code, /defineTake\(\{ baseURL: 'http:\/\/localhost:3000', url: '\/' \}, async \(\{ page, mark, pause \}\) => \{/);
  assert.match(code, /\.fill\(''\);\n {2}await page\.getByRole\('textbox', \{ name: 'Write a note' \}\)\.pressSequentially\('It\\'s done', \{ delay: 80 \}\);/);
  // The page it moved to on its own becomes a chapter, at its path on the same site.
  assert.match(code, /mark\('Open \/next\.html'\);\n {2}await page\.goto\('\/next\.html'\);/);
  // Nothing of the recorder's own setup is left.
  assert.doesNotMatch(code, /chromium|browser\.close|context\.close|-{5}/);
});

test('passwords are never written into the take', () => {
  const source = recorded('https://app.example.com').replace(
    "  await page.getByRole('button', { name: 'Go' }).click();",
    "  await page.getByLabel('Password').fill('hunter2');\n  await page.locator('input[type=\"password\"]').fill('s3cret');\n  await page.getByRole('button', { name: 'Go' }).click();",
  );
  const { code, passwords } = takeFromCodegen(source);
  assert.equal(passwords, 2);
  assert.doesNotMatch(code, /hunter2|s3cret/);
  assert.match(code, /getByLabel\('Password'\)\.fill\(process\.env\.TAKE_PASSWORD \?\? ''\);/);
  assert.match(code, /TAKE_PASSWORD from the environment/);
});

test('popups and lines it does not know are kept as they are', () => {
  const source = recorded('https://app.example.com').replace(
    "  await page.getByRole('button', { name: 'Go' }).click();",
    "  const page1Promise = page.waitForEvent('popup');\n  await page.getByRole('link', { name: 'Help' }).click();\n  const page1 = await page1Promise;\n  await page1.getByRole('button', { name: 'Close' }).click();\n  await page.mouse.wheel(0, 300);",
  );
  const { code } = takeFromCodegen(source);
  assert.match(code, /const page1Promise = page\.waitForEvent\('popup'\);\n {2}await page\.getByRole\('link', \{ name: 'Help' \}\)\.click\(\);\n {2}await pause\(900\);\n {2}const page1 = await page1Promise;/);
  assert.match(code, /await page1\.getByRole\('button', \{ name: 'Close' \}\)\.click\(\);/);
  assert.match(code, /await page\.mouse\.wheel\(0, 300\);/);
  assert.throws(() => takeFromCodegen('console.log(1)'), /recorder/);
});

test('the take it writes films as it is', async () => {
  const app = await serveStatic(path.join(here, 'fixtures/app'));
  try {
    const { code } = takeFromCodegen(recorded(app.url), { viewport: { width: 960, height: 600 } });
    // The same take, importing scriptcam from this checkout instead of the package.
    const file = path.join(out, 'recorded.take.ts');
    writeFileSync(file, code.replace("from 'scriptcam'", `from ${JSON.stringify(pathToFileURL(path.join(here, '../src/index.ts')).href)}`));
    const result = await record({ script: file, outDir: path.join(out, 'take'), noVideo: true });
    const track = JSON.parse(readFileSync(result.track, 'utf8')) as Track;
    const kinds = track.events.map((e) => e.kind);
    for (const kind of ['mark', 'click', 'type', 'key', 'change', 'navigate']) assert.ok(kinds.includes(kind), `${kind} in ${kinds.join(', ')}`);
    const typed = track.events.find((e) => e.kind === 'type');
    assert.equal(typed?.kind === 'type' && typed.chars, "It's done".length);
    assert.ok(track.events.some((e) => e.kind === 'navigate' && e.url.endsWith('/next.html')));
  } finally {
    await app.close();
  }
});
