import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildEvents, type RawEvent } from '../src/collector.ts';
import { resample } from '../src/encode.ts';
import type { TargetInfo } from '../src/types.ts';

const T0 = 1_700_000_000_000;
const field = (selector: string): TargetInfo => ({
  tag: 'input',
  selector,
  box: { x: 10, y: 20, width: 200, height: 30 },
});

test('keystrokes into one field become one typing burst, and a pause splits it', () => {
  const raw: RawEvent[] = [
    { kind: 'input', at: T0 + 100, chars: 1, target: field('#a') },
    { kind: 'input', at: T0 + 180, chars: 1, target: field('#a') },
    { kind: 'input', at: T0 + 260, chars: 1, target: field('#a') },
    { kind: 'input', at: T0 + 3000, chars: 4, target: field('#a') },
    { kind: 'input', at: T0 + 3050, chars: 1, target: field('#b') },
  ];
  const { events } = buildEvents(raw, T0);
  assert.deepEqual(
    events.map((e) => e.kind === 'type' && [e.t, e.end, e.chars, e.target.selector]),
    [
      [100, 260, 3, '#a'],
      [3000, 3000, 4, '#a'],
      [3050, 3050, 1, '#b'],
    ],
  );
});

test('scroll steps merge into one gesture until the direction changes', () => {
  const raw: RawEvent[] = [
    { kind: 'scroll', at: T0 + 0, x: 0, y: 90 },
    { kind: 'scroll', at: T0 + 450, x: 0, y: 180 },
    { kind: 'scroll', at: T0 + 900, x: 0, y: 270 },
    { kind: 'scroll', at: T0 + 1300, x: 0, y: 200 }, // back up, still within the gap
    { kind: 'scroll', at: T0 + 5000, x: 0, y: 100 }, // same way, but after a long pause
  ];
  const { events } = buildEvents(raw, T0);
  assert.deepEqual(
    events.map((e) => e.kind === 'scroll' && [e.t, e.end, e.from.y, e.to.y]),
    [
      [0, 900, 0, 270],
      [1300, 1300, 270, 200],
      [5000, 5000, 200, 100],
    ],
  );
});

test('navigation resets scroll position and ends a typing burst', () => {
  const raw: RawEvent[] = [
    { kind: 'scroll', at: T0 + 10, x: 0, y: 500 },
    { kind: 'input', at: T0 + 20, chars: 2, target: field('#q') },
    { kind: 'navigate', at: T0 + 30, url: 'http://x/next' },
    { kind: 'input', at: T0 + 40, chars: 1, target: field('#q') },
    { kind: 'scroll', at: T0 + 50, x: 0, y: 100 },
  ];
  const { events } = buildEvents(raw, T0);
  const kinds = events.map((e) => e.kind);
  assert.deepEqual(kinds, ['scroll', 'type', 'navigate', 'type', 'scroll']);
  const last = events.at(-1);
  assert.ok(last?.kind === 'scroll');
  assert.deepEqual(last.from, { x: 0, y: 0 });
});

test('times are relative to the first frame, sorted, and never negative', () => {
  const raw: RawEvent[] = [
    { kind: 'mark', at: T0 + 500, label: 'second' },
    { kind: 'mark', at: T0 - 8, label: 'first' }, // Chrome's frame clock ran a few ms ahead
    { kind: 'cursor', at: T0 + 250.04, x: 5, y: 6 },
  ];
  const { events, cursor } = buildEvents(raw, T0);
  assert.deepEqual(
    events.map((e) => e.kind === 'mark' && [e.t, e.label]),
    [
      [0, 'first'],
      [500, 'second'],
    ],
  );
  assert.deepEqual(cursor, [{ t: 250, x: 5, y: 6 }]);
});

test('resample holds each frame until the next one arrives', () => {
  const frames = [
    { file: 'a', t: 0 },
    { file: 'b', t: 40 },
    { file: 'c', t: 100 },
  ];
  // 10 fps over 250 ms → ticks at 0, 100, 200 ms (rounded to 3 ticks).
  assert.deepEqual(resample(frames, 250, 10), [0, 2, 2]);
  // 50 fps → ticks every 20 ms.
  assert.deepEqual(resample(frames, 120, 50), [0, 0, 1, 1, 1, 2]);
});
