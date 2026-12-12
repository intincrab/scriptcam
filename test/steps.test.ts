import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareSteps, summarize, type CiTake } from '../src/ci.ts';
import { boxIssues, cropRegion, pickSteps, printDiff, problemIssues, type StepRecord } from '../src/steps.ts';
import type { Box, TargetInfo, TrackEvent } from '../src/types.ts';

const VP = { width: 1280, height: 800 };
const el = (selector: string, label: string, box: Box = { x: 100, y: 100, width: 200, height: 40 }): TargetInfo => ({
  tag: 'input',
  selector,
  label,
  box,
});

test('a click that focuses a field or ticks a box folds into the step it leads to', () => {
  const name = el('#name', 'Name');
  const agree = el('#agree', 'I agree');
  const events: TrackEvent[] = [
    { kind: 'mark', t: 0, label: 'Sign up' },
    { kind: 'click', t: 100, x: 150, y: 120, button: 0, target: name },
    { kind: 'type', t: 300, end: 900, chars: 4, target: name },
    { kind: 'click', t: 1200, x: 150, y: 120, button: 0, target: agree },
    { kind: 'change', t: 1210, state: 'checked', target: agree },
    { kind: 'change', t: 2000, state: 'selected', option: 'Dark', target: el('#theme', 'Theme') },
    { kind: 'click', t: 3000, x: 10, y: 10, button: 0, target: { ...el('#save', 'Save'), tag: 'button' } },
  ];
  const steps = pickSteps(events, 5000);
  assert.deepEqual(
    steps.map((s) => s.label),
    ['Type 4 characters into "Name"', 'Check "I agree"', 'Choose "Dark" in "Theme"', 'Click "Save"'],
  );
  assert.deepEqual(
    steps.map((s) => s.n),
    [1, 2, 3, 4],
  );
  // The merged step starts at the click and keeps its mark.
  assert.equal(steps[0]!.t, 100);
  assert.equal(steps[0]!.mark, 'Sign up');
  // Each step is judged after it ends and before the next begins.
  for (const [i, s] of steps.entries()) {
    assert.ok(s.at >= s.t);
    const next = steps[i + 1];
    if (next) assert.ok(s.at <= next.t, `step ${s.n} judged at ${s.at}, next starts ${next.t}`);
  }
});

test('actions outside the window or on invisible elements are flagged', () => {
  const steps = pickSteps(
    [
      { kind: 'click', t: 0, x: 0, y: 0, button: 0, target: el('#a', 'Below', { x: 100, y: 900, width: 80, height: 30 }) },
      { kind: 'click', t: 500, x: 0, y: 0, button: 0, target: el('#b', 'Edge', { x: 1250, y: 100, width: 80, height: 30 }) },
      { kind: 'click', t: 1000, x: 0, y: 0, button: 0, target: el('#c', 'Ghost', { x: 10, y: 10, width: 0, height: 0 }) },
      { kind: 'click', t: 1500, x: 0, y: 0, button: 0, target: el('#d', 'Fine') },
    ],
    3000,
  );
  assert.deepEqual(
    boxIssues(steps, VP).map((i) => [i.step, i.kind]),
    [
      [1, 'offscreen'],
      [2, 'clipped'],
      [3, 'hidden'],
    ],
  );
});

test('app errors are pinned to the step that was running', () => {
  const steps = pickSteps(
    [
      { kind: 'click', t: 1000, x: 0, y: 0, button: 0, target: el('#a', 'Load') },
      { kind: 'click', t: 3000, x: 0, y: 0, button: 0, target: el('#b', 'Save') },
    ],
    5000,
  );
  const issues = problemIssues(steps, [
    { t: 200, kind: 'console', message: 'early' },
    { t: 1800, kind: 'http', message: '500 Internal Server Error', url: 'http://x/api', status: 500 },
  ]);
  assert.equal(issues[0]!.step, undefined);
  assert.match(issues[0]!.message, /^Before the first step/);
  assert.equal(issues[1]!.step, 1);
  assert.match(issues[1]!.message, /During step 1 \(Click "Load"\): Request returned 500 .*\(http:\/\/x\/api\)/);
});

