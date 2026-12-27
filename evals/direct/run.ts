// Runs the contestants on the tasks and scores what they make.
//
//   node evals/direct/run.ts --label baseline [--split tune|heldout] [--task a,b]
//     [--arm raw,scriptcam,direct] [--trials 1] [--model claude-sonnet-5-6] [--effort medium] [--jobs 3]
//
// raw        Claude Code with Playwright and FFmpeg, no scriptcam
// scriptcam  Claude Code with scriptcam and the skill it ships
// direct     `scriptcam direct`
//
// All three call the same model at the same effort through the same Claude Code sign-in,
// so cost is counted the same way. A run that already has a result is not repeated, and
// nothing is ever deleted: an unfinished run is tried again in a folder of its own.
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream, existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { serveApp } from './app.ts';
import { grade, type Grade } from './grade.ts';
import { brief, type Task } from './task.ts';

const exec = promisify(execFile);
const here = import.meta.dirname;
/** Outside the repo, so an agent looking around its folder can't come across the tasks and the scorer. */
const ROOT = path.join(homedir(), '.cache', 'demo-video-runs');
const repo = path.resolve(here, '../..');
const TIMEOUT_MS = 20 * 60_000;
const MAX_USD = 4;

const ARMS = ['raw', 'scriptcam', 'direct'] as const;
export type Arm = (typeof ARMS)[number];

export interface RunResult {
  arm: Arm;
  task: string;
  trial: number;
  model: string;
  effort: string;
  commit: string;
  grade: Grade;
  costUsd?: number;
  turns?: number;
  outputTokens?: number;
  wallS: number;
  /** Why the contestant stopped, when it wasn't by finishing. */
  stopped?: string;
}

const { values } = parseArgs({
  options: {
    label: { type: 'string', default: 'scratch' },
    split: { type: 'string', default: 'tune' },
    task: { type: 'string' },
    arm: { type: 'string', default: ARMS.join(',') },
    trials: { type: 'string', default: '1' },
    model: { type: 'string', default: 'claude-sonnet-5-6' },
    effort: { type: 'string', default: 'medium' },
    jobs: { type: 'string', default: '3' },
  },
});

/** A folder with what a person would have installed, made once and copied for each run. */
async function environment(arm: 'raw' | 'scriptcam', commit: string): Promise<string> {
  const cache = path.join(ROOT, 'env');
  const name = arm === 'raw' ? 'env-raw' : `env-scriptcam-${commit}`;
  const pointer = path.join(cache, `${name}.path`);
  if (existsSync(pointer)) return readFile(pointer, 'utf8');
  await mkdir(cache, { recursive: true });
  const dir = await mkdtemp(path.join(cache, `${name}-`));
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo-video', version: '1.0.0', private: true }));
  const { version } = JSON.parse(await readFile(path.join(repo, 'node_modules/playwright/package.json'), 'utf8')) as { version: string };
  const install = (...what: string[]) => exec('npm', ['install', '--no-audit', '--no-fund', '--prefer-offline', ...what], { cwd: dir });
  if (arm === 'raw') await install(`playwright@${version}`);
  else {
    const { stdout } = await exec('npm', ['pack', '--silent', '--pack-destination', dir], { cwd: repo });
    await install(path.join(dir, stdout.trim().split('\n').at(-1)!), `playwright@${version}`);
    await cp(path.join(repo, 'skills/scriptcam'), path.join(dir, '.claude/skills/scriptcam'), { recursive: true });
  }
  await writeFile(pointer, dir);
  return dir;
}

interface Outcome {
  video?: string;
  costUsd?: number;
  turns?: number;
  outputTokens?: number;
  stopped?: string;
}

interface ResultLine {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  total_cost_usd?: number;
  num_turns?: number;
  modelUsage?: Record<string, { outputTokens: number }>;
}

function parse<T extends object>(line: string | undefined): Partial<T> {
  try {
    return JSON.parse(line ?? '') as T;
  } catch {
    return {};
  }
}

/** Runs a command to its end, or stops it and what it started when it takes too long. */
async function runCommand(command: string, args: string[], cwd: string, log: string, input = ''): Promise<{ lines: string[]; timedOut: boolean }> {
  const child = spawn(command, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  const file = createWriteStream(log);
  let text = '';
  child.stdout.on('data', (d: Buffer) => {
    text += d.toString();
    file.write(d);
  });
  child.stderr.on('data', (d: Buffer) => file.write(d));
  child.stdin.end(input);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    process.kill(-child.pid!, 'SIGKILL');
  }, TIMEOUT_MS);
  await once(child, 'close');
  clearTimeout(timer);
  file.end();
  return { lines: text.trim().split('\n'), timedOut };
}

