// Scores a finished video with code only: what can be read in its frames, and what
// happened in the app. No model takes part, so no contestant is judged by its own kind.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Ledger } from './app.ts';
import type { Milestone, Task } from './task.ts';

const run = promisify(execFile);
const here = import.meta.dirname;
const FPS = 4;
const MAX_SECONDS = 60;

interface Line { text: string; h: number }

export interface Grade {
  pass: boolean;
  /** Why it failed, in plain words. Empty when it passed. */
  problems: string[];
  seconds?: number;
  size?: string;
  fps?: number;
  milestones: { name: string; seen: boolean; seconds: number }[];
  /** Median height of the milestone text at 1080p, px: how easy the video is to read. */
  textPx?: number;
  /** Longest stretch in which nothing on screen changed, s. */
  longestStill?: number;
}

async function ocrBinary(): Promise<string> {
  const src = path.join(here, 'ocr.swift');
  const hash = createHash('sha256').update(await readFile(src)).digest('hex').slice(0, 12);
  const bin = path.join(here, '.cache', `ocr-${hash}`);
  if (!existsSync(bin)) {
    await mkdir(path.dirname(bin), { recursive: true });
    await run('swiftc', ['-O', src, '-o', bin]);
  }
  return bin;
}

async function readFrames(files: string[]): Promise<Line[][]> {
  const bin = await ocrBinary();
  const parts: string[][] = [];
  for (let i = 0; i < files.length; i += 40) parts.push(files.slice(i, i + 40));
  const out: Line[][] = [];
  for (const p of parts) {
    const { stdout } = await run(bin, p, { maxBuffer: 1 << 28 });
    out.push(...stdout.trim().split('\n').map((l) => JSON.parse(l) as Line[]));
  }
  return out;
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9$@%]+/g, '');

/**
 * Whether `needle` is somewhere in `text`, letters and digits only. One wrong character
 * in seven is allowed: a cursor resting on a word makes "login" read as "logik".
 */
export function readable(needle: string, text: string): boolean {
  const n = plain(needle);
  const t = plain(text);
  if (t.includes(n)) return true;
  const allowed = Math.floor(n.length / 7);
  if (!allowed) return false;
  // Edit distance of the needle to any stretch of the text.
  let row = new Array<number>(t.length + 1).fill(0);
  for (let i = 1; i <= n.length; i++) {
    const next = [i];
    for (let j = 1; j <= t.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (n[i - 1] === t[j - 1] ? 0 : 1)));
    row = next;
  }
  return Math.min(...row) <= allowed;
}

const found = (p: string | RegExp, text: string) => (typeof p === 'string' ? readable(p, text) : new RegExp(p.source, p.flags.replace('g', '')).test(text));
const matches = (m: Milestone, text: string) => m.all.every((p) => found(p, text));

/** The first stretch from `from` on in which the milestone is readable long enough, or the longest one found. */
function stretch(m: Milestone, texts: string[], from: number): { start: number; frames: number } {
  const need = Math.max(1, Math.round((m.seconds ?? 1) * FPS));
  let best = { start: -1, frames: 0 };
  for (let i = from; i < texts.length; i++) {
    if (!matches(m, texts[i]!)) continue;
    let n = 1;
    while (i + n < texts.length && matches(m, texts[i + n]!)) n++;
    if (n > best.frames) best = { start: i, frames: n };
    if (n >= need) return { start: i, frames: n };
    i += n;
  }
  return best;
}

export async function grade(task: Task, video: string | undefined, ledger: Ledger): Promise<Grade> {
  const problems: string[] = [];
  const g: Grade = { pass: false, problems, milestones: [] };
  problems.push(...new Set(task.check(ledger)));
  if (!video || !existsSync(video) || (await stat(video)).size === 0) {
    problems.unshift('there is no video');
    return g;
  }
  let probe: { streams: { width: number; height: number; avg_frame_rate: string }[]; format: { duration: string } };
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,avg_frame_rate:format=duration', '-of', 'json', video]);
    probe = JSON.parse(stdout);
    if (!probe.streams[0]) throw new Error('no video stream');
  } catch {
    problems.unshift('the video file does not play');
    return g;
  }
  const v = probe.streams[0]!;
  const [a, b] = v.avg_frame_rate.split('/').map(Number);
  g.seconds = Math.round(Number(probe.format.duration) * 10) / 10;
  g.size = `${v.width}×${v.height}`;
  g.fps = Math.round((a! / (b || 1)) * 10) / 10;
  if (v.width !== 1920 || v.height !== 1080) problems.push(`the video is ${g.size}, not 1920×1080`);
  if (g.seconds > MAX_SECONDS + 0.5) problems.push(`the video runs ${g.seconds} s, over ${MAX_SECONDS} s`);

  const dir = await mkdtemp(path.join(tmpdir(), 'direct-grade-'));
  try {
    await run('ffmpeg', ['-v', 'error', '-i', video, '-t', '180', '-vf', `fps=${FPS},scale=1920:-2`, '-q:v', '2', path.join(dir, '%05d.jpg')]);
    const files = (await readdir(dir)).sort().map((f) => path.join(dir, f));
    const hashes = await Promise.all(files.map(async (f) => createHash('md5').update(await readFile(f)).digest('hex')));
    const unique = [...new Map(hashes.map((h, i) => [h, files[i]!]))];
    const read = await readFrames(unique.map(([, f]) => f));
    const byHash = new Map(unique.map(([h], i) => [h, read[i]!]));
    const lines = hashes.map((h) => byHash.get(h)!);
    const texts = lines.map((l) => l.map((x) => x.text).join(' '));

    let still = 0;
    let run_ = 0;
    for (let i = 1; i < hashes.length; i++) {
      run_ = hashes[i] === hashes[i - 1] ? run_ + 1 : 0;
      still = Math.max(still, run_);
    }
    g.longestStill = still / FPS;

    let from = 0;
    const heights: number[] = [];
    for (const m of task.shows) {
      const s = stretch(m, texts, from);
      const need = Math.max(1, Math.round((m.seconds ?? 1) * FPS));
      const seen = s.frames >= need;
      g.milestones.push({ name: m.name, seen, seconds: s.frames / FPS });
      if (seen) {
        from = s.start;
        const hit = lines[s.start + Math.floor(s.frames / 2)]!.filter((l) => m.all.some((p) => found(p, l.text)));
        heights.push(...hit.map((l) => l.h));
      } else problems.push(s.frames ? `${m.name}: readable for only ${s.frames / FPS} s` : `${m.name}: never readable${from ? ' after the step before it' : ''}`);
    }
    if (heights.length) g.textPx = heights.sort((x, y) => x - y)[Math.floor(heights.length / 2)];
    for (const n of task.never ?? []) {
      const i = texts.findIndex((t) => new RegExp(n.pattern.source, n.pattern.flags.replace('g', '')).test(t));
      if (i >= 0) problems.push(`${n.name} is readable at ${(i / FPS).toFixed(1)} s`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  g.pass = problems.length === 0;
  return g;
}
