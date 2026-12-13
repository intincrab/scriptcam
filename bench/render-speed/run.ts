// The render-speed wish's locked proof: render the cached demo take faster without changing the video.
//
//   node bench/render-speed/run.ts                  time and check the working tree against baseline.json
//   node bench/render-speed/run.ts --make-baseline  (once, on the unmodified code) write baseline.json
//
// Timing: 1 warmup + 5 timed renders of the demo take (bench/.cache/tasks, 1655 frames at
// 1080p60, steps on), each on a fresh copy, in a fresh process, timed like bench/scenario.ts.
//
// Equivalence, on the last timed demo render and on the held-out renders (the short take,
// one part with the default look; and a reel with a title card, fades and side by side):
//   1. frame count, every frame's best_effort_timestamp_time = n/60 within 1e-6, the
//      container duration, the streams and the chapters are the baseline's;
//   2. every frame's PSNR against a lossless (x264 qp 0) render made by the lock commit's
//      src is at least the baseline's PSNR for that frame minus 0.3 dB;
//   3. the MP4 is at most 110% of the baseline's size;
//   4. the x264 options in the stream are the baseline's (thread counts aside);
//   5. every other file the render writes (scene.json, steps.json, steps/*, track.json,
//      chapters.txt, reel.json…) is byte-identical to the baseline's.
// Then `npm test` must pass.
//
// Prints one line: metric=… equivalence=PASS|FAIL heldout=PASS|FAIL tests=PASS|FAIL, and exits 1 on any failure.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { freemem } from 'node:os';
import path from 'node:path';

type CaseName = 'demo' | 'short' | 'reel';
interface CaseFacts {
  frames: number;
  duration: string;
  streams: string[];
  chapters: string;
  size: number;
  x264: string[];
  psnr: number[];
  files: Record<string, string>;
  refMd5: string;
  wallS: number;
}
interface Baseline {
  madeAt: string;
  head: string;
  inputs: Record<string, string>;
  timing: { runs: number[]; median: number; min: number; max: number };
  cases: Record<CaseName, CaseFacts>;
}

const MAKE = process.argv.includes('--make-baseline');
const RUNS = 5;
const PSNR_SLACK = 0.3;
const SIZE_SLACK = 1.1;
const PSNR_CAP = 100;

const root = path.resolve(import.meta.dirname, '../..');
const here = path.join(root, 'bench/render-speed');
const work = path.join(root, 'bench/.cache/render-speed');
const baselineFile = path.join(here, 'baseline.json');
const demoTake = path.join(root, 'examples/tasks.take.ts');
const shortTake = path.join(root, 'bench/takes/short.take.ts');
const SOURCES = { tasks: path.join(root, 'bench/.cache/tasks'), startup: path.join(root, 'bench/.cache/startup') };

const sh = (bin: string, args: string[], opts: { env?: NodeJS.ProcessEnv; cwd?: string } = {}) =>
  execFileSync(bin, args, { encoding: 'utf8', maxBuffer: 1 << 30, cwd: opts.cwd ?? root, env: opts.env ?? process.env });
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const realFfmpeg = sh('sh', ['-c', 'command -v ffmpeg']).trim();
const failures: string[] = [];
const fail = (msg: string) => {
  failures.push(msg);
  console.error(`  FAIL ${msg}`);
};
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};

// ---- the lock commit: the one that added baseline.json; its src makes the references ----
let srcForReference = root;
let lockSha = '';
if (MAKE) {
  if (sh('git', ['status', '--porcelain', '--', 'src']).trim()) throw new Error('--make-baseline needs src/ unmodified');
  if (sh('git', ['log', '--format=%H', '--diff-filter=A', '--', 'bench/render-speed/baseline.json']).trim()) {
    throw new Error('baseline.json is already locked; only a human may remake it');
  }
} else {
  if (!existsSync(baselineFile)) throw new Error('no baseline.json: run with --make-baseline on the unmodified code first');
  lockSha = sh('git', ['log', '--format=%H', '--diff-filter=A', '--', 'bench/render-speed/baseline.json']).trim().split('\n').at(-1) ?? '';
  if (!lockSha) throw new Error('baseline.json is not committed: commit the proof first');
  srcForReference = path.join(work, 'lock-src');
  const marker = path.join(srcForReference, '.lock-sha');
  if (!existsSync(marker) || (await readFile(marker, 'utf8')) !== lockSha) {
    await rm(srcForReference, { recursive: true, force: true });
    await mkdir(srcForReference, { recursive: true });
    sh('sh', ['-c', `git archive --format=tar ${lockSha} src package.json | tar -x -C "${srcForReference}"`]);
    await symlink(path.join(root, 'node_modules'), path.join(srcForReference, 'node_modules'));
    await writeFile(marker, lockSha);
  }
}
const base: Baseline | undefined = MAKE ? undefined : (JSON.parse(await readFile(baselineFile, 'utf8')) as Baseline);
if (freemem() < 2 * 1024 ** 3) console.error(`  note: only ${(freemem() / 1024 ** 3).toFixed(1)} GB free memory; the render may pick fewer workers`);

