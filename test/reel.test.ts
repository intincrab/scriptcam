import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { recordReel, type ReelResult } from '../src/reel.ts';
import type { Scene } from '../src/scene-frame.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), 'scriptcam-reel-'));
const script = path.join(here, 'fixtures/demo.reel.ts');
const FPS = 30;
let result: ReelResult;

before(async () => {
  result = await recordReel({ script, outDir: out, fps: FPS });
});
after(() => rmSync(out, { recursive: true, force: true }));

const frames = (ms: number) => Math.round((ms / 1000) * FPS);

test('clips sit end to end, overlapping where the reel fades', () => {
  assert.deepEqual(
    result.clips.map((c) => [c.kind, c.takes ?? c.title]),
    [
      ['title', 'Three takes'],
      ['take', ['basic']],
      ['take', ['tabs']],
      ['side', ['windows', 'tabs']],
    ],
  );
  const [title, basic, tabs, side] = result.clips;
  assert.equal(title!.t, 0);
  assert.equal(title!.end, 1000);
  assert.ok(Math.abs(title!.end - basic!.t - 400) <= 34, `fade of ${title!.end - basic!.t} ms`);
  assert.equal(tabs!.t, basic!.end); // a cut
  assert.ok(Math.abs(tabs!.end - side!.t - 300) <= 34, `fade of ${tabs!.end - side!.t} ms`);
  assert.equal(result.durationMs, side!.end);
  assert.deepEqual(result.recorded.sort(), ['basic', 'tabs', 'windows']);
});

test('the video has every frame of the reel', () => {
  const probe = execFileSync(
    'ffprobe',
    ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames,width,height', '-of', 'csv=p=0', result.video],
    { encoding: 'utf8' },
  ).trim();
  assert.equal(probe, `1920,1080,${result.frames}`);
});

test('a mark trims a take: basic ends where it marked the end', () => {
  const scene = JSON.parse(readFileSync(path.join(out, 'basic', 'scene.json'), 'utf8')) as Scene;
  const basic = result.clips[1]!;
  assert.ok(frames(basic.end - basic.t) < scene.frames, 'the tail after mark("end") is still there');
});

test('steps of every take, on the reel clock, with stills and a sheet', () => {
  const takes = new Set(result.steps.map((s) => s.take));
  assert.deepEqual([...takes].sort(), ['basic', 'tabs', 'windows']);
  for (let i = 1; i < result.steps.length; i++) assert.ok(result.steps[i]!.t >= result.steps[i - 1]!.t);
  for (const s of result.steps) assert.ok(existsSync(path.join(out, s.still)), `missing ${s.still}`);
  // A take's steps land inside the clip that first shows it.
  const tabs = result.clips[2]!;
  for (const s of result.steps.filter((x) => x.take === 'tabs')) assert.ok(s.t >= tabs.t && s.t <= tabs.end, `${s.label} at ${s.t}`);
  assert.ok(existsSync(result.sheet));
  assert.ok(existsSync(path.join(out, 'windows', 'steps.json')));
  const json = JSON.parse(readFileSync(path.join(out, 'reel.json'), 'utf8')) as { clips: unknown[]; steps: unknown[] };
  assert.equal(json.clips.length, 4);
  assert.equal(json.steps.length, result.steps.length);
});

test('--reuse joins the same recordings again without filming', async () => {
  const again = await recordReel({ script, outDir: out, fps: FPS, reuse: true });
  assert.deepEqual(again.recorded, []);
  assert.deepEqual(again.reused.sort(), ['basic', 'tabs', 'windows']);
  assert.equal(again.frames, result.frames);
});

test('a take cut into several clips keeps the steps of each', async () => {
  const split = await recordReel({ script: path.join(here, 'fixtures/split.reel.ts'), outDir: out, fps: FPS, reuse: true });
  assert.deepEqual(split.recorded, []);
  const [first, , last] = split.clips;
  const inFirst = split.steps.filter((s) => s.t >= first!.t && s.t < first!.end);
  const inLast = split.steps.filter((s) => s.t >= last!.t && s.t <= last!.end);
  assert.ok(inFirst.length > 0, 'no steps from the first clip');
  assert.ok(inLast.length > 0, `no steps from the last clip: ${JSON.stringify(split.steps)}`);
  assert.equal(new Set(split.steps.map((s) => s.n)).size, split.steps.length);
});
