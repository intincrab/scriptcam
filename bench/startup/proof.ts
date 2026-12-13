// The locked proof for the startup wish: time a recording spends outside the take.
//
//   node bench/startup/proof.ts            measure and check
//   node bench/startup/proof.ts --capture  write bench/startup/baseline.json (once, before the lock)
//
// 1. Metric: `node bench/scenario.ts startup <dir>`, 1 warmup + 7 timed runs, median overheadS.
//    The take's own length must stay within ±0.05 s of the baseline, so time can't move into it.
// 2. Equivalence. The reference is recorded fresh on every run from the code of the lock commit
//    (the commit that added this file, or HEAD before it is committed), extracted to a temporary folder: a select box, say, draws
//    a few pixels wider or narrower with the machine's state, so references stored as files
//    go stale. The last timed run must match it: track.json without timing fields (same events,
//    targets, cursor path, problems, viewport, frame size), frame count within ±2 (±3% held-out), steps.json from
//    an untimed render without timing fields, step prints within a few cells, and the first frame
//    within PSNR ≥ 40 dB.
// 3. Held-out: examples/tasks.take.ts, recorded by both versions and checked the same way.
// 4. npm test passes.
// Prints one line and exits non-zero on any failure.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { printDiff, type StepsReport } from '../../src/steps.ts';
import type { Track } from '../../src/types.ts';

const root = path.resolve(import.meta.dirname, '../..');
const numbersFile = path.join(import.meta.dirname, 'baseline.json');
const capture = process.argv.includes('--capture');
const RUNS = 7;
const TAKE_TOLERANCE_S = 0.05;
/**
 * Chrome sends a frame only when the page repaints, so the count drifts with timing:
 * ±2 on the 3 s take; on the 28 s held-out one, unchanged code ranged 174–178, so ±3%.
 */
const frameTolerance = (name: string, frames: number) => (name === 'heldout' ? Math.round(frames * 0.03) : 2);
const MIN_PSNR = 40;
/** Cells of a step's 128×80 print allowed to differ: the still is picked by time. */
const PRINT_TOLERANCE = 64;
const SHORT = 'bench/takes/short.take.ts';
const HELDOUT = 'examples/tasks.take.ts';

const failures: string[] = [];
const fail = (msg: string) => failures.push(msg);

interface Run {
  overheadS: number;
  wallS: number;
  takeS: number;
  procS: number;
}

/** Runs a node script in `cwd`; returns its last stdout line as JSON, and the process's own time. */
function runNode(cwd: string, args: string[]): Run {
  const t = performance.now();
  const r = spawnSync(process.execPath, args, { cwd, encoding: 'utf8' });
  const procS = (performance.now() - t) / 1000;
  if (r.status !== 0) throw new Error(`node ${args.join(' ')} failed in ${cwd}:\n${r.stderr}`);
  const j = JSON.parse(r.stdout.trim().split('\n').at(-1)!) as Run;
  return { overheadS: j.overheadS, wallS: j.wallS, takeS: j.takeS, procS: +procS.toFixed(2) };
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};

/** track.json without anything that depends on when things happened. `tree` is the checkout that recorded it. */
function normTrack(track: Track, outDir: string, tree: string) {
  const untimed = <T extends object>(x: T) => {
    const { t: _t, end: _e, ...rest } = x as T & { t?: number; end?: number };
    return rest;
  };
  return {
    version: track.version,
    tool: track.tool,
    script: path.relative(tree, path.resolve(outDir, track.script)),
    viewport: track.viewport,
    deviceScaleFactor: track.deviceScaleFactor,
    frameSize: track.frameSize,
    clock: track.clock ?? 'real',
    label: track.label ?? null,
    video: track.video ?? null,
    events: track.events.map(untimed),
    cursor: track.cursor.map(untimed),
    problems: track.problems.map(untimed),
  };
}

/** steps.json without timing; prints are compared apart, with a tolerance. */
function normSteps(report: StepsReport) {
  return {
    version: report.version,
    sheet: report.sheet,
    issues: report.issues,
    steps: report.steps.map(({ t: _t, at: _a, outT: _o, print: _p, ...rest }) => rest),
  };
}

