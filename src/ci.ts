import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { availableParallelism, freemem } from 'node:os';
import path from 'node:path';
import { limiter } from './limit.ts';
import { record, TakeError } from './record.ts';
import { printDiff, type Issue, type StepRecord, type StepsReport } from './steps.ts';

export type StepStatus = 'same' | 'changed' | 'added' | 'removed';

export interface StepChange {
  n: number;
  label: string;
  status: StepStatus;
  /** Cells of the 128×80 print that clearly changed, for steps found in both takes. */
  diff?: number;
}

export interface Comparison {
  /** True when any step was added, removed, or looks different. */
  changed: boolean;
  steps: StepChange[];
}

/** A step counts as changed when at least this many print cells clearly changed. */
const CHANGED_CELLS = 4;

/**
 * Compares two takes of the same script step by step. Steps are matched by
 * label in order, so a step added in the middle shows as added rather than
 * making every later step look changed.
 */
export function compareSteps(before: StepRecord[], after: StepRecord[], threshold = CHANGED_CELLS): Comparison {
  const pairs = matchByLabel(before.map((s) => s.label), after.map((s) => s.label));
  const steps: StepChange[] = [];
  let i = 0;
  let j = 0;
  for (const [bi, aj] of [...pairs, [before.length, after.length] as const]) {
    for (; i < bi; i++) steps.push({ n: before[i]!.n, label: before[i]!.label, status: 'removed' });
    for (; j < aj; j++) steps.push({ n: after[j]!.n, label: after[j]!.label, status: 'added' });
    if (bi < before.length && aj < after.length) {
      const diff = printDiff(before[bi]!.print, after[aj]!.print);
      steps.push({ n: after[aj]!.n, label: after[aj]!.label, status: diff >= threshold ? 'changed' : 'same', diff });
      i = bi + 1;
      j = aj + 1;
    }
  }
  return { changed: steps.some((s) => s.status !== 'same'), steps };
}

/** Longest common subsequence of two label lists, as index pairs. */
function matchByLabel(a: string[], b: string[]): [number, number][] {
  const L = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      L[i]![j] = a[i] === b[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
    }
  }
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (L[i + 1]![j]! >= L[i]![j + 1]!) i++;
    else j++;
  }
  return pairs;
}

export interface CiTake {
  script: string;
  name: string;
  outDir: string;
  ok: boolean;
  error?: string;
  screenshot?: string;
  video?: string;
  gif?: string;
  sheet?: string;
  durationMs?: number;
  steps: number;
  issues: Issue[];
  /** Absent when there was no baseline to compare with. */
  comparison?: Comparison;
  /** Worth publishing: the take is new, or its UI changed. False when it failed. */
  changed: boolean;
}

export interface CiResult {
  takes: CiTake[];
  /** Any take worth publishing. */
  changed: boolean;
  /** Any take failed, or (with strict) had issues. */
  failed: boolean;
  summary: string;
}

export interface CiOptions {
  scripts: string[];
  /** Each take goes in <outDir>/<name>. Default out. */
  outDir?: string;
  /** An out folder from an earlier run; each take compares with <baseline>/<name>/steps.json. */
  baseline?: string;
  fps?: number;
  gif?: boolean;
  /** Overrides each take's `clock`. */
  clock?: 'real' | 'virtual';
  /** Takes recorded at once, each in its own browser. Renders still run one at a time. Default: from cores and free memory. */
  jobs?: number;
  /** Count issues (app errors, blank pages, off-screen actions) as failures. */
  strict?: boolean;
  /** Print cells that must change for a step to count as changed. Default 4. */
  threshold?: number;
}

export const takeName = (script: string) => path.basename(script).replace(/(\.take|\.spec|\.test)?\.[cm]?[jt]sx?$/, '');

/** Records every take, compares each with the baseline, and writes summary.md and ci.json. */
export async function ci(opts: CiOptions): Promise<CiResult> {
  const outRoot = path.resolve(opts.outDir ?? 'out');
  await mkdir(outRoot, { recursive: true });
  const names = opts.scripts.map(takeName);
  const clash = names.find((n, i) => names.indexOf(n) !== i);
  if (clash) throw new Error(`Two takes are named ${clash}: each take writes to <out>/<name>, so names must differ`);

  const jobs = Math.max(1, opts.jobs ?? defaultJobs(availableParallelism(), freemem()));
  const slot = limiter(jobs);
  const renderSlot = limiter(1);
  const takes = await Promise.all(opts.scripts.map((script) => slot(() => runTake(script, outRoot, opts, renderSlot))));

  const failed = ciFailed(takes, opts.strict ?? false);
  const summary = summarize(takes, outRoot);
  const result: CiResult = { takes, changed: takes.some((t) => t.changed), failed, summary };
  await writeFile(path.join(outRoot, 'summary.md'), summary);
  await writeFile(path.join(outRoot, 'ci.json'), JSON.stringify({ ...result, summary: undefined }, null, 2) + '\n');
  // Inside GitHub Actions, show the summary on the run page too.
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
  return result;
}