test('crops frame the element with room around it and stay inside the page', () => {
  assert.deepEqual(cropRegion({ x: 1260, y: 790, width: 20, height: 10 }, VP), { x: 960, y: 640, width: 320, height: 160 });
  const big = cropRegion({ x: 100, y: 100, width: 600, height: 300 }, VP);
  assert.deepEqual(big, { x: 52, y: 52, width: 696, height: 396 });
  assert.deepEqual(cropRegion(undefined, VP), { x: 0, y: 0, ...VP });
});

const print = (fill: number, changes: number[] = []) => {
  const b = Buffer.alloc(128 * 80, fill);
  for (const i of changes) b[i] = fill + 100;
  return b.toString('base64');
};
const rec = (n: number, label: string, p: string): StepRecord => ({
  n,
  label,
  kind: 'click',
  t: n * 1000,
  at: n * 1000 + 300,
  outT: n * 1000,
  still: '',
  crop: '',
  print: p,
});

test('prints differ by the cells that clearly changed', () => {
  assert.equal(printDiff(print(200), print(200)), 0);
  assert.equal(printDiff(print(200), print(210)), 0, 'a small shift in brightness is not a change');
  assert.equal(printDiff(print(200), print(200, [1, 2, 3])), 3);
  assert.equal(printDiff(print(200), Buffer.alloc(10).toString('base64')), 128 * 80);
});

test('takes are compared step by step, and an inserted step does not shift the rest', () => {
  const before = [rec(1, 'Click "A"', print(200)), rec(2, 'Click "B"', print(200)), rec(3, 'Click "C"', print(200))];
  const same = compareSteps(before, before);
  assert.equal(same.changed, false);

  const after = [
    rec(1, 'Click "A"', print(200)),
    rec(2, 'Click "New"', print(200)),
    rec(3, 'Click "B"', print(200, [5, 6, 7, 8, 9])),
    rec(4, 'Click "C"', print(200, [5])),
  ];
  const c = compareSteps(before, after);
  assert.equal(c.changed, true);
  assert.deepEqual(
    c.steps.map((s) => `${s.label}:${s.status}`),
    ['Click "A":same', 'Click "New":added', 'Click "B":changed', 'Click "C":same'],
  );

  const dropped = compareSteps(before, [before[0]!, before[2]!]);
  assert.deepEqual(
    dropped.steps.map((s) => s.status),
    ['same', 'removed', 'same'],
  );
});

test('the summary says what changed and what broke', () => {
  const base = { outDir: '/o/x', steps: 3, issues: [], changed: false, ok: true };
  const takes: CiTake[] = [
    { ...base, script: 'a.take.ts', name: 'a', durationMs: 12000, comparison: { changed: false, steps: [] } },
    {
      ...base,
      script: 'b.take.ts',
      name: 'b',
      durationMs: 8000,
      changed: true,
      issues: [{ kind: 'error', step: 2, message: 'During step 2 (Click "Save"): Uncaught error boom' }],
      comparison: { changed: true, steps: [{ n: 2, label: 'Click "Save"', status: 'changed', diff: 40 }] },
    },
    { ...base, script: 'c.take.ts', name: 'c', ok: false, error: 'Timeout 500ms', steps: 0 },
  ];
  const md = summarize(takes, '/o');
  assert.match(md, /\| a \| ✅ no visual change \| 12\.0 s \| 3 \| — \|/);
  assert.match(md, /\| b \| 🔄 1 step\(s\) changed \|/);
  assert.match(md, /\| c \| ❌ failed \|/);
  assert.match(md, /- ⚠️ During step 2/);
  assert.match(md, /- Step 2, Click "Save": looks different/);
  assert.match(md, /The take failed: Timeout 500ms/);
  assert.doesNotMatch(md, /### a/, 'an unchanged take with nothing to report gets no section');
});