// ---- inputs: frozen copies of the cached recordings, checked against the lock's fingerprint ----
async function fingerprint(dir: string): Promise<string> {
  const track = JSON.parse(await readFile(path.join(dir, 'track.json'), 'utf8')) as { frames: { file: string }[]; [k: string]: unknown };
  const { render: _r, video: _v, script: _s, ...rest } = track;
  const h = createHash('sha256').update(JSON.stringify(rest));
  for (const f of track.frames) h.update(await readFile(path.join(dir, f.file)));
  return h.digest('hex');
}
const inputs: Record<string, string> = {};
for (const [name, source] of Object.entries(SOURCES)) {
  const dir = path.join(work, 'inputs', name);
  if (!existsSync(path.join(dir, 'track.json'))) {
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    await cp(path.join(source, 'track.json'), path.join(dir, 'track.json'));
    await cp(path.join(source, 'frames'), path.join(dir, 'frames'), { recursive: true });
  }
  inputs[name] = await fingerprint(dir);
  if (base && base.inputs[name] !== inputs[name]) {
    throw new Error(`the ${name} recording is not the one the proof was locked with (re-recorded?): the proof can't run`);
  }
}

/** A fresh folder holding a copy of the recording that case renders. */
async function prepare(name: CaseName, dir: string): Promise<string> {
  await rm(dir, { recursive: true, force: true });
  const input = path.join(work, 'inputs', name === 'short' ? 'startup' : 'tasks');
  const take = path.join(dir, name === 'reel' ? 'tasks' : 'take');
  await mkdir(take, { recursive: true });
  await cp(path.join(input, 'frames'), path.join(take, 'frames'), { recursive: true });
  const track = JSON.parse(await readFile(path.join(input, 'track.json'), 'utf8')) as Record<string, unknown>;
  delete track.render;
  delete track.video;
  track.script = path.relative(take, name === 'short' ? shortTake : demoTake);
  await writeFile(path.join(take, 'track.json'), JSON.stringify(track, null, 2) + '\n');
  return name === 'reel' ? path.join(dir, 'video.mp4') : path.join(take, 'video.mp4');
}

function renderCase(name: CaseName, dir: string, src: string, env?: NodeJS.ProcessEnv): { wallS: number; frames: number; rssMb: number } {
  const p = spawnSync(process.execPath, [path.join(here, 'case.ts'), name, dir, src], { encoding: 'utf8', cwd: root, env: env ?? process.env, maxBuffer: 1 << 28 });
  const line = p.stdout.trim().split('\n').findLast((l) => l.startsWith('{'));
  if (p.status !== 0 || !line) throw new Error(`${name} render failed:\n${p.stderr || p.stdout}`);
  return JSON.parse(line) as { wallS: number; frames: number; rssMb: number };
}

// ---- facts about one rendered video ----
function probe(video: string) {
  const pts = sh('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'csv=p=0', video])
    .trim()
    .split('\n')
    .map((l) => l.replace(/,+$/, ''));
  const info = JSON.parse(sh('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-show_chapters', '-of', 'json', video])) as {
    format: { duration: string };
    streams: Record<string, unknown>[];
    chapters: { start_time: string; end_time: string; tags?: { title?: string } }[];
  };
  const keys = ['codec_type', 'codec_name', 'profile', 'width', 'height', 'pix_fmt', 'r_frame_rate', 'avg_frame_rate', 'time_base', 'nb_frames', 'sample_rate', 'channels'];
  const streams = info.streams.map((s) => keys.map((k) => `${k}=${String(s[k] ?? '')}`).join(' '));
  const chapters = JSON.stringify(info.chapters.map((c) => [c.start_time, c.end_time, c.tags?.title ?? '']));
  return { pts, duration: info.format.duration, streams, chapters };
}