async function claudeCode(arm: 'raw' | 'scriptcam', ask: string, dir: string, commit: string): Promise<Outcome> {
  const work = path.join(dir, 'work');
  // A copy-on-write clone: it takes no room until the agent changes something.
  await exec('cp', ['-Rc', await environment(arm, commit), work]);
  const tools =
    arm === 'raw'
      ? 'This folder has Playwright with Chromium installed, and ffmpeg is on the PATH.'
      : 'This folder has scriptcam and Playwright with Chromium installed, and ffmpeg is on the PATH. Use scriptcam to make the video; its skill explains how.';
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--model', values.model, '--effort', values.effort, '--permission-mode', 'auto'];
  args.push('--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence', '--max-budget-usd', String(MAX_USD));
  const { lines, timedOut } = await runCommand('claude', args, work, path.join(dir, 'transcript.jsonl'), `${ask}\n\n${tools} Save the finished video as ./video.mp4.`);
  const last = lines.map((l) => parse<ResultLine>(l)).findLast((l) => l.type === 'result');
  const out: Outcome = { video: path.join(work, 'video.mp4') };
  if (last) {
    out.costUsd = last.total_cost_usd;
    out.turns = last.num_turns;
    out.outputTokens = Object.values(last.modelUsage ?? {}).reduce((n, u) => n + u.outputTokens, 0);
  }
  if (timedOut) out.stopped = 'ran out of time';
  else if (last?.is_error || last?.subtype !== 'success') out.stopped = last?.subtype ?? 'no result';
  return out;
}

interface DirectJson {
  video?: string;
  approved: boolean;
  usage: { costUsd?: number; requests: number; outputTokens: number };
}

async function director(ask: string, url: string, dir: string, commit: string): Promise<Outcome> {
  // The installed copy, so that editing src/ while the benchmark runs changes nothing.
  const cwd = await environment('scriptcam', commit);
  const args = [path.join(cwd, 'node_modules/scriptcam/dist/cli.js'), 'direct', ask, '--url', url, '-o', path.join(dir, 'out'), '--engine', 'claude-code', '--reset-data', new URL('/__reset', url).href];
  args.push('--model', values.model, '--effort', values.effort, '--json');
  const { lines, timedOut } = await runCommand(process.execPath, args, cwd, path.join(dir, 'transcript.log'));
  if (timedOut) return { stopped: 'ran out of time' };
  const r = parse<DirectJson>(lines.at(-1));
  if (!r.usage) return { stopped: 'failed' };
  return { video: r.video, costUsd: r.usage.costUsd, turns: r.usage.requests, outputTokens: r.usage.outputTokens, ...(r.approved ? {} : { stopped: 'never called the video done' }) };
}

const commit = (await exec('git', ['rev-parse', '--short', 'HEAD'], { cwd: repo })).stdout.trim();
const { tasks } = (await import(path.join(here, values.split === 'heldout' ? 'tasks-heldout.ts' : 'tasks-tune.ts'))) as { tasks: Task[] };
const wanted = values.task?.split(',');
const arms = ARMS.filter((a) => values.arm.split(',').includes(a));
if ((await exec('git', ['status', '--porcelain', 'src', 'skills'], { cwd: repo })).stdout.trim()) throw new Error('commit the changes in src/ and skills/ first: a result has to belong to a commit');
for (const a of arms) await environment(a === 'raw' ? 'raw' : 'scriptcam', commit);

const queue: { arm: Arm; task: Task; trial: number }[] = [];
for (let trial = 1; trial <= Number(values.trials); trial++) {
  for (const task of tasks) for (const arm of arms) if (!wanted || wanted.includes(task.id)) queue.push({ arm, task, trial });
}

const label = path.join(ROOT, values.label);
await mkdir(label, { recursive: true });

async function one({ arm, task, trial }: (typeof queue)[number]): Promise<void> {
  const key = `${task.id}.${arm}.${trial}.`;
  const tried = (await readdir(label)).filter((d) => d.startsWith(key));
  if (tried.some((d) => existsSync(path.join(label, d, 'result.json')))) return;
  const dir = await mkdtemp(path.join(label, key));
  const app = await serveApp(task.app);
  const url = app.url + task.start;
  const started = Date.now();
  try {
    const ask = brief(task.goal, url);
    const { video, ...o } = arm === 'direct' ? await director(ask, url, dir, commit) : await claudeCode(arm, ask, dir, commit);
    const wallS = Math.round((Date.now() - started) / 1000);
    const ledger = app.ledger();
    await writeFile(path.join(dir, 'ledger.json'), JSON.stringify(ledger, null, 1));
    const g = await grade(task, video, ledger);
    const result: RunResult = { arm, task: task.id, trial, model: values.model, effort: values.effort, commit, grade: g, wallS, ...o };
    await writeFile(path.join(dir, 'result.json'), JSON.stringify(result, null, 1));
    const facts = [`$${(o.costUsd ?? 0).toFixed(2)}`, `${wallS} s`, `${o.turns ?? '?'} turns`, ...(o.stopped ? [o.stopped] : [])].join(', ');
    console.log(`${g.pass ? 'PASS' : 'fail'} ${task.id} ${arm} #${trial}: ${facts}${g.pass ? '' : ` — ${g.problems.join('; ')}`}`);
  } finally {
    await app.close();
  }
}

await Promise.all(
  Array.from({ length: Number(values.jobs) }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { task, arm, trial } = next;
      await one(next).catch((err: unknown) => console.log(`BROKEN ${task.id} ${arm} #${trial}: ${err instanceof Error ? err.message : String(err)}`));
    }
  }),
);
