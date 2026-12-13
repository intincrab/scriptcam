import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { record } from '../src/record.ts';
import { render, type RenderResult } from '../src/render.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), 'scriptcam-render-'));
let one: RenderResult;
let three: RenderResult;
let parts = 3;

before(async () => {
  const take = path.join(out, 'take');
  await record({ script: path.join(here, '../bench/takes/short.take.ts'), outDir: take, noVideo: true });
  // Same recording, rendered in one part and in several.
  cpSync(take, path.join(out, 'b'), { recursive: true });
  one = await render({ outDir: take, workers: 1 });
  // At least three parts, the first a third of a millisecond over a whole one (3n + 2
  // frames at 60 fps, as 38 frames is 633.3 ms). Joining used to round that down to
  // 633 ms and play every later frame early.
  while (Math.round(one.frames / parts) % 3 !== 2) parts++;
  three = await render({ outDir: path.join(out, 'b'), workers: parts });
});
after(() => rmSync(out, { recursive: true, force: true }));

const probe = (file: string) =>
  execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames:format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' })
    .trim()
    .split(/\s+/)
    .map((x) => parseFloat(x.replace(/,$/, '')));

test('a video rendered in parts has every frame, as long as its timeline', () => {
  const [frames, duration] = probe(three.video);
  assert.equal(frames, three.frames);
  assert.ok(Math.abs(duration! - three.frames / 60) < 0.05, `duration ${duration} for ${three.frames} frames`);
  assert.deepEqual(probe(one.video), probe(three.video));
});

/** Every frame's time in the video, s. */
const times = (file: string) =>
  execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'csv=p=0', file], { encoding: 'utf8' })
    .trim()
    .split(/\s+/)
    .map((x) => parseFloat(x.replace(/,$/, '')));

test('parts join on the frame clock: every frame at exactly its time, as in one part', () => {
  const t = times(three.video);
  assert.equal(t.length, three.frames);
  const off = t.map((s, n) => [n, s - n / 60] as const).filter(([, d]) => Math.abs(d) > 1e-6);
  assert.deepEqual(off, [], `${parts} parts: frames off the 60 fps clock`);
  assert.deepEqual(times(one.video), t);
});

test('it looks the same as the video rendered in one part, frame for frame', () => {
  // PSNR of every frame against the one-part video; both are the same pictures through x264.
  const log = execFileSync('ffmpeg', ['-i', three.video, '-i', one.video, '-lavfi', 'psnr=stats_file=-', '-f', 'null', '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const worst = Math.min(...[...log.matchAll(/psnr_avg:(\S+)/g)].map((m) => (m[1] === 'inf' ? Infinity : Number(m[1]))));
  assert.ok(worst > 38, `worst frame PSNR ${worst} dB`);
  assert.equal(three.steps?.steps.length, one.steps?.steps.length);
});
