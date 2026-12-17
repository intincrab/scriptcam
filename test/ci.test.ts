import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ciFailed, compareSteps, defaultJobs, summarize, takeName, type CiTake } from '../src/ci.ts';
import type { StepRecord } from '../src/steps.ts';

const CELLS = 128 * 80;
/** A 128×80 print of one grey level, with `bright` cells pushed well past the change threshold. */
const print = (level: number, bright: number[] = []): string => {
  const b = Buffer.alloc(CELLS, level);
  for (const i of bright) b[i] = 255 - level;
  return b.toString('base64');
};
const rec = (n: number, label: string, p = print(100)): StepRecord => ({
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
const statuses = (c: ReturnType<typeof compareSteps>) => c.steps.map((s) => `${s.label}:${s.status}`);

test('a rerun of the same steps reads exactly zero and nothing changed', () => {
  const steps = [rec(1, 'A'), rec(2, 'B'), rec(3, 'C')];
  const c = compareSteps(steps, steps.map((s) => ({ ...s })));
  assert.equal(c.changed, false);
  assert.deepEqual(c.steps.map((s) => s.diff), [0, 0, 0]);
});

test('a step changes at the threshold, not one cell before it', () => {
  const before = [rec(1, 'A')];
  const three = compareSteps(before, [rec(1, 'A', print(100, [1, 2, 3]))]);
  assert.equal(three.steps[0]!.status, 'same');
  assert.equal(three.steps[0]!.diff, 3);
  assert.equal(three.changed, false, 'small noise does not mark the take changed');

  const four = compareSteps(before, [rec(1, 'A', print(100, [1, 2, 3, 4]))]);
  assert.equal(four.steps[0]!.status, 'changed');
  assert.equal(four.changed, true);

  const strictish = compareSteps(before, [rec(1, 'A', print(100, [1]))], 1);
  assert.equal(strictish.steps[0]!.status, 'changed', 'the threshold can be lowered');
});

test('a print of another size counts as every cell changed', () => {
  const c = compareSteps([rec(1, 'A')], [rec(1, 'A', Buffer.alloc(10).toString('base64'))]);
  assert.equal(c.steps[0]!.status, 'changed');
  assert.equal(c.steps[0]!.diff, CELLS);
});

test('steps are matched by label, so added and removed steps keep the rest in place', () => {
  const before = [rec(1, 'Open'), rec(2, 'Type name'), rec(3, 'Save'), rec(4, 'Close')];
  const after = [rec(1, 'Open'), rec(2, 'Pick a colour'), rec(3, 'Save'), rec(4, 'Close'), rec(5, 'Share')];
  assert.deepEqual(statuses(compareSteps(before, after)), [
    'Open:same',
    'Type name:removed',
    'Pick a colour:added',
    'Save:same',
    'Close:same',
    'Share:added',
  ]);
});

test('step numbers come from the new take for matched and added steps', () => {
  const c = compareSteps([rec(1, 'A'), rec(2, 'B')], [rec(1, 'New'), rec(2, 'A'), rec(3, 'B')]);
  assert.deepEqual(c.steps.map((s) => [s.label, s.n]), [['New', 1], ['A', 2], ['B', 3]]);
});

test('repeated labels pair up in order', () => {
  const before = [rec(1, 'Next'), rec(2, 'Next'), rec(3, 'Done')];
  const after = [rec(1, 'Next'), rec(2, 'Next', print(100, [1, 2, 3, 4, 5])), rec(3, 'Next'), rec(4, 'Done')];
  const c = compareSteps(before, after);
  assert.deepEqual(statuses(c), ['Next:same', 'Next:changed', 'Next:added', 'Done:same']);
});

test('an empty baseline makes every step added, and an empty take every step removed', () => {
  const steps = [rec(1, 'A'), rec(2, 'B')];
  assert.deepEqual(statuses(compareSteps([], steps)), ['A:added', 'B:added']);
  assert.deepEqual(statuses(compareSteps(steps, [])), ['A:removed', 'B:removed']);
  const none = compareSteps([], []);
  assert.equal(none.changed, false);
  assert.deepEqual(none.steps, []);
});

test('reordered steps show as removed and added rather than as changed', () => {
  const c = compareSteps([rec(1, 'A'), rec(2, 'B')], [rec(1, 'B'), rec(2, 'A')]);
  assert.equal(c.changed, true);
  assert.equal(c.steps.filter((s) => s.status === 'same').length, 1, 'the longest common run still matches');
  assert.equal(c.steps.length, 3);
});

const take = (over: Partial<CiTake>): CiTake => ({
  script: 'x.take.ts',
  name: 'x',
  outDir: '/o/x',
  ok: true,
  steps: 2,
  issues: [],
  changed: false,
  ...over,
});

test('a run fails on a broken take, and on issues only with strict', () => {
  const issue = { kind: 'error' as const, message: 'boom' };
  assert.equal(ciFailed([take({})], false), false);
  assert.equal(ciFailed([take({})], true), false);
  assert.equal(ciFailed([take({ ok: false })], false), true);
  assert.equal(ciFailed([take({ issues: [issue] })], false), false);
  assert.equal(ciFailed([take({ issues: [issue] })], true), true);
  assert.equal(ciFailed([], true), false);
});

test('the summary marks a take with no baseline as new and points at its sheet', () => {
  const md = summarize([take({ name: 'fresh', durationMs: 4200, sheet: '/o/fresh/steps/sheet.jpg', changed: true })], '/o');
  assert.match(md, /\| fresh \| 🆕 new \| 4\.2 s \| 2 \| — \|/);
  assert.match(md, /### fresh[\s\S]*Every step at a glance: `fresh\/steps\/sheet\.jpg`/);
});

test('the summary lists added and removed steps by name, and a failing screenshot', () => {
  const md = summarize(
    [
      take({
        name: 'moved',
        comparison: {
          changed: true,
          steps: [
            { n: 1, label: 'Open', status: 'same', diff: 0 },
            { n: 2, label: 'Share', status: 'added' },
            { n: 3, label: 'Close', status: 'removed' },
          ],
        },
      }),
      take({ name: 'broke', ok: false, error: 'Timeout', screenshot: '/o/broke/failure.png', steps: 0 }),
    ],
    '/o',
  );
  assert.match(md, /\| moved \| 🔄 2 step\(s\) changed \|/);
  assert.match(md, /- Step 2, Share: added/);
  assert.match(md, /- Step 3, Close: removed/);
  assert.doesNotMatch(md, /Step 1, Open/);
  assert.match(md, /\| broke \| ❌ failed \| — \|/);
  assert.match(md, /Screenshot of the failing step: `broke\/failure\.png`/);
});

test('take names drop the folder and the .take.ts ending', () => {
  assert.equal(takeName('scriptcam/sign-up.take.ts'), 'sign-up');
  assert.equal(takeName('a/b/c.take.mjs'), 'c');
  assert.equal(takeName('plain.ts'), 'plain');
  assert.equal(takeName('demo.take.js'), 'demo');
});

test('takes recorded at once follow cores and free memory, from 1 to 4', () => {
  const GB = 1024 ** 3;
  assert.equal(defaultJobs(10, 16 * GB), 3);
  assert.equal(defaultJobs(32, 64 * GB), 4, 'never more than 4');
  assert.equal(defaultJobs(2, 16 * GB), 1, 'at least one');
  assert.equal(defaultJobs(16, 2 * GB), 1, 'memory limits it');
  assert.equal(defaultJobs(16, 0), 1, 'even with no free memory');
});
