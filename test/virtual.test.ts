import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { record } from '../src/record.ts';
import type { ClickEvent, MarkEvent, Track } from '../src/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), 'scriptcam-virtual-'));
let track: Track;

before(async () => {
  const result = await record({ script: path.join(here, 'fixtures/busy.take.ts'), outDir: out, fps: 60, noVideo: true });
  track = JSON.parse(readFileSync(result.track, 'utf8')) as Track;
});
after(() => rmSync(out, { recursive: true, force: true }));

/** Left edge of the red bar in a captured frame, in CSS px. */
async function barAt(file: string): Promise<number> {
  const img = await loadImage(path.join(out, file));
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const row = ctx.getImageData(0, 240, img.width, 1).data; // 120 CSS px down, through the bar
  for (let x = 0; x < img.width; x++) {
    const [r, g, b] = [row[x * 4]!, row[x * 4 + 1]!, row[x * 4 + 2]!];
    if (r > 200 && g < 80 && b < 80) return x / 2;
  }
  return NaN;
}

test('on the virtual clock every frame is 33 ms of page time apart, however busy the page', () => {
  assert.equal(track.clock, 'virtual');
  const gaps = track.frames.slice(1).map((f, i) => f.t - track.frames[i]!.t);
  assert.ok(gaps.length > 40, `only ${track.frames.length} frames`);
  for (const g of gaps) assert.ok(Math.abs(g - 1000 / 30) < 0.2, `gap of ${g} ms`);
});

test('a CSS animation moves the same distance in every frame', async () => {
  // While the bar is mid-slide: 300 px/s is 10 px a frame.
  const moves: number[] = [];
  let prev = await barAt(track.frames[3]!.file);
  for (const f of track.frames.slice(4, 40)) {
    const x = await barAt(f.file);
    moves.push(Math.round(x - prev));
    prev = x;
  }
  for (const m of moves) assert.ok(Math.abs(m - 10) <= 1, `moves: ${moves.join(' ')}`);
});

test('events and pauses are timed on the page clock', () => {
  const marks = track.events.filter((e): e is MarkEvent => e.kind === 'mark');
  const click = track.events.find((e): e is ClickEvent => e.kind === 'click');
  assert.ok(click && marks.length === 2);
  // pause(800) before anything: the first mark lands at 800 ms of video, give or take a frame.
  assert.ok(Math.abs(marks[0]!.t - 800) <= 40, `first mark at ${marks[0]!.t}`);
  assert.ok(marks[1]!.t - click.t >= 500 - 40, `pause after the click: ${marks[1]!.t - click.t} ms`);
  assert.ok(click.t >= marks[0]!.t && click.t <= marks[1]!.t);
});
