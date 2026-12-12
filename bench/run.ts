// scriptcam benchmark. Usage:
//   npm run bench                       every scenario, compared with bench/results/baseline.json
//   npm run bench -- --only render,startup --runs 3
//   npm run bench -- --save-baseline    keep this run as the baseline to compare with later
//   npm run bench -- --fresh            re-record the cached demo take first
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { record } from '../src/record.ts';

const SCENARIOS = ['render', 'render-long', 'reel', 'startup', 'ci-load'] as const;
const DESCRIBE: Record<string, string> = {
  render: 'render the 28 s demo take at 1080p60, with steps',
  'render-long': 'render a 3-minute take (the demo looped)',
  reel: 'join the demo take into a reel: title card, fades, trims, a side-by-side clip',
  startup: 'record a 3 s take: time spent outside the take',
  'ci-load': 'ci with 6 short takes, recorded and rendered',
};

type Result = { name: string; wallS: number; rssMb: number; [k: string]: number | string };

const { values } = parseArgs({
  options: {
    only: { type: 'string' },
    runs: { type: 'string' },
    'save-baseline': { type: 'boolean' },
    fresh: { type: 'boolean' },
  },
});
const root = path.resolve(import.meta.dirname, '..');
const cache = path.join(root, 'bench/.cache');
const results = path.join(root, 'bench/results');
const runs = Math.max(1, Number(values.runs ?? 1));
const only = values.only ? values.only.split(',') : [...SCENARIOS];

if (values.fresh) await rm(path.join(cache, 'tasks'), { recursive: true, force: true });
if (!existsSync(path.join(cache, 'tasks/track.json'))) {
  console.log('Recording the demo take once for the render scenarios (about 30 s)…');
  await record({ script: path.join(root, 'examples/tasks.take.ts'), outDir: path.join(cache, 'tasks'), noVideo: true });
}

const best: Result[] = [];
for (const name of only) {
  let pick: Result | undefined;
  for (let i = 0; i < runs; i++) {
    const p = spawnSync(process.execPath, [path.join(root, 'bench/scenario.ts'), name, cache], { encoding: 'utf8', cwd: root });
    const line = p.stdout.trim().split('\n').findLast((l) => l.startsWith('{'));
    if (p.status !== 0 || !line) throw new Error(`${name} failed:\n${p.stderr || p.stdout}`);
    const r = JSON.parse(line) as Result;
    // The fastest run: noise on a busy machine only ever makes a run slower.
    if (!pick || r.wallS < pick.wallS) pick = r;
    process.stdout.write('.');
  }
  best.push(pick!);
}
process.stdout.write('\n');

const baseline = existsSync(path.join(results, 'baseline.json'))
  ? (JSON.parse(await readFile(path.join(results, 'baseline.json'), 'utf8')) as { results: Result[]; commit: string })
  : undefined;
const delta = (r: Result) => {
  const b = baseline?.results.find((x) => x.name === r.name);
  if (!b) return '';
  const speedup = b.wallS / r.wallS;
  return speedup >= 1.005 ? `${speedup.toFixed(2)}× faster` : speedup <= 0.995 ? `${(1 / speedup).toFixed(2)}× slower` : 'same';
};
const extra = (r: Result) =>
  Object.entries(r)
    .filter(([k]) => !['name', 'wallS', 'rssMb', 'cpus'].includes(k))
    .map(([k, v]) => `${k} ${v}`)
    .join(', ');

const rows = best.map((r) => [r.name, `${r.wallS.toFixed(2)} s`, delta(r), `${r.rssMb} MB`, extra(r)]);
const head = ['scenario', 'time', baseline ? `vs baseline (${baseline.commit})` : 'vs baseline', 'peak memory', 'detail'];
const widths = head.map((h, i) => Math.max(h.length, ...rows.map((row) => row[i]!.length)));
const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i]!)).join('  ');
console.log(line(head));
console.log(widths.map((w) => '-'.repeat(w)).join('  '));
for (const r of rows) console.log(line(r));
console.log('');
for (const name of only) console.log(`  ${name}: ${DESCRIBE[name]}`);

const commit = (() => {
  try {
    const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain', 'src'], { cwd: root, encoding: 'utf8' }).trim() ? '+changes' : '';
    return sha + dirty;
  } catch {
    return 'unknown';
  }
})();
const report = {
  commit,
  date: new Date().toISOString(),
  machine: { cpu: cpus()[0]?.model, cores: cpus().length, node: process.version, platform: process.platform },
  runs,
  results: best,
};
await mkdir(results, { recursive: true });
await writeFile(path.join(results, 'latest.json'), JSON.stringify(report, null, 2) + '\n');
if (values['save-baseline']) {
  await copyFile(path.join(results, 'latest.json'), path.join(results, 'baseline.json'));
  console.log(`\nSaved as the baseline (${commit}).`);
}
