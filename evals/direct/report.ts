// Prints the results of one or more labels as Markdown.
// Usage: node evals/direct/report.ts [--regraded] <label>...
// --regraded uses the scores from regrade.ts where there are any.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { Arm, RunResult } from './run.ts';

const ROOT = path.join(homedir(), '.cache', 'demo-video-runs');

const NAMES: Record<Arm, string> = { raw: 'Claude Code', scriptcam: 'Claude Code + scriptcam', direct: 'scriptcam direct' };
const mean = (n: number[]) => (n.length ? n.reduce((a, b) => a + b, 0) / n.length : NaN);
const median = (n: number[]) => [...n].sort((a, b) => a - b)[Math.floor(n.length / 2)] ?? NaN;
const show = (n: number, digits = 0) => (Number.isNaN(n) ? '–' : n.toFixed(digits));

/** 95% Wilson interval of a pass rate: with few runs it is wide, and it should be seen. */
function interval(passed: number, n: number): string {
  if (!n) return '–';
  const z = 1.96;
  const p = passed / n;
  const mid = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z / (1 + (z * z) / n)) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return `${Math.round(100 * Math.max(0, mid - half))}–${Math.round(100 * Math.min(1, mid + half))}%`;
}

const regraded = process.argv.includes('--regraded');
for (const label of process.argv.slice(2).filter((a) => a !== '--regraded')) {
  const dir = path.join(ROOT, label);
  const runs = readdirSync(dir)
    .map((d) => path.join(dir, d, 'result.json'))
    .filter((f) => existsSync(f))
    .map((f) => {
      const r = JSON.parse(readFileSync(f, 'utf8')) as RunResult;
      const again = path.join(path.dirname(f), 'regrade.json');
      return regraded && existsSync(again) ? { ...r, grade: JSON.parse(readFileSync(again, 'utf8')) as RunResult['grade'] } : r;
    });
  const arms = (['raw', 'scriptcam', 'direct'] as const).filter((a) => runs.some((r) => r.arm === a));
  const tasks = [...new Set(runs.map((r) => r.task))].sort();
  console.log(`## ${label}${regraded ? ', scored again' : ''} (${[...new Set(runs.map((r) => `${r.model}, ${r.effort} effort`))].join('; ')})\n`);
  console.log('| | Passed | 95% range | Cost per run | Cost per pass | Time, median | Turns | Text height |\n|---|---|---|---|---|---|---|---|');
  for (const a of arms) {
    const mine = runs.filter((r) => r.arm === a);
    const passed = mine.filter((r) => r.grade.pass).length;
    const cost = mine.map((r) => r.costUsd ?? NaN).filter((n) => !Number.isNaN(n));
    const px = mine.map((r) => r.grade.textPx ?? NaN).filter((n) => !Number.isNaN(n));
    const total = cost.reduce((x, y) => x + y, 0);
    console.log(
      `| ${NAMES[a]} | ${passed}/${mine.length} | ${interval(passed, mine.length)} | $${show(mean(cost), 2)} | ${passed ? `$${show(total / passed, 2)}` : '–'} | ${show(median(mine.map((r) => r.wallS)) / 60, 1)} min | ${show(median(mine.map((r) => r.turns ?? NaN)))} | ${show(median(px))} px |`,
    );
  }
  console.log(`\n| Task | ${arms.map((a) => NAMES[a]).join(' | ')} |\n|---|${arms.map(() => '---').join('|')}|`);
  for (const t of tasks) console.log(`| ${t} | ${arms.map((a) => runs.filter((r) => r.task === t && r.arm === a).sort((x, y) => x.trial - y.trial).map((r) => (r.grade.pass ? 'pass' : 'fail')).join(', ')).join(' | ')} |`);
  console.log('\nWhy runs failed:\n');
  for (const r of runs.filter((x) => !x.grade.pass)) console.log(`- ${r.task}, ${NAMES[r.arm]} #${r.trial}: ${[...(r.stopped ? [r.stopped] : []), ...r.grade.problems].join('; ')}`);
  console.log('');
}
