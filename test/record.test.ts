import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { record, TakeError, type RecordResult } from '../src/record.ts';
import type { Scene } from '../src/scene-frame.ts';
import type { ClickEvent, Track } from '../src/types.ts';
import { expected } from './fixtures/basic.take.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), 'scriptcam-test-'));
let result: RecordResult;
let track: Track;

before(async () => {
  result = await record({ script: path.join(here, 'fixtures/basic.take.ts'), outDir: path.join(out, 'basic'), fps: 30, raw: true });
  track = JSON.parse(readFileSync(result.track, 'utf8')) as Track;
});
after(() => rmSync(out, { recursive: true, force: true }));

const t0 = () => Date.parse(track.startedAt);
const clicks = () => track.events.filter((e): e is ClickEvent => e.kind === 'click');

test('frames are captured at the device scale factor', () => {
  assert.deepEqual(track.viewport, { width: 960, height: 600 });
  assert.equal(track.deviceScaleFactor, 2);
  assert.deepEqual(track.frameSize, { width: 1920, height: 1200 });
  assert.ok(track.frames.length > 10, `only ${track.frames.length} frames`);
  for (const f of track.frames) assert.ok(existsSync(path.join(result.outDir, f.file)), f.file);
  const times = track.frames.map((f) => f.t);
  assert.deepEqual(times, times.slice().sort((a, b) => a - b), 'frame times are sorted');
  assert.equal(times[0], 0);
});

test('each click logs the box Playwright measured for that element, at the right time', () => {
  const byLabel = new Map(clicks().map((c) => [c.target.label, c]));
  const names: Record<string, string> = { note: 'Write a note', agree: 'I agree', go: 'Go' };
  assert.deepEqual(
    expected.map((e) => e.name),
    ['note', 'agree', 'go'],
    'the take shares its measurements with this test',
  );
  for (const exp of expected) {
    const click = byLabel.get(names[exp.name]);
    assert.ok(click, `no click logged for ${exp.name}: ${[...byLabel.keys()].join(', ')}`);
    for (const k of ['x', 'y', 'width', 'height'] as const) {
      assert.ok(Math.abs(click.target.box[k] - exp.box[k]) < 1, `${exp.name}.${k}: ${click.target.box[k]} vs ${exp.box[k]}`);
    }
    // The page's clock and Node's agree to within a frame.
    const at = t0() + click.t;
    assert.ok(at >= exp.before - 20 && at <= exp.after + 20, `${exp.name} at ${at} outside ${exp.before}–${exp.after}`);
    // The pointer landed inside the element.
    const b = click.target.box;
    assert.ok(click.x >= b.x && click.x <= b.x + b.width && click.y >= b.y && click.y <= b.y + b.height);
  }
});

test('a click on an icon inside a button is reported as the button', () => {
  const go = clicks().find((c) => c.target.label === 'Go');
  assert.equal(go?.target.tag, 'button');
  assert.equal(go?.target.selector, '#go');
});

test('typing, keys, checkboxes, scrolling and navigation are each logged once', () => {
  const kinds = track.events.map((e) => e.kind);
  const types = track.events.filter((e) => e.kind === 'type');
  assert.equal(types.length, 1, 'checking a box must not count as typing');
  assert.ok(types[0]?.kind === 'type' && types[0].chars === 5);
  assert.ok(track.events.some((e) => e.kind === 'key' && e.key === 'Enter'));
  assert.ok(track.events.some((e) => e.kind === 'change' && e.state === 'checked'));
  const scrolls = track.events.filter((e) => e.kind === 'scroll');
  assert.equal(scrolls.length, 1, `wheel steps should form one gesture, got ${scrolls.length}`);
  assert.ok(scrolls[0]?.kind === 'scroll' && scrolls[0].to.y > 400);
  // scroll() steps every frame, even under slowMo: no long gap between frames mid-scroll.
  // Stepping once per action would leave a gap of slowMo (200 ms) between frames; a slow
  // machine can drop one frame at 60 fps or so, hence 150.
  const s = scrolls[0]!;
  const during = track.frames.map((f) => f.t).filter((t) => t >= s.t && t <= s.end);
  const gaps = during.slice(1).map((t, i) => t - during[i]!);
  assert.ok(during.length >= 10, `only ${during.length} frames during the scroll`);
  assert.ok(Math.max(...gaps) < 150, `a ${Math.max(...gaps)} ms gap between frames mid-scroll`);
  const nav = track.events.find((e) => e.kind === 'navigate');
  assert.ok(nav?.kind === 'navigate' && nav.url.endsWith('/next.html'));
  assert.deepEqual(
    track.events.filter((e) => e.kind === 'mark').map((e) => e.kind === 'mark' && e.label),
    ['start', 'end'],
  );
  assert.ok(kinds.indexOf('type') > kinds.indexOf('click'));
  assert.ok(track.cursor.length > 0);
});

test('typed text is never written to the track', () => {
  assert.ok(!readFileSync(result.track, 'utf8').includes('hello'));
});

