import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { record, type RecordResult } from '../src/record.ts';
import type { StepsReport } from '../src/steps.ts';
import type { ClickEvent, Track } from '../src/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), 'scriptcam-redact-'));
let result: RecordResult;
let track: Track;

before(async () => {
  result = await record({ script: path.join(here, 'fixtures/redact.take.ts'), outDir: out, fps: 30 });
  track = JSON.parse(readFileSync(result.track, 'utf8')) as Track;
});
after(() => rmSync(out, { recursive: true, force: true }));

/** Share of pixels in `box` (CSS px) with a sharp edge to their right neighbour: text has many, blur almost none. */
async function sharpness(file: string, box: { x: number; y: number; width: number; height: number }, dpr: number): Promise<number> {
  const img = await loadImage(readFileSync(file));
  const w = Math.round(box.width * dpr);
  const h = Math.round(box.height * dpr);
  const ctx = createCanvas(w, h).getContext('2d');
  ctx.drawImage(img, box.x * dpr, box.y * dpr, w, h, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  let sharp = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x + 1 < w; x++) {
      const i = (y * w + x) * 4;
      const a = d[i]! + d[i + 1]! + d[i + 2]!;
      const b = d[i + 4]! + d[i + 5]! + d[i + 6]!;
      if (Math.abs(a - b) > 120) sharp++;
    }
  }
  return sharp / (w * h);
}

test('redacted elements are named [hidden], and their text appears nowhere', () => {
  const clicks = track.events.filter((e): e is ClickEvent => e.kind === 'click');
  // selectOption picks without a click, so two clicks.
  assert.deepEqual(
    clicks.map((c) => c.target.label),
    ['[hidden]', '[hidden]'],
  );
  const steps = readFileSync(path.join(out, 'steps.json'), 'utf8');
  const all = readFileSync(result.track, 'utf8') + steps + readFileSync(path.join(out, 'scene.json'), 'utf8');
  for (const secret of ['ada@example.com', 'sk-live', 'Project Falcon']) assert.ok(!all.includes(secret), secret);
  const report = JSON.parse(steps) as StepsReport;
  assert.ok(report.steps.some((s) => s.label === 'Choose an option in "[hidden]"'), report.steps.map((s) => s.label).join(' | '));
});

test('the frames show redacted text blurred and the rest sharp', async () => {
  const last = path.join(out, track.frames.at(-1)!.file);
  const email = track.events.find((e): e is ClickEvent => e.kind === 'click')!.target.box;
  // The name in the same row, which isn't redacted, as the control.
  const name = { ...email, x: email.x - 220 };
  const blurred = await sharpness(last, email, track.deviceScaleFactor);
  const plain = await sharpness(last, name, track.deviceScaleFactor);
  assert.ok(plain > 0.005, `the plain text should be sharp (${plain})`);
  assert.ok(blurred < plain / 8, `the email should be blurred (${blurred} vs ${plain})`);
});

test('an invalid selector stops the take before filming', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'scriptcam-redact-bad-'));
  const script = path.join(here, 'fixtures/redact-bad.take.ts');
  const { writeFileSync } = await import('node:fs');
  writeFileSync(
    script,
    `import { defineTake } from '../../src/index.ts';\nexport default defineTake({ serve: './app', url: '/people.html', redact: ['td:nth-child('] }, async () => {});\n`,
  );
  try {
    await assert.rejects(record({ script, outDir: dir, noVideo: true }), /isn't a valid CSS selector/);
  } finally {
    rmSync(script, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});
