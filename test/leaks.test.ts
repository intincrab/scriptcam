import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { record, type RecordResult } from '../src/record.ts';
import type { StepsReport } from '../src/steps.ts';
import type { Track } from '../src/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const runs: Record<'blur' | 'block', { out: string; result: RecordResult; track: Track }> = {} as never;

before(async () => {
  for (const style of ['blur', 'block'] as const) {
    const out = mkdtempSync(path.join(tmpdir(), `scriptcam-leaks-${style}-`));
    const result = await record({ script: path.join(here, `fixtures/private-${style}.take.ts`), outDir: out, fps: 30, walkthrough: style === 'blur' });
    runs[style] = { out, result, track: JSON.parse(readFileSync(result.track, 'utf8')) as Track };
  }
});
after(() => {
  for (const r of Object.values(runs)) rmSync(r.out, { recursive: true, force: true });
});

/** Every text file the take wrote. */
const texts = (dir: string) =>
  readdirSync(dir)
    .filter((f) => /\.(json|html|md|srt|txt)$/.test(f))
    .map((f) => readFileSync(path.join(dir, f), 'utf8'))
    .join('\n');

test("a link's query string and token fragment reach no file, and a hash route still names the step", () => {
  const { out, track } = runs.blur;
  const all = texts(out);
  for (const secret of ['SECRET123', 'FRAG456', 'reset_token', 'access_token']) assert.ok(!all.includes(secret), secret);
  const labels = (JSON.parse(readFileSync(path.join(out, 'steps.json'), 'utf8')) as StepsReport).steps.map((s) => s.label);
  assert.ok(labels.includes('Open /private.html#/settings'), labels.join(' | '));
  assert.ok(labels.includes('Open /next.html'), labels.join(' | '));
  assert.ok(track.events.some((e) => e.kind === 'navigate' && e.url.endsWith('/next.html')));
});

test("the app's console error is kept, without its email or token", () => {
  const { out, track } = runs.blur;
  const error = track.problems!.find((p) => p.kind === 'console')!;
  assert.equal(error.message, 'Sync failed for [email] with token=[hidden]');
  const all = texts(out);
  assert.ok(!all.includes('ada@example.com') && !all.includes('abc123secret456'));
});

/** Pixels in a row of the page (CSS px from the top) that differ sharply from their right neighbour. */
async function sharpness(file: string, top: number, dpr: number): Promise<number> {
  const img = await loadImage(readFileSync(file));
  const [x, y, w, h] = [40 * dpr, top * dpr, 320 * dpr, 30 * dpr];
  const ctx = createCanvas(w, h).getContext('2d');
  ctx.drawImage(img, x, y, w, h, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  let sharp = 0;
  for (let i = 0; i + 4 < d.length; i += 4) if (Math.abs(d[i]! + d[i + 1]! + d[i + 2]! - d[i + 4]! - d[i + 5]! - d[i + 6]!) > 120) sharp++;
  return sharp / (w * h);
}

/** The page as last filmed before the take left it. */
const before_ = ({ out, track }: (typeof runs)['blur']) => {
  const left = track.events.find((e) => e.kind === 'navigate' && e.url.includes('next'))!.t;
  return path.join(out, track.frames.filter((f) => f.t < left).at(-1)!.file);
};

for (const style of ['blur', 'block'] as const) {
  test(`${style}: redaction reaches shadow roots, open, closed, written in the HTML or rewritten`, async () => {
    const run = runs[style];
    const frame = before_(run);
    const dpr = run.track.deviceScaleFactor;
    const plain = await sharpness(frame, 280, dpr);
    assert.ok(plain > 0.005, `the plain row should be sharp (${plain})`);
    for (const [name, top] of [['document', 30], ['open', 80], ['closed', 130], ['written', 180], ['rewritten', 230]] as const) {
      const s = await sharpness(frame, top, dpr);
      assert.ok(s < plain / 8, `${name}: the email should be ${style === 'block' ? 'covered' : 'blurred'} (${s} vs ${plain})`);
    }
  });
}

test('block leaves no text at all where blur leaves soft shapes', async () => {
  const soft = async (style: 'blur' | 'block') => {
    const run = runs[style];
    const img = await loadImage(readFileSync(before_(run)));
    const dpr = run.track.deviceScaleFactor;
    // Inside the element, clear of the block's rounded corners.
    const [w, h] = [280 * dpr, 16 * dpr];
    const ctx = createCanvas(w, h).getContext('2d');
    ctx.drawImage(img, 60 * dpr, 37 * dpr, w, h, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    // Spread of brightness across the row: text, even blurred, varies; a flat block doesn't.
    const v: number[] = [];
    for (let i = 0; i < d.length; i += 4) v.push(d[i]! + d[i + 1]! + d[i + 2]!);
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    return Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
  };
  const [blur, block] = [await soft('blur'), await soft('block')];
  assert.ok(block < 4, `the block should be flat (${block})`);
  assert.ok(blur > block * 3, `blur ${blur} vs block ${block}`);
});
