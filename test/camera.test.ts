import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clampView, followCamera, keyAt, planCamera, viewRect } from '../src/camera.ts';
import { CursorPath, cursorAt } from '../src/cursor.ts';
import { chipText } from '../src/compose.ts';
import { Timeline } from '../src/timeline.ts';
import type { Box, TargetInfo, TrackEvent } from '../src/types.ts';

const VP = { width: 1280, height: 800 };
const el = (box: Box): TargetInfo => ({ tag: 'button', selector: '#x', box });
const click = (t: number, box: Box): TrackEvent => ({
  kind: 'click',
  t,
  x: box.x + box.width / 2,
  y: box.y + box.height / 2,
  button: 0,
  target: el(box),
});
const inside = (outer: Box, inner: Box) =>
  inner.x >= outer.x - 0.01 &&
  inner.y >= outer.y - 0.01 &&
  inner.x + inner.width <= outer.x + outer.width + 0.01 &&
  inner.y + inner.height <= outer.y + outer.height + 0.01;

test('the camera zooms in before a click, keeps the element in frame, then pulls back', () => {
  const button = { x: 600, y: 380, width: 80, height: 40 };
  const keys = planCamera([click(3000, button)], VP);
  assert.deepEqual(
    keys.map((k) => k.reason),
    ['overview', 'focus', 'overview'],
  );
  const focus = keys[1]!;
  assert.ok(focus.t < 3000 && focus.t >= 2000, `zoom starts at ${focus.t}`);
  assert.equal(focus.view.zoom, 1.8);
  assert.ok(inside(viewRect(focus.view, VP), button));
  assert.ok(keys[2]!.t > 3000);
});

test('near the edge the camera stops at the page edge instead of showing past it', () => {
  const corner = { x: 10, y: 10, width: 60, height: 30 };
  const keys = planCamera([click(2000, corner)], VP);
  const r = viewRect(keys[1]!.view, VP);
  assert.equal(r.x, 0);
  assert.equal(r.y, 0);
  assert.ok(inside(r, corner));
});

test('actions close in time and space share one shot; far-apart ones pan between shots', () => {
  const a = { x: 300, y: 200, width: 200, height: 40 };
  const b = { x: 300, y: 260, width: 200, height: 40 };
  const far = { x: 1000, y: 650, width: 100, height: 40 };
  const keys = planCamera([click(2000, a), click(2600, b), click(4500, far)], VP);
  const focus = keys.filter((k) => k.reason === 'focus');
  assert.equal(focus.length, 2, 'a and b merge, far gets its own shot');
  assert.ok(inside(viewRect(focus[0]!.view, VP), { x: 300, y: 200, width: 200, height: 100 }));
  // The second shot follows quickly, so the camera pans without pulling back in between.
  const between = keys.filter((k) => k.t > focus[0]!.t && k.t < focus[1]!.t);
  assert.equal(between.length, 0);
});

test('scrolling and page changes pull the camera back', () => {
  const box = { x: 500, y: 300, width: 100, height: 40 };
  const events: TrackEvent[] = [
    click(2000, box),
    { kind: 'scroll', t: 2500, end: 3000, from: { x: 0, y: 0 }, to: { x: 0, y: 400 } },
  ];
  const keys = planCamera(events, VP);
  assert.equal(keyAt(keys, 2600).reason, 'overview');
});

test('a zoom that would be cut short by a page change is skipped', () => {
  const link = { x: 200, y: 10, width: 70, height: 30 };
  const events: TrackEvent[] = [click(5000, link), { kind: 'navigate', t: 5020, url: 'http://x/next' }];
  assert.deepEqual(
    planCamera(events, VP).map((k) => k.reason),
    ['overview'],
  );
});

