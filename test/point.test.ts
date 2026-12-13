import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { record, type RecordResult } from '../src/record.ts';
import { sceneFrame, type Scene } from '../src/scene-frame.ts';
import type { StepsReport } from '../src/steps.ts';
import type { CalloutEvent, Track } from '../src/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), 'scriptcam-point-'));
let result: RecordResult;
let track: Track;
let scene: Scene;

before(async () => {
  result = await record({ script: path.join(here, 'fixtures/point.take.ts'), outDir: out, fps: 30 });
  track = JSON.parse(readFileSync(result.track, 'utf8')) as Track;
  scene = JSON.parse(readFileSync(path.join(out, 'scene.json'), 'utf8')) as Scene;
});
after(() => rmSync(out, { recursive: true, force: true }));

test('callouts are logged with the element, its box and how long they show', () => {
  const points = track.events.filter((e): e is CalloutEvent => e.kind === 'callout');
  assert.deepEqual(
    points.map((p) => [p.style, p.target.label, p.text]),
    [
      ['callout', 'Invite', 'Add someone to the team'],
      ['spotlight', 'Name Email Role Ada Lovelace [hidden] Admin Grace Hopper [h…', 'Everyone with access'],
      ['callout', '[hidden]', 'Their sign-in address'],
    ],
  );
  // The take waited while each showed, so they follow one another.
  assert.ok(points[0]!.end - points[0]!.t >= 1490 && points[0]!.end - points[0]!.t <= 1510);
  assert.ok(points[1]!.t >= points[0]!.end - 20);
  const invite = points[0]!.target.box;
  assert.ok(invite.x > 700 && invite.width > 40 && invite.height > 20, JSON.stringify(invite));
});

test('the scene carries them in output time, and frames fade them in and out', () => {
  assert.equal(scene.callouts?.length, 3);
  const c = scene.callouts![0]!;
  const k = (ms: number) => Math.round((ms / 1000) * scene.fps);
  assert.equal(sceneFrame(scene, k(c.t) - 1).callouts.length, 0);
  const mid = sceneFrame(scene, k((c.t + c.end) / 2)).callouts;
  assert.equal(mid.length, 1);
  assert.equal(mid[0]!.alpha, 1);
  assert.ok(sceneFrame(scene, k(c.t) + 2).callouts[0]!.alpha < 1);
});

test('each is a step, judged once it has faded in, and the camera frames it', () => {
  const report = JSON.parse(readFileSync(path.join(out, 'steps.json'), 'utf8')) as StepsReport;
  const labels = report.steps.map((s) => s.label);
  assert.equal(labels[0], 'Point at "Invite": Add someone to the team');
  assert.ok(labels[1]!.startsWith('Spotlight "'), labels[1]);
  assert.equal(labels[2], 'Point at "[hidden]": Their sign-in address');
  for (const file of ['steps.json', 'track.json', 'scene.json']) assert.ok(!readFileSync(path.join(out, file), 'utf8').includes('@example.com'), file);
  assert.ok(track.render!.camera.some((c) => c.reason === 'focus' && c.zoom > 1), JSON.stringify(track.render!.camera));
});
