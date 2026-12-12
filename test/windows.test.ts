import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { record, type RecordResult } from '../src/record.ts';
import type { Scene } from '../src/scene-frame.ts';
import type { TabEvent, Track } from '../src/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), 'scriptcam-windows-'));
let result: RecordResult;
let track: Track;
let scene: Scene;

before(async () => {
  result = await record({ script: path.join(here, 'fixtures/windows.take.ts'), outDir: out, fps: 30 });
  track = JSON.parse(readFileSync(result.track, 'utf8')) as Track;
  scene = JSON.parse(readFileSync(path.join(out, 'scene.json'), 'utf8')) as Scene;
});
after(() => rmSync(out, { recursive: true, force: true }));

test('the video cuts to a second window and back, each with its label', () => {
  assert.equal(track.label, 'Admin');
  const tabs = track.events.filter((e): e is TabEvent => e.kind === 'tab');
  assert.deepEqual(
    tabs.map((e) => [e.opened, e.window]),
    [
      [true, 'Customer'],
      [false, 'Admin'],
    ],
  );
  // Clicks in both windows are logged, in order.
  const clicks = track.events.flatMap((e) => (e.kind === 'click' ? [e.target.label] : []));
  assert.deepEqual(clicks.slice(-2), ['Approve', 'Approve']);
});

test('the scene labels each stretch with the window on camera', () => {
  assert.deepEqual(
    scene.labels?.map((l) => l.text),
    ['Admin', 'Customer', 'Admin'],
  );
  const [a, b, c] = scene.labels!;
  assert.equal(a!.end, b!.t);
  assert.equal(b!.end, c!.t);
  assert.equal(c!.end, scene.durationMs);
});

test('the steps name the windows', () => {
  const labels = result.steps!.steps.map((s) => s.label);
  assert.ok(labels.includes('Open /windows.html in the Customer window'), labels.join(' | '));
  assert.ok(labels.includes('Switch to the Admin window'), labels.join(' | '));
});