function probe(file: string) {
  const json = execFileSync('ffprobe', [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,r_frame_rate:format=duration',
    '-of', 'json',
    file,
  ]);
  const info = JSON.parse(json.toString()) as {
    streams: { width: number; height: number; r_frame_rate: string }[];
    format: { duration: string };
  };
  return { ...info.streams[0]!, ms: Number(info.format.duration) * 1000 };
}

test('the raw MP4 is constant frame rate and as long as the recording', () => {
  assert.ok(result.raw && existsSync(result.raw));
  const raw = probe(result.raw);
  assert.equal(raw.r_frame_rate, '30/1');
  assert.equal(raw.width, 1920);
  assert.ok(Math.abs(raw.ms - track.durationMs) <= 1000 / 30 + 1, `${raw.ms}ms vs ${track.durationMs}ms`);
});

test('the finished video is 1080p, matches its timeline, and the track records the camera', () => {
  assert.ok(result.video && existsSync(result.video));
  const video = probe(result.video);
  assert.equal(video.width, 1920);
  assert.equal(video.height, 1080);
  const r = track.render;
  assert.ok(r, 'track.json has a render section');
  assert.ok(Math.abs(video.ms - r.durationMs) <= 1000 / 30 + 1, `${video.ms}ms vs ${r.durationMs}ms`);
  assert.ok(r.durationMs <= track.durationMs + 1000 / 30, 'never longer than the recording, give or take a frame');
  assert.equal(r.timeline.at(-1)?.src1, track.durationMs);
  assert.ok(r.camera.some((k) => k.reason === 'focus'), 'the camera zoomed in at least once');
  assert.ok(r.window.width > 0 && r.window.x + r.window.width <= 1920);
});

test('an image background fills the frame around the window', () => {
  // The fixture's backdrop.png is solid #d02020; the corner of the frame is all background.
  const px = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.5', '-i', result.video!, '-frames:v', '1', '-vf', 'crop=8:8:4:4,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const [r, g, b] = px;
  assert.ok(r! > 170 && g! < 70 && b! < 70, `corner is rgb(${r}, ${g}, ${b})`);
  const scene = JSON.parse(readFileSync(path.join(path.dirname(result.video!), 'scene.json'), 'utf8')) as Scene;
  assert.deepEqual(scene.background, { image: './backdrop.png' });
});

test('scene.json has one row for every frame of the finished video', () => {
  const scene = JSON.parse(readFileSync(path.join(result.outDir, 'scene.json'), 'utf8')) as Scene;
  const frames = Number(
    execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', result.video!])
      .toString()
      .trim(),
  );
  assert.equal(scene.rows.length, frames);
  assert.equal(scene.durationMs, track.render!.durationMs);
  assert.ok(scene.rows.every((r) => r[0] < scene.sources.length));
});

test('app errors are logged without query strings and pinned to the step that caused them', () => {
  const http = track.problems.find((p) => p.kind === 'http');
  assert.equal(http?.status, 404);
  assert.equal(http.url, '/missing.json', 'the served origin and its random port are left out');
  assert.ok(!JSON.stringify(track).includes('secret-123'), 'the query string stays out of the track');
  assert.ok(track.problems.some((p) => p.kind === 'exception' && p.message.includes('chart data was undefined')));

  const steps = result.steps!;
  const open = steps.steps.find((s) => s.label === 'Open /next.html');
  assert.ok(open, steps.steps.map((s) => s.label).join(', '));
  const errors = steps.issues.filter((i) => i.kind === 'error');
  // The 404 once (not again as Chrome's console echo of it), and the exception.
  assert.equal(errors.length, 2, errors.map((e) => e.message).join('\n'));
  for (const e of errors) assert.equal(e.step, open.n, e.message);
});

test('each step has a still, a close-up and a place on the contact sheet', () => {
  const steps = result.steps!;
  assert.deepEqual(
    steps.steps.map((s) => s.label),
    [
      'Type 5 characters into "Write a note"',
      'Press ↵ Enter',
      'Check "I agree"',
      'Click "Go"',
      'Scroll down 600 px',
      'Click "Next page"',
      'Open /next.html',
    ],
  );
  for (const s of steps.steps) {
    assert.ok(existsSync(path.join(result.outDir, s.still)), s.still);
    assert.ok(existsSync(path.join(result.outDir, s.crop)), s.crop);
    assert.ok(s.at >= s.t && s.outT <= result.videoDurationMs!);
  }
  assert.ok(existsSync(path.join(result.outDir, steps.sheet)));
  // Nothing in this take is off-screen or blank; the only issues are the page's own errors.
  assert.deepEqual([...new Set(steps.issues.map((i) => i.kind))], ['error']);
});

test('a failing step rejects with a screenshot of the moment it broke', async () => {
  const outDir = path.join(out, 'broken');
  await assert.rejects(record({ script: path.join(here, 'fixtures/broken.take.ts'), outDir }), (err: unknown) => {
    assert.ok(err instanceof TakeError);
    assert.ok(err.screenshot && existsSync(err.screenshot));
    return true;
  });
});