async function x264Options(video: string): Promise<string[]> {
  const text = (await readFile(video)).toString('latin1');
  const found = new Set<string>();
  for (const m of text.matchAll(/x264 - core \d+[^\0]*? - options: ([^\0]+?)\0/g)) {
    // Thread counts follow the parallelism, which may change; every other setting may not.
    found.add(m[1]!.split(' ').filter((o) => !/^(threads|lookahead_threads|sliced_threads)=/.test(o)).join(' '));
  }
  return [...found].sort();
}

function psnrAgainst(video: string, reference: string, statsFile: string): number[] {
  sh(realFfmpeg, ['-v', 'error', '-i', video, '-i', reference, '-lavfi', `[0:v][1:v]psnr=stats_file=${statsFile}`, '-f', 'null', '-']);
  return sh('cat', [statsFile])
    .trim()
    .split('\n')
    .map((l) => {
      const v = /psnr_avg:(\S+)/.exec(l)?.[1] ?? 'nan';
      return v === 'inf' ? PSNR_CAP : Math.min(PSNR_CAP, Number(v));
    });
}

async function otherFiles(dir: string, video: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name !== 'frames') await walk(full);
      } else if (full !== video) out[path.relative(dir, full)] = sha(await readFile(full));
    }
  };
  await walk(dir);
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

/** The lossless reference for a case, made once by the lock commit's src through the qp 0 wrapper. */
async function reference(name: CaseName): Promise<{ video: string; md5: string }> {
  const dir = path.join(work, 'ref', name);
  const done = path.join(dir, '.done');
  const video = name === 'reel' ? path.join(dir, 'video.mp4') : path.join(dir, 'take', 'video.mp4');
  if (!existsSync(done)) {
    await prepare(name, dir);
    const log = path.join(work, `ref-${name}.log`);
    await rm(log, { force: true });
    renderCase(name, dir, srcForReference, {
      ...process.env,
      PATH: `${path.join(here, 'lossless')}:${process.env.PATH ?? ''}`,
      WISH_REAL_FFMPEG: realFfmpeg,
      WISH_LOSSLESS_LOG: log,
    });
    if (!existsSync(log)) throw new Error(`the ${name} reference didn't go through the lossless wrapper`);
    await writeFile(done, '');
  }
  const md5 = sh(realFfmpeg, ['-v', 'error', '-i', video, '-map', '0:v', '-f', 'md5', '-']).trim();
  if (base && base.cases[name].refMd5 !== md5) throw new Error(`the ${name} reference's frames differ from the lock's (${md5})`);
  return { video, md5 };
}

/** Checks one rendered case against the baseline (or, making it, just collects its facts). */
async function check(name: CaseName, dir: string, video: string, wallS: number): Promise<{ facts: CaseFacts; ok: boolean }> {
  const before = failures.length;
  const ref = await reference(name);
  const { pts, duration, streams, chapters } = probe(video);
  pts.forEach((t, n) => {
    if (!(Math.abs(Number(t) - n / 60) <= 1e-6)) fail(`${name}: frame ${n} is at ${t}, not ${(n / 60).toFixed(6)}`);
  });
  const psnr = psnrAgainst(video, ref.video, path.join(work, `psnr-${name}.log`));
  const facts: CaseFacts = {
    frames: pts.length,
    duration,
    streams,
    chapters,
    size: (await stat(video)).size,
    x264: await x264Options(video),
    psnr: psnr.map((v) => +v.toFixed(4)),
    files: await otherFiles(dir, video),
    refMd5: ref.md5,
    wallS,
  };
  if (psnr.length !== pts.length) fail(`${name}: ${psnr.length} frames compared with the reference, but the video has ${pts.length}`);
  if (psnr.some((v) => Number.isNaN(v))) fail(`${name}: unreadable PSNR`);
  if (facts.x264.length === 0) fail(`${name}: no x264 settings found in the stream`);
  const b = base?.cases[name];
  if (b) {
    if (facts.frames !== b.frames) fail(`${name}: ${facts.frames} frames, baseline ${b.frames}`);
    if (facts.duration !== b.duration) fail(`${name}: duration ${facts.duration}, baseline ${b.duration}`);
    if (JSON.stringify(facts.streams) !== JSON.stringify(b.streams)) fail(`${name}: streams differ:\n    ${facts.streams.join('\n    ')}\n  baseline:\n    ${b.streams.join('\n    ')}`);
    if (facts.chapters !== b.chapters) fail(`${name}: chapters differ`);
    if (facts.size > b.size * SIZE_SLACK) fail(`${name}: ${facts.size} bytes, over 110% of the baseline's ${b.size}`);
    if (JSON.stringify(facts.x264) !== JSON.stringify(b.x264)) fail(`${name}: x264 settings differ: ${facts.x264.join(' | ')}`);
    let worst = { n: -1, by: -Infinity };
    for (let n = 0; n < Math.min(psnr.length, b.psnr.length); n++) {
      const by = b.psnr[n]! - psnr[n]!;
      if (by > worst.by) worst = { n, by };
    }
    if (worst.by > PSNR_SLACK + 1e-9) fail(`${name}: frame ${worst.n} PSNR ${psnr[worst.n]!.toFixed(3)} dB, more than ${PSNR_SLACK} dB below the baseline's ${b.psnr[worst.n]!.toFixed(3)}`);
    const names = new Set([...Object.keys(facts.files), ...Object.keys(b.files)]);
    for (const f of names) if (facts.files[f] !== b.files[f]) fail(`${name}: ${f} ${!b.files[f] ? 'is new' : !facts.files[f] ? 'is missing' : 'differs from the baseline'}`);
    const minPsnr = Math.min(...psnr);
    console.error(
      `  ${name}: ${facts.frames} frames, ${(facts.size / 1e6).toFixed(2)} MB (${((facts.size / b.size) * 100).toFixed(1)}%), min PSNR ${minPsnr.toFixed(2)} dB, worst frame vs baseline ${worst.by >= 0 ? '-' : '+'}${Math.abs(worst.by).toFixed(3)} dB, ${wallS.toFixed(2)} s (baseline ${b.wallS.toFixed(2)} s)`,
    );
  }
  return { facts, ok: failures.length === before };
}

