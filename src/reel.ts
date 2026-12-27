import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, freemem } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { defaultJobs, takeName } from './ci.ts';
import { limiter } from './limit.ts';
import { resolveLook, windowRect, type LookOptions } from './look.ts';
import { FFMPEG_HINT, findFfmpeg } from './proc.ts';
import { loadTake, record } from './record.ts';
import { installSpecHooks } from './spec.ts';
import { renderClips, sceneJson, toGif, writeTexts } from './render.ts';
import { writeWalkthrough } from './walkthrough.ts';
import { addSoundtrack, type Chapter, type Cue } from './soundtrack.ts';
import type { Clip, StillRequest, TakeShot, TakeSource } from './render-part.ts';
import { buildScene } from './scene.ts';
import { contactSheet, pickSteps, writeSteps, type Issue, type StepRecord } from './steps.ts';
import type { Track } from './types.ts';

/** A take in a reel, trimmed or labelled. */
export interface ReelTake {
  /** The `.take.ts` file, relative to the reel file. */
  take: string;
  /**
   * Where the clip starts: ms of the take's finished video, or the label of a
   * `mark()` in it. Default the start.
   */
  from?: number | string;
  /** Where it ends: ms of the finished video, or a mark's label. Default the end. */
  to?: number | string;
  /** Shown in a pill above the window, such as "Admin". */
  label?: string;
  /** Overrides the reel's look for this clip (camera, cursor…); the size is the reel's. */
  look?: LookOptions;
}

/** A full-frame card with a title, on the reel's background. */
export interface ReelTitle {
  title: string;
  sub?: string;
  /** How long it stays up. Default 2000. */
  ms?: number;
}

/** Takes played at the same time, side by side, each from its own start. Lasts as long as the longest. */
export interface ReelSide {
  side: (string | ReelTake)[];
}

/** A crossfade into the next clip, instead of a cut. */
export interface ReelFade {
  fade: number;
}

export type ReelItem = string | ReelTake | ReelTitle | ReelSide | ReelFade;

export interface ReelConfig {
  /** Clips in order. Between two clips the video cuts, unless a `{ fade: ms }` sits between them. */
  clips: ReelItem[];
  /** The look of every clip and title card. Each take's own look fills in what this leaves out. */
  look?: LookOptions;
  /** Crossfade between every two clips, ms, where the reel doesn't say. Default 0: a cut. */
  fade?: number;
}

export interface Reel {
  reel: ReelConfig;
}

/** Declares a reel: takes, title cards and side-by-side clips joined into one video. */
export function defineReel(config: ReelConfig): Reel {
  return { reel: config };
}

export interface ReelOptions {
  /** A `.reel.ts` file whose default export is `defineReel(...)`. */
  script: string;
  /** Output folder: video.mp4, reel.json, and a folder per take. */
  outDir: string;
  fps?: number;
  gif?: boolean;
  /** Also write walkthrough.html: every step to click through, with the title cards between. */
  walkthrough?: boolean;
  headed?: boolean;
  /** Takes recorded at once. Default: from cores and free memory. */
  jobs?: number;
  /** Use a take's earlier recording in the out folder instead of filming it again. */
  reuse?: boolean;
  workers?: number;
}

export interface ReelClipInfo {
  kind: 'take' | 'side' | 'title';
  /** ms of the reel's video. */
  t: number;
  end: number;
  takes?: string[];
  /** For each take, the part of its recording the clip shows, recording ms. */
  spans?: { take: string; from: number; to: number }[];
  title?: string;
}

export interface ReelStep {
  take: string;
  n: number;
  label: string;
  /** ms of the reel's video when its result shows. */
  t: number;
  still: string;
}

export interface ReelResult {
  video: string;
  gif?: string;
  durationMs: number;
  frames: number;
  /** Takes filmed this run, and those reused from an earlier one. */
  recorded: string[];
  reused: string[];
  clips: ReelClipInfo[];
  steps: ReelStep[];
  issues: (Issue & { take: string })[];
  sheet: string;
  /** captions.srt, when a take spoke. */
  captions?: string;
  /** chapters.txt: the title cards, as YouTube reads them. */
  chapters?: string;
  /** walkthrough.html, with `walkthrough`. */
  walkthrough?: string;
}

const isTitle = (i: ReelItem): i is ReelTitle => typeof i === 'object' && 'title' in i;
const isSide = (i: ReelItem): i is ReelSide => typeof i === 'object' && 'side' in i;
const isFade = (i: ReelItem): i is ReelFade => typeof i === 'object' && 'fade' in i;
const asTake = (i: string | ReelTake): ReelTake => (typeof i === 'string' ? { take: i } : i);

