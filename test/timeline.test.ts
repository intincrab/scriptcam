import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Timeline } from '../src/timeline.ts';

const near = (a: number, b: number, msg?: string) => assert.ok(Math.abs(a - b) < 1e-6, `${msg ?? ''} ${a} ≈ ${b}`);

test('identity plays the recording at normal speed', () => {
  const t = Timeline.identity(5000);
  assert.equal(t.duration, 5000);
  near(t.toOutput(1234), 1234);
  near(t.toSource(4321), 4321);
});

test('a short pause plays at normal speed', () => {
  const t = Timeline.compressIdle(4000, [[0, 1500], [2500, 4000]]);
  assert.equal(t.duration, 4000);
});

test('the middle of a long pause plays faster, keeping time around the actions', () => {
  // Busy 0–1 s, idle 1–11 s, busy 11–12 s.
  const t = Timeline.compressIdle(12000, [[0, 1000], [11000, 12000]]);
  // 1 s kept after, 0.9 s kept before; the 8.1 s between plays 6× faster.
  near(t.duration, 1000 + 1000 + 8100 / 6 + 900 + 1000);
  near(t.toOutput(1000), 1000, 'activity before the pause is not moved');
  near(t.toOutput(2000), 2000, 'the second after an action plays at normal speed');
  near(t.toOutput(2000 + 600), 2000 + 100, 'the middle plays at 6×');
  near(t.toOutput(12000), t.duration);
});

test('speed and kept time can be set', () => {
  const t = Timeline.compressIdle(12000, [[0, 1000], [11000, 12000]], { speed: 2, keepAfter: 0, keepBefore: 0 });
  near(t.duration, 1000 + 10000 / 2 + 1000);
});

test('a pause at the very start keeps only the cursor setting off, and one at the end is cut short', () => {
  const t = Timeline.compressIdle(10000, [[5000, 6000]]);
  const first = t.segments[0]!;
  assert.deepEqual([first.src0, first.src1, first.out0, first.out1], [0, 300, 0, 300], '300 ms at the start, at normal speed');
  // The trailing pause keeps 1 s after the action and nothing before the end.
  const last = t.segments.at(-1)!;
  assert.equal(last.src1, 10000);
  assert.ok(t.duration < 10000);
});

test('overlapping and unsorted activity is merged', () => {
  const a = Timeline.compressIdle(12000, [[11000, 12000], [0, 600], [400, 1000]]);
  const b = Timeline.compressIdle(12000, [[0, 1000], [11000, 12000]]);
  assert.deepEqual(a.segments, b.segments);
});

test('activity outside the recording is clamped', () => {
  const t = Timeline.compressIdle(3000, [[-500, 200], [2800, 9000]]);
  assert.equal(t.segments[0]!.src0, 0);
  assert.equal(t.segments.at(-1)!.src1, 3000);
});

test('toSource undoes toOutput everywhere', () => {
  const t = Timeline.compressIdle(30000, [[0, 800], [9000, 9500], [20000, 21000], [29000, 30000]]);
  for (let src = 0; src <= 30000; src += 250) near(t.toSource(t.toOutput(src)), src, `at ${src}`);
});

test('segments are contiguous and never run backwards', () => {
  const t = Timeline.compressIdle(30000, [[0, 800], [9000, 9500], [20000, 21000]]);
  let src = 0;
  let out = 0;
  for (const s of t.segments) {
    assert.equal(s.src0, src);
    near(s.out0, out);
    assert.ok(s.src1 > s.src0 && s.out1 > s.out0);
    src = s.src1;
    out = s.out1;
  }
  assert.equal(src, 30000);
});
