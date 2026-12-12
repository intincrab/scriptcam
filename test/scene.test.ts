import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveLook } from '../src/look.ts';
import { buildScene } from '../src/scene.ts';
import { sceneFrame } from '../src/scene-frame.ts';
import type { Box, Track, TrackEvent } from '../src/types.ts';

const box: Box = { x: 600, y: 380, width: 80, height: 40 };
const events: TrackEvent[] = [
  { kind: 'click', t: 2000, x: 640, y: 400, button: 0, target: { tag: 'button', selector: '#go', label: 'Go', box } },
  { kind: 'key', t: 2600, key: 'Enter', target: { tag: 'button', selector: '#go', label: 'Go', box } },
  { kind: 'key', t: 2900, key: 'Meta+K' },
];
const track: Track = {
  version: 1,
  tool: { name: 'scriptcam', version: 'test' },
  script: 'x.take.ts',
  startedAt: new Date(0).toISOString(),
  durationMs: 6000,
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 2,
  frameSize: { width: 2560, height: 1600 },
  frames: [0, 1000, 2100, 4000].map((t, i) => ({ file: `frames/${i}.jpg`, t })),
  events,
  cursor: [{ t: 2000, x: 640, y: 400 }],
  problems: [],
};

test('a scene has one row per output frame, showing the latest captured frame', () => {
  const { scene } = buildScene(track, resolveLook({ speedUpIdle: false }), 30);
  assert.equal(scene.frames, 180);
  assert.equal(scene.rows.length, 180);
  assert.equal(scene.durationMs, 6000);
  // Frame 63 is at 2100 ms: the third capture is up.
  assert.equal(scene.rows[62]![0], 1);
  assert.equal(scene.rows[63]![0], 2);
  for (const [, x, y, w, h] of scene.rows) {
    assert.ok(x >= 0 && y >= 0 && x + w <= 1280.05 && y + h <= 800.05, `crop ${x},${y},${w},${h} leaves the page`);
    assert.ok(Math.abs(w / h - 1280 / 800) < 0.01, 'crops keep the page aspect ratio');
  }
});

test('reading a frame back gives the zoom, the cursor, the ripple and the chip', () => {
  const { scene } = buildScene(track, resolveLook({ speedUpIdle: false }), 30);
  const atClick = sceneFrame(scene, 61); // 2033 ms, just after the click
  assert.ok(atClick.crop.width < 1280, 'zoomed in on the button');
  assert.deepEqual([atClick.cursor?.x, atClick.cursor?.y], [640, 400]);
  assert.ok(atClick.cursor!.scale > 1.25 * 0.8 && atClick.cursor!.scale <= 1.5 * 1.25);
  assert.equal(atClick.ripples.length, 1);
  assert.ok(atClick.ripples[0]!.progress > 0 && atClick.ripples[0]!.progress < 0.2);

  // The Enter chip is replaced by the ⌘ K chip when it arrives.
  assert.equal(sceneFrame(scene, 84).chip?.text, '↵ Enter');
  assert.equal(sceneFrame(scene, 90).chip?.text, '⌘ K');
  assert.equal(sceneFrame(scene, 100).chip?.alpha, 1);
  assert.ok(sceneFrame(scene, 79).chip!.alpha < 1, 'fading in');
  assert.equal(sceneFrame(scene, 150).chip, undefined);
  assert.deepEqual(
    scene.steps.map((s) => [s.label, s.t]),
    [
      ['Click "Go"', 2000],
      ['Press ↵ Enter', 2600],
      ['Press ⌘ K', 2900],
    ],
  );
  // Out-of-range frames clamp.
  assert.deepEqual(sceneFrame(scene, 10_000).crop, sceneFrame(scene, 179).crop);
});

test('without a cursor or chips in the look, the scene has none', () => {
  const { scene } = buildScene(track, resolveLook({ cursor: false, keys: false, camera: false }), 30);
  assert.ok(scene.rows.every((r) => r[5] === null && r[6] === null && r[7] === null));
  assert.deepEqual(scene.ripples, []);
  assert.deepEqual(scene.chips, []);
  assert.ok(scene.rows.every((r) => r[3] === 1280), 'no camera: the whole page throughout');
});