export async function loadReel(script: string): Promise<ReelConfig> {
  installSpecHooks();
  const mod: { default?: unknown } = await import(pathToFileURL(path.resolve(script)).href);
  const reel = (mod.default as Partial<Reel> | undefined)?.reel;
  if (!reel || !Array.isArray(reel.clips)) throw new Error(`${script} must \`export default defineReel({ clips: [...] })\``);
  return reel;
}

/** Films every take a reel names, then joins them into one video with its cuts, fades and title cards. */
export async function recordReel(opts: ReelOptions): Promise<ReelResult> {
  const reelFile = path.resolve(opts.script);
  const reelDir = path.dirname(reelFile);
  const reel = await loadReel(reelFile);
  const outDir = path.resolve(opts.outDir);
  // `record x.take.ts` and `reel x.reel.ts` both default to out/x. The reel's video and step
  // sheet would land on top of that take's own, so refuse a folder holding a take's recording.
  if (existsSync(path.join(outDir, 'track.json'))) {
    throw new Error(`${opts.outDir} holds a take's recording (track.json), which this reel's video would replace: join the reel into another folder (--out), or rename the take or the reel`);
  }
  const fps = opts.fps ?? 60;
  const ffmpeg = (await findFfmpeg())?.bin;
  if (!ffmpeg) throw new Error(`FFmpeg was not found: ${FFMPEG_HINT}`);

  // Every take, once, however often the reel shows it.
  const scripts = new Map<string, string>(); // name → absolute script
  const shots = reel.clips.flatMap((i) => (isSide(i) ? i.side.map(asTake) : isTitle(i) || isFade(i) ? [] : [asTake(i)]));
  if (!reel.clips.some((i) => !isFade(i))) throw new Error('The reel has no clips');
  for (const s of shots) {
    const file = path.resolve(reelDir, s.take);
    const name = takeName(file);
    const known = scripts.get(name);
    if (known && known !== file) throw new Error(`Two takes are named ${name}: each take writes to <out>/<name>, so names must differ`);
    scripts.set(name, file);
  }

  // Record them side by side, like ci; a recording with the same script is kept with `reuse`.
  await mkdir(outDir, { recursive: true });
  const recorded: string[] = [];
  const reused: string[] = [];
  const slot = limiter(Math.max(1, opts.jobs ?? defaultJobs(availableParallelism(), freemem())));
  await Promise.all(
    [...scripts].map(([name, script]) =>
      slot(async () => {
        const dir = path.join(outDir, name);
        if (opts.reuse && (await recordedFrom(dir)) === script) {
          reused.push(name);
          return;
        }
        await record({ script, outDir: dir, fps, noVideo: true, headed: opts.headed ?? false });
        recorded.push(name);
      }),
    ),
  );

  // Plan each take's scene in the reel's look.
  const reelLook = absoluteBackground(reel.look, reelDir);
  const size = resolveLook(reelLook).size;
  const tracks = new Map<string, Track>();
  const takeLooks = new Map<string, LookOptions | undefined>();
  for (const [name, script] of scripts) {
    tracks.set(name, JSON.parse(await readFile(path.join(outDir, name, 'track.json'), 'utf8')) as Track);
    const own = await loadTake(script).then((t) => t.config.look);
    takeLooks.set(name, absoluteBackground(own, path.dirname(script)));
  }
  const shotFor = (s: ReelTake): TakeShot & { name: string; frames: number; span: { take: string; from: number; to: number } } => {
    const name = takeName(path.resolve(reelDir, s.take));
    const look = resolveLook({ ...takeLooks.get(name), ...reelLook, ...absoluteBackground(s.look, reelDir), size });
    const track = tracks.get(name)!;
    const { scene, timeline } = buildScene(track, look, fps);
    const at = (v: number | string | undefined, fallback: number): number => {
      if (v === undefined) return fallback;
      let ms: number;
      if (typeof v === 'number') ms = v;
      else {
        const mark = track.events.find((e) => e.kind === 'mark' && e.label === v);
        if (!mark) throw new Error(`${name} has no mark("${v}")`);
        ms = timeline.toOutput(mark.t);
      }
      return Math.max(0, Math.min(scene.frames, Math.round((ms / 1000) * fps)));
    };
    const from = at(s.from, 0);
    const to = at(s.to, scene.frames);
    if (to <= from) throw new Error(`${name}: the clip from ${String(s.from ?? 0)} to ${String(s.to ?? 'the end')} is empty`);
    const take: TakeSource = {
      outDir: path.join(outDir, name),
      scene,
      look,
      viewport: track.viewport,
      deviceScaleFactor: track.deviceScaleFactor,
      ...(typeof look.background === 'string' ? { backdrop: look.background } : {}),
    };
    const src = (k: number) => Math.round(timeline.toSource((k * 1000) / fps));
    return { name, take, from, frames: to - from, span: { take: name, from: src(from), to: src(to) }, ...(s.label ? { label: s.label } : {}) };
  };

  // Lay the clips out on the reel's timeline; a fade overlaps a clip with the one before.
  const clips: Clip[] = [];
  const names: string[][] = [];
  const spans: { take: string; from: number; to: number }[][] = [];
  const stills: StillRequest[] = [];
  // Every place each take is shown: a take trimmed into several clips appears more than once.
  const shown = new Map<string, { name: string; take: TakeSource; clip: number; shot: number; from: number; frames: number }[]>();
  let end = 0;
  let fadeMs: number | undefined;
  const titleLook = resolveLook({ ...reelLook, size });
  for (const item of reel.clips) {
    if (isFade(item)) {
      fadeMs = item.fade;
      continue;
    }
    let clip: Clip;
    let members: ReturnType<typeof shotFor>[] = [];
    if (isTitle(item)) {
      const frames = Math.max(1, Math.round(((item.ms ?? 2000) / 1000) * fps));
      clip = {
        kind: 'title',
        start: 0,
        frames,
        title: item.title,
        ...(item.sub ? { sub: item.sub } : {}),
        look: titleLook,
        ...(typeof titleLook.background === 'string' ? { backdrop: titleLook.background } : {}),
      };
    } else if (isSide(item)) {
      if (item.side.length < 2) throw new Error('A side-by-side clip needs two takes or more');
      members = item.side.map((s) => shotFor(asTake(s)));
      clip = {
        kind: 'side',
        start: 0,
        frames: Math.max(...members.map((m) => m.frames)),
        shots: members.map(({ take, from, label }) => ({ take, from, ...(label ? { label } : {}) })),
      };
    } else {
      members = [shotFor(asTake(item))];
      const { take, from, label, frames } = members[0]!;
      clip = { kind: 'take', start: 0, frames, take, from, ...(label ? { label } : {}) };
    }
    const prev = clips.at(-1);
    const want = fadeMs ?? reel.fade ?? 0;
    // A fade is at most half of either clip.
    const overlap = prev ? Math.min(Math.round((want / 1000) * fps), Math.floor(prev.frames / 2), Math.floor(clip.frames / 2)) : 0;
    clip.start = end - overlap;
    end = clip.start + clip.frames;
    fadeMs = undefined;
    const i = clips.push(clip) - 1;
    names.push(members.map((m) => m.name));
    spans.push(members.map((m) => m.span));
    for (const [j, m] of members.entries()) {
      shown.set(m.name, [...(shown.get(m.name) ?? []), { name: m.name, take: m.take, clip: i, shot: j, from: m.from, frames: m.frames }]);
    }
  }

  // A still for each step of a take, from the first clip that shows it, drawn as the take looks alone.
  const keep = new Map<string, number[]>();
  for (const [name, places] of shown) {
    const ns: number[] = [];
    for (const s of places) {
      const c = clips[s.clip]!;
      for (const st of s.take.scene.steps) {
        const k = Math.round((st.outT / 1000) * fps);
        if (ns.includes(st.n) || k < s.from || k >= s.from + s.frames) continue; // shown already, or trimmed out
        stills.push({ tick: c.start + k - s.from, key: `${name}:${st.n}`, clip: s.clip, shot: s.shot });
        ns.push(st.n);
      }
    }
    keep.set(name, ns);
  }

  const video = path.join(outDir, 'video.mp4');
  const got = await renderClips({ clips, size, fps, stills, video, ffmpeg, ...(opts.workers ? { workers: opts.workers } : {}) });

  // Each place a take is shown plays the lines it spoke there; title cards are the chapters.
  const ms = (k: number) => Math.round((k * 1000) / fps);
  const cues: Cue[] = [];
  const captions: { t: number; end: number; text: string }[] = [];
  for (const places of shown.values()) {
    for (const s of places) {
      const from = ms(s.from);
      const to = ms(s.from + s.frames);
      const start = ms(clips[s.clip]!.start);
      for (const v of s.take.scene.voice ?? []) {
        const a = Math.max(v.t, from);
        const b = Math.min(v.end, to);
        if (b > a) cues.push({ file: path.join(s.take.outDir, v.file), at: start + a - from, from: a - v.t, ms: b - a });
      }
      for (const c of s.take.scene.captions ?? []) {
        const a = Math.max(c.t, from);
        const b = Math.min(c.end, to);
        if (b > a) captions.push({ t: start + a - from, end: start + b - from, text: c.text });
      }
    }
  }
  captions.sort((a, b) => a.t - b.t);
  const chapters: Chapter[] = clips.flatMap((c) => (c.kind === 'title' ? [{ t: ms(c.start), title: c.title }] : []));
  await addSoundtrack(ffmpeg, video, ms(end), cues, chapters);
  const texts = await writeTexts(outDir, captions, chapters);

  // Each take's steps go in its own folder, as `record` writes them; reel.json lists them all on the reel's clock.
  const steps: ReelStep[] = [];
  const issues: (Issue & { take: string })[] = [];
  const sheetSteps: StepRecord[] = [];
  for (const s of [...shown.values()].map((places) => places[0]!)) {
    const track = tracks.get(s.name)!;
    const dir = path.join(outDir, s.name);
    const ns = new Set(keep.get(s.name));
    const own = new Map([...got].flatMap(([key, still]) => (key.startsWith(`${s.name}:`) ? [[Number(key.slice(s.name.length + 1)), still]] : [])));
    await rm(path.join(dir, 'steps'), { recursive: true, force: true });
    await writeFile(path.join(dir, 'scene.json'), sceneJson(s.take.scene));
    const report = await writeSteps({
      outDir: dir,
      track,
      steps: pickSteps(track.events, track.durationMs).filter((st) => ns.has(st.n)),
      stills: own,
      window: windowRect(s.take.look, track.viewport),
    });
    for (const r of report.steps) {
      steps.push({ take: s.name, n: r.n, label: r.label, t: r.outT, still: `${s.name}/${r.still}` });
      sheetSteps.push({ ...r, n: sheetSteps.length + 1, still: `${s.name}/${r.still}`, mark: s.name });
    }
    for (const issue of report.issues) issues.push({ ...issue, take: s.name });
  }
  steps.sort((a, b) => a.t - b.t);
  sheetSteps.sort((a, b) => a.outT - b.outT).forEach((s, i) => (s.n = i + 1));
  const sheet = 'sheet.jpg';
  await writeFile(path.join(outDir, sheet), await contactSheet(sheetSteps, outDir, undefined, new Set()));

  let gif: string | undefined;
  if (opts.gif) {
    gif = path.join(outDir, 'video.gif');
    await toGif(ffmpeg, video, gif, 800, 15);
  }

  const frames = end;
  const info: ReelClipInfo[] = clips.map((c, i) => ({
    kind: c.kind,
    t: ms(c.start),
    end: ms(c.start + c.frames),
    ...(names[i]!.length ? { takes: names[i], spans: spans[i] } : {}),
    ...(c.kind === 'title' ? { title: c.title } : {}),
  }));
  const result: ReelResult = {
    video,
    ...(gif ? { gif } : {}),
    durationMs: ms(frames),
    frames,
    recorded,
    reused,
    clips: info,
    steps,
    issues,
    sheet: path.join(outDir, sheet),
    ...(texts.captions ? { captions: texts.captions } : {}),
    ...(texts.chapterFile ? { chapters: texts.chapterFile } : {}),
  };
  await writeFile(
    path.join(outDir, 'reel.json'),
    JSON.stringify(
      {
        version: 1,
        script: path.relative(outDir, reelFile),
        file: 'video.mp4',
        fps,
        size,
        durationMs: result.durationMs,
        clips: info,
        steps,
        issues,
        sheet,
      },
      null,
      2,
    ) + '\n',
  );
  await rm(path.join(outDir, 'walkthrough.html'), { force: true });
  if (opts.walkthrough) {
    // reel.json, just written, says which steps the reel shows and when.
    const walk = await writeWalkthrough({ outDir, ...(reel.look ? { look: reelLook } : {}) });
    result.walkthrough = walk.file;
  }
  return result;
}

/** The script an earlier recording in `dir` came from, if there is one. */
async function recordedFrom(dir: string): Promise<string | undefined> {
  const file = path.join(dir, 'track.json');
  if (!existsSync(file)) return undefined;
  const track = JSON.parse(await readFile(file, 'utf8')) as Track;
  return path.resolve(dir, track.script);
}

/** A look whose background image, if any, is an absolute path, so looks from different folders can mix. */
function absoluteBackground(look: LookOptions | undefined, dir: string): LookOptions | undefined {
  if (!look || typeof look.background !== 'string') return look;
  return { ...look, background: path.resolve(dir, look.background) };
}