/** A run fails when a take broke, or, with `strict`, when a take had issues. */
export const ciFailed = (takes: Pick<CiTake, 'ok' | 'issues'>[], strict: boolean): boolean =>
  takes.some((t) => !t.ok || (strict && t.issues.length > 0));

/**
 * Takes recorded at once: Chrome is busy for about a core per take, and each browser
 * holds a few hundred MB, so keep a core or two per take and memory to spare.
 */
export const defaultJobs = (cores: number, freeBytes: number) =>
  Math.max(1, Math.min(4, Math.floor(cores / 3), Math.floor((freeBytes - 1024 ** 3) / (700 * 1024 ** 2))));

/** Records and renders one take, and compares it with its baseline. */
async function runTake(
  script: string,
  outRoot: string,
  opts: CiOptions,
  renderSlot: <T>(fn: () => Promise<T>) => Promise<T>,
): Promise<CiTake> {
  const name = takeName(script);
  const outDir = path.join(outRoot, name);
  // Read the baseline first: it may be the same folder this take is about to replace.
  const baseFile = opts.baseline ? path.join(path.resolve(opts.baseline), name, 'steps.json') : undefined;
  const base = baseFile && existsSync(baseFile) ? (JSON.parse(await readFile(baseFile, 'utf8')) as StepsReport) : undefined;
  try {
    const r = await record({
      script,
      outDir,
      ...(opts.fps ? { fps: opts.fps } : {}),
      gif: opts.gif ?? false,
      ...(opts.clock ? { clock: opts.clock } : {}),
      renderSlot,
    });
    const steps = r.steps;
    const comparison = base && steps ? compareSteps(base.steps, steps.steps, opts.threshold) : undefined;
    return {
      script,
      name,
      outDir,
      ok: true,
      ...(r.video ? { video: r.video } : {}),
      ...(r.gif ? { gif: r.gif } : {}),
      ...(steps ? { sheet: path.join(outDir, steps.sheet) } : {}),
      ...(r.videoDurationMs ? { durationMs: r.videoDurationMs } : {}),
      steps: steps?.steps.length ?? 0,
      issues: steps?.issues ?? [],
      ...(comparison ? { comparison } : {}),
      changed: comparison ? comparison.changed : true,
    };
  } catch (err) {
    return {
      script,
      name,
      outDir,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      ...(err instanceof TakeError && err.screenshot ? { screenshot: err.screenshot } : {}),
      steps: 0,
      issues: [],
      changed: false,
    };
  }
}

/** A Markdown report of every take: what changed, what broke, where the files are. */
export function summarize(takes: CiTake[], outRoot: string): string {
  const rel = (p: string) => path.relative(outRoot, p);
  const lines = ['## scriptcam', ''];
  lines.push('| Take | Result | Video | Steps | Issues |', '| --- | --- | --- | --- | --- |');
  for (const t of takes) {
    const result = !t.ok
      ? '❌ failed'
      : !t.comparison
        ? '🆕 new'
        : t.comparison.changed
          ? `🔄 ${t.comparison.steps.filter((s) => s.status !== 'same').length} step(s) changed`
          : '✅ no visual change';
    const video = t.durationMs ? `${(t.durationMs / 1000).toFixed(1)} s` : '—';
    lines.push(`| ${t.name} | ${result} | ${video} | ${t.steps} | ${t.issues.length || '—'} |`);
  }
  for (const t of takes) {
    const details: string[] = [];
    if (!t.ok) {
      details.push(`The take failed: ${t.error}`);
      if (t.screenshot) details.push('', `Screenshot of the failing step: \`${rel(t.screenshot)}\``);
    }
    for (const i of t.issues) details.push(`- ⚠️ ${i.message}`);
    const moved = t.comparison?.steps.filter((s) => s.status !== 'same') ?? [];
    if (moved.length) {
      if (details.length) details.push('');
      for (const s of moved) {
        const how = s.status === 'changed' ? 'looks different' : s.status;
        details.push(`- Step ${s.n}, ${s.label}: ${how}`);
      }
    }
    if (t.sheet) details.push(...(details.length ? [''] : []), `Every step at a glance: \`${rel(t.sheet)}\``);
    if (details.length) lines.push('', `### ${t.name}`, '', ...details);
  }
  return lines.join('\n') + '\n';
}
