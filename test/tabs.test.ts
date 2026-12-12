import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { record, type RecordResult } from '../src/record.ts';
import type { ScrollEvent, TabEvent, Track } from '../src/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), 'scriptcam-tabs-'));
let result: RecordResult;
let track: Track;

before(async () => {
  result = await record({ script: path.join(here, 'fixtures/tabs.take.ts'), outDir: out, fps: 30 });
  track = JSON.parse(readFileSync(result.track, 'utf8')) as Track;
});
after(() => rmSync(out, { recursive: true, force: true }));

/** The page's background colour in the captured frame shown at `t`. */
async function backgroundAt(t: number): Promise<string> {
  const frame = track.frames.findLast((f) => f.t <= t) ?? track.frames[0]!;
  const img = await loadImage(path.join(out, frame.file));
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const [r, g, b] = ctx.getImageData(img.width - 4, img.height - 4, 1, 1).data;
  return [r, g, b].map((v) => (v! >= 0xf6 ? 'f' : v! >= 0xe6 ? 'e' : v! >= 0xd6 ? 'd' : '?')).join('');
}

test('the video follows the take into a new tab and back when it closes', async () => {
  const tabs = track.events.filter((e): e is TabEvent => e.kind === 'tab');
  assert.deepEqual(
    tabs.map((e) => e.opened),
    [true, false],
    `tab events: ${JSON.stringify(tabs)}`,
  );
  // Before the switch, the first tab (#eef); after it, the help tab (#fed); then the first again.
  assert.equal(await backgroundAt(tabs[0]!.t - 50), 'eef');
  const clickHelp = track.events.find((e) => e.kind === 'click' && e.target.label === 'Got it');
  assert.ok(clickHelp, 'the click in the help tab was logged');
  assert.equal(await backgroundAt(clickHelp.t), 'fed');
  // Back on the first tab (green once Done is clicked).
  assert.match(await backgroundAt(tabs[1]!.t + 400), /^(eef|efe)$/);
});

test('scroll() scrolls the tab on camera, and the steps name the tabs', () => {
  const s = track.events.find((e): e is ScrollEvent => e.kind === 'scroll');
  assert.ok(s, 'no scroll logged');
  assert.ok(s.to.y - s.from.y >= 350, `scrolled ${s.to.y - s.from.y} px`);
  // Chrome may stop a pixel or two short of the wheel distance.
  const labels = result.steps!.steps.map((x) => x.label.replace(/^Scroll down \d+ px$/, 'Scroll down'));
  assert.deepEqual(labels, [
    'Click "Open help"',
    'Open /help.html in a new tab',
    'Click "Got it"',
    'Scroll down',
    'Go back to the tab with /tabs.html',
    'Click "Done"',
  ]);
});