test('panning into a shot that a page change would cut short pulls back instead', () => {
  const select = { x: 900, y: 240, width: 100, height: 40 };
  const link = { x: 200, y: 10, width: 70, height: 30 };
  const events: TrackEvent[] = [
    click(3000, select),
    click(4200, link),
    { kind: 'navigate', t: 4220, url: 'http://x/next' },
  ];
  const keys = planCamera(events, VP);
  assert.deepEqual(
    keys.map((k) => k.reason),
    ['overview', 'focus', 'overview'],
  );
  assert.ok(keys[2]!.t <= 4220, 'wide before the new page appears');
});

test('the camera eases without overshooting and settles on the target', () => {
  const keys = [
    { t: 0, view: { x: 640, y: 400, zoom: 1 }, reason: 'overview' as const },
    { t: 100, view: clampView({ x: 900, y: 300, zoom: 1.8 }, VP), reason: 'focus' as const },
  ];
  const times = Array.from({ length: 120 }, (_, k) => (k * 1000) / 60);
  const views = followCamera(keys, VP, times);
  const zooms = views.map((v) => v.zoom);
  for (let i = 1; i < zooms.length; i++) assert.ok(zooms[i]! >= zooms[i - 1]! - 1e-9, 'zoom only grows');
  assert.ok(Math.max(...zooms) <= 1.8 + 1e-6, 'no overshoot');
  assert.ok(Math.abs(zooms.at(-1)! - 1.8) < 0.01, `settled at ${zooms.at(-1)}`);
  // Moves start smoothly rather than jumping.
  assert.ok(zooms[8]! - zooms[7]! < 0.05);
});

test('the cursor arrives at each click exactly when it happens, on an eased path', () => {
  const path = new CursorPath(
    [
      { t: 1000, x: 200, y: 200 },
      { t: 3000, x: 900, y: 500 },
    ],
    VP,
  );
  assert.deepEqual(path.at(1000), { x: 200, y: 200 });
  assert.deepEqual(path.at(3000), { x: 900, y: 500 });
  // It waits at the first point, then sets off within the travel window.
  assert.deepEqual(path.at(2000), { x: 200, y: 200 });
  const mid = path.at(2700);
  assert.ok(mid.x > 200 && mid.x < 900);
  // Eased: covers less ground in the first tenth of the move than in the middle tenth.
  const leave = 3000 - 750;
  const step = (a: number, b: number) => path.at(b).x - path.at(a).x;
  assert.ok(step(leave, leave + 75) < step(leave + 337, leave + 412));
});

test('a click leaves a fading ripple and a brief press', () => {
  const events = [click(1000, { x: 100, y: 100, width: 20, height: 20 })];
  const path = new CursorPath([{ t: 1000, x: 110, y: 110 }], VP);
  assert.equal(cursorAt(path, events, 990).ripples.length, 0);
  const during = cursorAt(path, events, 1080);
  assert.equal(during.ripples.length, 1);
  assert.ok(during.cursor.press < 1);
  assert.equal(cursorAt(path, events, 1600).ripples.length, 0);
});

test('long pauses play faster, but the moments around actions keep their speed', () => {
  const tl = Timeline.compressIdle(20000, [
    [1000, 1500],
    [12000, 12500],
  ]);
  assert.ok(tl.duration < 20000 - 5000, `only shortened to ${tl.duration}`);
  // Around each action, one second of recording is one second of video.
  for (const t of [1200, 2400, 11300, 12300]) {
    assert.ok(Math.abs(tl.toOutput(t + 100) - tl.toOutput(t) - 100) < 1e-6, `slowed at ${t}`);
  }
  // Round trip and ordering.
  for (const t of [0, 3000, 7000, 11500, 19999]) assert.ok(Math.abs(tl.toSource(tl.toOutput(t)) - t) < 1e-6);
  assert.ok(tl.toOutput(5000) < tl.toOutput(6000));
});

test('shortcut chips use the usual symbols', () => {
  assert.equal(chipText('Meta+K'), '⌘ K');
  assert.equal(chipText('Control+Shift+p'), '⌃ ⇧ P');
  assert.equal(chipText('Enter'), '↵ Enter');
  assert.equal(chipText('Meta++'), '⌘ +');
});