// ---- 1. time the demo ----
const runsDir = path.join(work, 'runs');
const times: number[] = [];
let demoVideo = '';
const demoDir = path.join(runsDir, 'demo');
for (let i = 0; i <= RUNS; i++) {
  demoVideo = await prepare('demo', demoDir);
  const r = renderCase('demo', demoDir, root);
  if (i > 0) times.push(r.wallS);
  console.error(`  demo ${i === 0 ? 'warmup' : `run ${i}`}: ${r.wallS.toFixed(3)} s, ${r.frames} frames, ${r.rssMb} MB`);
}
const med = median(times);

// ---- 2. equivalence on the last timed demo render, then the held-out set ----
const demo = await check('demo', demoDir, demoVideo, med);
const held: Partial<Record<CaseName, CaseFacts>> = {};
let heldOk = true;
for (const name of ['short', 'reel'] as const) {
  const dir = path.join(runsDir, name);
  const video = await prepare(name, dir);
  const r = renderCase(name, dir, root);
  const c = await check(name, dir, video, r.wallS);
  held[name] = c.facts;
  heldOk &&= c.ok;
}

// ---- 3. the test suite ----
const t = spawnSync('npm', ['test'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
const testsOk = t.status === 0;
if (!testsOk) fail(`npm test failed:\n${(t.stdout + t.stderr).trim().split('\n').slice(-30).join('\n')}`);

const spread = `${Math.min(...times).toFixed(2)}-${Math.max(...times).toFixed(2)}s`;
if (MAKE) {
  const out: Baseline = {
    madeAt: new Date().toISOString(),
    head: sh('git', ['rev-parse', 'HEAD']).trim(),
    inputs,
    timing: { runs: times, median: med, min: Math.min(...times), max: Math.max(...times) },
    cases: { demo: demo.facts, short: held.short!, reel: held.reel! },
  };
  if (!testsOk) throw new Error('npm test fails on the unmodified code: no baseline written');
  await writeFile(baselineFile, JSON.stringify(out) + '\n');
  console.log(`baseline=${med.toFixed(2)}s spread=${spread} frames=${demo.facts.frames} written=bench/render-speed/baseline.json`);
} else {
  const speedup = base!.timing.median / med;
  console.log(
    `metric=${med.toFixed(2)}s spread=${spread} baseline=${base!.timing.median.toFixed(2)}s speedup=${speedup.toFixed(2)}x ` +
      `equivalence=${demo.ok ? 'PASS' : 'FAIL'} heldout=${heldOk ? 'PASS' : 'FAIL'} tests=${testsOk ? 'PASS' : 'FAIL'}`,
  );
  process.exitCode = failures.length ? 1 : 0;
}
