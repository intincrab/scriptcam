import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { record, type RecordResult } from '../src/record.ts';
import { recordReel } from '../src/reel.ts';
import type { StepsReport } from '../src/steps.ts';
import type { PageData } from '../src/walkthrough-page.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), 'scriptcam-walk-'));
let result: RecordResult;
let browser: Browser;

before(async () => {
  result = await record({ script: path.join(here, 'fixtures/redact.take.ts'), outDir: out, fps: 30, walkthrough: true });
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
  rmSync(out, { recursive: true, force: true });
});

const dataOf = (html: string) => JSON.parse(/<script type="application\/json" id="walkthrough">(.*?)<\/script>/s.exec(html)![1]!) as PageData;

test('one self-contained file: a screen per step and one to end on, each with its image inside', () => {
  assert.equal(result.walkthrough, path.join(out, 'walkthrough.html'));
  const html = readFileSync(result.walkthrough!, 'utf8');
  const data = dataOf(html);
  const report = JSON.parse(readFileSync(path.join(out, 'steps.json'), 'utf8')) as StepsReport;
  assert.equal(data.screens.length, report.steps.length + 1);
  assert.equal(data.screens.at(-1)!.kind, 'end');
  for (const s of data.screens) assert.ok(s.image !== undefined && /^data:image\/(jpeg|avif);base64,/.test(data.images[s.image]!));
  // The hotspot is the step's element, as a share of the page.
  const first = report.steps[0]!;
  const [x, , w] = data.screens[0]!.box!;
  assert.ok(Math.abs(x - (first.box!.x / 900) * 100) < 0.02 && Math.abs(w - (first.box!.width / 900) * 100) < 0.02);
  assert.equal(data.screens[0]!.action, 'click');
  // Nothing to fetch, and nothing the take redacted.
  assert.ok(!/(src|href)="https?:/.test(html.replace('href="https://www.npmjs.com/package/scriptcam"', '')));
  assert.ok(!html.includes('@example.com') && !html.includes('Project Falcon'));
  assert.equal(data.title, 'Redact');
});

test('in a browser: the highlight advances, a click beside it doesn\'t, keys and the address follow', async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const url = pathToFileURL(result.walkthrough!).href;
  await page.goto(url);
  const count = () => page.locator('.count').textContent();
  assert.equal(await count(), '1 / 4');
  await page.mouse.click(40, 400);
  assert.equal(await count(), '1 / 4');
  await page.locator('.hot').click();
  assert.equal(await count(), '2 / 4');
  assert.equal(new URL(page.url()).hash, '#2');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  assert.equal(await count(), '4 / 4');
  assert.ok(await page.locator('.card').isVisible());
  assert.equal(await page.locator('.card .go').textContent(), 'Start over');
  await page.locator('.card .go').click();
  assert.equal(await count(), '1 / 4');
  // A link to a step opens on it.
  await page.goto(url + '#3');
  await page.reload();
  assert.equal(await count(), '3 / 4');
  // The tip sits beside the highlight, inside the stage.
  const stage = (await page.locator('.stage').boundingBox())!;
  const tip = (await page.locator('.tip').boundingBox())!;
  assert.ok(tip.x >= stage.x && tip.x + tip.width <= stage.x + stage.width + 1);
  assert.deepEqual(errors, []);
  await page.close();
});

test('on a phone the tip moves under the picture', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  await page.goto(pathToFileURL(result.walkthrough!).href);
  assert.equal(await page.locator('.under .tip').count(), 1);
  const stage = (await page.locator('.stage').boundingBox())!;
  const tip = (await page.locator('.tip').boundingBox())!;
  assert.ok(stage.width <= 390 - 24 && tip.y >= stage.y + stage.height);
  await page.close();
});

test('a reel walks through its title cards and steps in order, with the narration as the text', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'scriptcam-walk-reel-'));
  try {
    const r = await recordReel({ script: path.join(here, 'fixtures/tone.reel.ts'), outDir: dir, fps: 30, walkthrough: true });
    const data = dataOf(readFileSync(r.walkthrough!, 'utf8'));
    assert.equal(data.title, 'Inviting people');
    assert.deepEqual(
      data.screens.map((s) => s.kind),
      ['title', 'step', 'end'],
    );
    const step = data.screens[1]!;
    assert.match(step.text, /^Invite someone\./);
    assert.equal(step.chapter, 'Invite');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
