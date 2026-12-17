import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { DomCapture } from '../src/dom.ts';
import { recapture } from '../src/recapture.ts';
import { record } from '../src/record.ts';
import type { ChangeEvent, NavigateEvent, Track } from '../src/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), 'scriptcam-recapture-'));
after(() => rmSync(out, { recursive: true, force: true }));

const take = path.join(out, 'basic');
let track: Track;
before(async () => {
  await record({ script: path.join(here, 'fixtures/basic.take.ts'), outDir: take, dom: true, noVideo: true });
  track = JSON.parse(readFileSync(path.join(take, 'track.json'), 'utf8')) as Track;
});

async function pixels(file: string) {
  const img = await loadImage(readFileSync(file));
  const ctx = createCanvas(img.width, img.height).getContext('2d');
  ctx.drawImage(img, 0, 0);
  return { width: img.width, height: img.height, data: ctx.getImageData(0, 0, img.width, img.height).data };
}

/** Peak signal-to-noise ratio of `a` against `b` inside a box of device px, dB. */
async function psnr(a: string, b: string, box?: { x: number; y: number; width: number; height: number }): Promise<number> {
  const [pa, pb] = await Promise.all([pixels(a), pixels(b)]);
  const r = box ?? { x: 0, y: 0, width: pa.width, height: pa.height };
  let se = 0;
  let n = 0;
  for (let y = r.y; y < r.y + r.height; y++) {
    for (let x = r.x; x < r.x + r.width; x++) {
      const i = (y * pa.width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const d = pa.data[i + c]! - pb.data[i + c]!;
        se += d * d;
        n++;
      }
    }
  }
  return se === 0 ? Infinity : 10 * Math.log10((255 * 255) / (se / n));
}

const filmed = (f: { file: string }) => path.join(take, f.file.replace(/^frames\//, 'frames.pixels/'));
const shot = (f: { file: string }) => path.join(take, f.file);

test('record --dom writes the page as rrweb events on the track clock', () => {
  const dom = JSON.parse(readFileSync(path.join(take, 'dom.json'), 'utf8')) as DomCapture;
  assert.equal(dom.version, 1);
  // A full snapshot of each page: the first and the one the link opens.
  assert.equal(dom.events.filter((e) => e.type === 2).length, 2);
  // Every keystroke, so typing shows letter by letter.
  const typed = dom.events.filter((e) => e.type === 3 && (e.data as { source?: number }).source === 5).map((e) => (e.data as { text?: string }).text);
  assert.deepEqual(typed.slice(0, 5), ['h', 'he', 'hel', 'hell', 'hello']);
  const last = dom.events.at(-1)!.timestamp - dom.t0;
  assert.ok(last > 0 && last <= track.durationMs, `last event at ${last} ms`);
});

test('recapture without changes redraws the filmed frames', async () => {
  const result = await recapture({ outDir: take });
  assert.equal(result.frames, track.frames.length);
  assert.ok(result.shots > 1 && result.shots < track.frames.length, `${result.shots} shots`);
  assert.equal(result.patched, 0);
  // Chrome's screencast is a little softer and taller than a screenshot, so not identical.
  for (const f of [track.frames[0]!, track.frames.at(-1)!]) {
    const db = await psnr(shot(f), filmed(f));
    assert.ok(db > 22, `${f.file}: ${db.toFixed(1)} dB`);
  }
});

test('frames of a page filmed before its DOM snapshot keep their filmed pixels', async () => {
  // rrweb snapshots a page at its load, after it first paints. On a slow machine the
  // take's last frames can show the next page before that, with nothing to rebuild it from.
  const slow = path.join(out, 'slow-load');
  cpSync(take, slow, { recursive: true });
  const nav = track.events.filter((e): e is NavigateEvent => e.kind === 'navigate').at(-1)!;
  assert.ok(nav.t > 0, 'the take follows a link while filming');
  const dom = JSON.parse(readFileSync(path.join(slow, 'dom.json'), 'utf8')) as DomCapture;
  const late = dom.t0 + track.frames.at(-1)!.t + 1000;
  const from = dom.events.findIndex((e) => e.timestamp >= dom.t0 + nav.t);
  const shift = late - dom.events[from]!.timestamp;
  for (const e of dom.events.slice(from)) e.timestamp += shift;
  writeFileSync(path.join(slow, 'dom.json'), JSON.stringify(dom));

  const result = await recapture({ outDir: slow });
  const after = track.frames.filter((f) => f.t >= nav.t);
  assert.ok(after.length > 0);
  assert.equal(result.kept, after.length);
  const original = (f: { file: string }) => path.join(slow, f.file.replace(/^frames\//, 'frames.pixels/'));
  for (const f of after) assert.ok(readFileSync(path.join(slow, f.file)).equals(readFileSync(original(f))), `${f.file} is the filmed frame`);
  // Frames before the link are still rebuilt from the DOM.
  assert.ok(result.shots > 1, `${result.shots} shots`);
});

test('recapture swaps text and adds CSS; reset puts the filmed frames back', async () => {
  await recapture({ outDir: take, replace: [['I agree', 'I accept every term']], css: 'h1 { color: blue; }\n.spacer { background: rgb(255, 0, 0) !important; }', redact: ['h1'], redactStyle: 'block' });
  const agree = track.events.find((e): e is ChangeEvent => e.kind === 'change')!;
  const f = track.frames.find((fr) => fr.t > agree.t && fr.t < agree.t + 400)!;
  const s = track.frameSize.width / track.viewport.width;
  const b = agree.target.box;
  // The label to the right of the box reads differently; the page beside it doesn't.
  const label = { x: Math.round((b.x + b.width) * s), y: Math.round(b.y * s), width: Math.round(160 * s), height: Math.round(b.height * s) };
  assert.ok((await psnr(shot(f), filmed(f), label)) < 20, 'the label changed');
  const beside = { ...label, x: label.x + Math.round(400 * s) };
  assert.ok((await psnr(shot(f), filmed(f), beside)) > 30, 'the rest did not');
  // The spacer, below the button, is red now.
  const first = await pixels(shot(track.frames[0]!));
  const at = (Math.round(450 * s) * first.width + Math.round(400 * s)) * 4;
  assert.deepEqual([...first.data.slice(at, at + 3)].map((v) => Math.round(v / 16)), [16, 0, 0]);

  await recapture({ outDir: take, reset: true });
  assert.ok(!existsSync(path.join(take, 'frames.pixels')));
  assert.equal(readdirSync(path.join(take, 'frames')).length, track.frames.length);
});

test('record --dom leaves redacted elements and passwords out of dom.json', { timeout: 60_000 }, async () => {
  const dir = path.join(out, 'redact');
  await record({ script: path.join(here, 'fixtures/redact.take.ts'), outDir: dir, dom: true, noVideo: true });
  const json = readFileSync(path.join(dir, 'dom.json'), 'utf8');
  assert.ok(json.includes('Ada Lovelace'), 'the page is there');
  for (const secret of ['ada@example.com', 'sk-live-4f9a2c71e8b0', 'Project Falcon']) assert.ok(!json.includes(secret), `${secret} leaked`);
});

test('recapture needs a DOM capture', async () => {
  const dir = path.join(out, 'nodom');
  await record({ script: path.join(here, 'fixtures/basic.take.ts'), outDir: dir, noVideo: true });
  await assert.rejects(recapture({ outDir: dir }), /has no dom\.json: film it with --dom/);
  assert.ok(existsSync(path.join(dir, 'frames')));
});