async function pixels(file: string): Promise<{ w: number; h: number; data: Uint8ClampedArray }> {
  const img = await loadImage(await readFile(file));
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  return { w: img.width, h: img.height, data: ctx.getImageData(0, 0, img.width, img.height).data };
}

async function psnr(a: string, b: string): Promise<number> {
  const x = await pixels(a);
  const y = await pixels(b);
  if (x.w !== y.w || x.h !== y.h) return 0;
  let se = 0;
  let n = 0;
  for (let i = 0; i < x.data.length; i += 4) {
    for (let k = 0; k < 3; k++) {
      const d = x.data[i + k]! - y.data[i + k]!;
      se += d * d;
      n++;
    }
  }
  const mse = se / n;
  return mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
}

/** The folder scriptcam serves itself gets a new free port every run. */
const portless = (json: string) => json.replace(/http:\/\/127\.0\.0\.1:\d+/g, 'http://127.0.0.1:PORT');
const same = (a: unknown, b: unknown) => portless(JSON.stringify(a)) === portless(JSON.stringify(b));

interface Recording {
  tree: string;
  outDir: string;
}

/** Renders a recording with its own tree's code (untimed) and reads what equivalence compares. */
async function summarise(rec: Recording, take: string) {
  const r = spawnSync(process.execPath, ['bench/startup/steps.ts', path.join(rec.tree, take), rec.outDir], { cwd: rec.tree, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`rendering ${rec.outDir} failed:\n${r.stderr}`);
  const track = JSON.parse(await readFile(path.join(rec.outDir, 'track.json'), 'utf8')) as Track;
  const steps = JSON.parse(await readFile(path.join(rec.outDir, 'steps.json'), 'utf8')) as StepsReport;
  return {
    frames: track.frames.length,
    first: path.join(rec.outDir, track.frames[0]!.file),
    track: normTrack(track, rec.outDir, rec.tree),
    steps: normSteps(steps),
    prints: steps.steps.map((s) => s.print),
  };
}

async function equivalent(name: string, take: string, got: Recording, want: Recording): Promise<string> {
  const a = await summarise(got, take);
  const b = await summarise(want, take);
  const before = failures.length;
  if (Math.abs(a.frames - b.frames) > frameTolerance(name, b.frames)) fail(`${name}: ${a.frames} frames, reference ${b.frames} (±${frameTolerance(name, b.frames)})`);
  for (const key of Object.keys(b.track) as (keyof typeof b.track)[]) {
    if (!same(a.track[key], b.track[key])) fail(`${name}: track.json ${key} differs from the reference`);
  }
  if (!same(a.steps, b.steps)) fail(`${name}: steps.json differs from the reference`);
  if (a.prints.length !== b.prints.length) fail(`${name}: ${a.prints.length} step prints, reference ${b.prints.length}`);
  else
    a.prints.forEach((p, i) => {
      const d = printDiff(p, b.prints[i]!);
      if (d > PRINT_TOLERANCE) fail(`${name}: step ${i + 1}'s print differs in ${d} cells`);
    });
  const db = await psnr(a.first, b.first);
  if (!(db >= MIN_PSNR)) fail(`${name}: first frame PSNR ${db.toFixed(1)} dB < ${MIN_PSNR}`);
  const ok = failures.length === before ? 'PASS' : 'FAIL';
  return `${name}=${ok}(frames=${a.frames}/${b.frames} psnr=${db === Infinity ? 'inf' : db.toFixed(1)})`;
}

/**
 * The code of the commit that added this proof (HEAD before it is committed), in a temporary
 * folder sharing node_modules, with this proof's own recording and render helpers.
 */
async function lockTree(dir: string): Promise<string> {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const lock = git('log', '--diff-filter=A', '-1', '--format=%H', '--', 'bench/startup/proof.ts') || git('rev-parse', 'HEAD');
  await mkdir(path.join(dir, 'bench/startup'), { recursive: true });
  const tar = spawnSync('sh', ['-c', `git archive ${lock} src examples test/fixtures bench/takes package.json | tar -x -C "${dir}"`], { cwd: root, encoding: 'utf8' });
  if (tar.status !== 0) throw new Error(`git archive ${lock} failed: ${tar.stderr}`);
  for (const f of ['heldout.ts', 'steps.ts']) await copyFile(path.join(import.meta.dirname, f), path.join(dir, 'bench/startup', f));
  await symlink(path.join(root, 'node_modules'), path.join(dir, 'node_modules'));
  return dir;
}

// Its real path: on macOS the temp folder is a symlink, and a child's cwd is the real one.
const work = await realpath(await mkdtemp(path.join(os.tmpdir(), 'wish-startup-')));
try {
  // 1. Metric.
  const cache = path.join(work, 'cache');
  runNode(root, ['bench/scenario.ts', 'startup', cache]); // warmup
  const runs: Run[] = [];
  for (let i = 0; i < RUNS; i++) runs.push(runNode(root, ['bench/scenario.ts', 'startup', cache]));
  const pick = (k: keyof Run) => runs.map((r) => r[k]);
  const m = {
    overheadS: +median(pick('overheadS')).toFixed(3),
    overheadMin: Math.min(...pick('overheadS')),
    overheadMax: Math.max(...pick('overheadS')),
    wallS: +median(pick('wallS')).toFixed(3),
    takeS: +median(pick('takeS')).toFixed(3),
    procS: +median(pick('procS')).toFixed(3),
  };

  if (capture) {
    await writeFile(numbersFile, JSON.stringify({ ...m, runs }, null, 1) + '\n');
    console.log(`captured overhead=${m.overheadS}s (range ${m.overheadMin}–${m.overheadMax}) wall=${m.wallS}s take=${m.takeS}s proc=${m.procS}s`);
  } else {
    const want = JSON.parse(await readFile(numbersFile, 'utf8')) as typeof m;
    if (Math.abs(m.takeS - want.takeS) > TAKE_TOLERANCE_S) fail(`take length ${m.takeS}s, baseline ${want.takeS}s (±${TAKE_TOLERANCE_S})`);

    // 2 and 3. Equivalence with the lock commit's code, on the timed take and the held-out one.
    const ref = await lockTree(path.join(work, 'ref'));
    const shortRef = path.join(work, 'ref-short');
    runNode(ref, ['bench/startup/heldout.ts', SHORT, shortRef]);
    const shortResult = await equivalent('short', SHORT, { tree: root, outDir: path.join(cache, 'startup') }, { tree: ref, outDir: shortRef });

    const held = runNode(root, ['bench/startup/heldout.ts', HELDOUT, path.join(work, 'heldout')]);
    runNode(ref, ['bench/startup/heldout.ts', HELDOUT, path.join(work, 'ref-heldout')]);
    const heldResult = await equivalent(
      'heldout',
      HELDOUT,
      { tree: root, outDir: path.join(work, 'heldout') },
      { tree: ref, outDir: path.join(work, 'ref-heldout') },
    );

    // 4. The test suite.
    const t = spawnSync('npm', ['test'], { cwd: root, encoding: 'utf8' });
    const tests = t.status === 0 ? 'PASS' : 'FAIL';
    if (t.status !== 0) fail(`npm test failed:\n${(t.stdout + t.stderr).split('\n').filter((l) => /^not ok|# fail|✖/.test(l)).slice(0, 20).join('\n')}`);

    const speedup = +(want.overheadS / m.overheadS).toFixed(2);
    console.log(
      `metric=${m.overheadS}s overhead (range ${m.overheadMin}–${m.overheadMax}, baseline ${want.overheadS}s, ${speedup}x) ` +
        `wall=${m.wallS}s take=${m.takeS}s proc=${m.procS}s heldoutOverhead=${held.overheadS}s ` +
        `equivalence=${failures.length ? 'FAIL' : 'PASS'} ${shortResult} ${heldResult} tests=${tests}`,
    );
  }
} finally {
  await rm(work, { recursive: true, force: true });
}
if (failures.length) {
  for (const f of failures) console.error(`FAIL ${f}`);
  process.exit(1);
}
