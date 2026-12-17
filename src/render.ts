import { access, mkdir, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, freemem } from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { editLook, readRecording } from './edits.ts';
import { resolveLook, type LookOptions } from './look.ts';
import { ffmpegBin, run } from './proc.ts';
import { renderPart, type Clip, type PartJob, type PartResult, type StillRequest, type TakeSource } from './render-part.ts';
import { buildScene } from './scene.ts';
import type { Scene } from './scene-frame.ts';
import { addSoundtrack, toSrt, toYouTube, type Chapter } from './soundtrack.ts';
import { cropSteps, pickSteps, writeSteps, type StepsReport } from './steps.ts';
import { writeWalkthrough } from './walkthrough.ts';
import type { Size } from './types.ts';

export interface RenderOptions {
  /** A folder written by `record`, holding track.json and frames/. */
  outDir: string;
  look?: LookOptions;
  /** Default 60. */
  fps?: number;
  /** Also write a GIF (two-pass palette), at this width. */
  gif?: boolean | { width?: number; fps?: number };
  /** File name of the MP4. Default video.mp4. */
  file?: string;
  /** Write steps/ (a still and a crop per step, a contact sheet) and steps.json. Default true. */
  steps?: boolean;
  /** Also write walkthrough.html: a click-through of every step. Needs `steps`. */
  walkthrough?: boolean;
  /** Worker threads that draw and encode parts of the video at once. Default: from cores and free memory, one for short videos. */
  workers?: number;
  ffmpeg?: string;
}

export interface RenderResult {
  video: string;
  gif?: string;
  durationMs: number;
  frames: number;
  steps?: StepsReport;
  /** captions.srt, when the take spoke. */
  captions?: string;
  /** chapters.txt, from the take's marks, as YouTube reads them. */
  chapters?: string;
  /** walkthrough.html, with `walkthrough`. */
  walkthrough?: string;
}

/** Turns a recording into the finished video: zoom, cursor, framing, faster pauses. */
export async function render(opts: RenderOptions): Promise<RenderResult> {
  const outDir = path.resolve(opts.outDir);
  const trackFile = path.join(outDir, 'track.json');
  // edits.json, from `scriptcam edit`, changes the recording and the look without filming again.
  const { track, edits } = await readRecording(outDir);
  if (track.frames.length === 0) throw new Error(`${trackFile} has no frames`);
  const look = resolveLook(editLook(opts.look, edits?.look));
  const fps = opts.fps ?? 60;
  const { scene, timeline, keys } = buildScene(track, look, fps);
  const ticks = scene.frames;

  // The tick that shows each step's result, so its still comes straight from the finished video.
  const steps = opts.steps === false ? [] : pickSteps(track.events, track.durationMs);
  const stills: StillRequest[] = scene.steps.map((st) => ({
    tick: Math.min(ticks - 1, Math.round((st.outT / 1000) * fps)),
    key: String(st.n),
    clip: 0,
    shot: 0,
  }));

  const file = opts.file ?? 'video.mp4';
  const video = path.join(outDir, file);
  // An image background is named relative to the take script, which sits relative to the out folder.
  const backdrop =
    typeof look.background === 'string'
      ? path.resolve(path.dirname(path.resolve(outDir, track.script)), look.background)
      : undefined;
  const ffmpeg = opts.ffmpeg ?? (await ffmpegBin());
  const take: TakeSource = {
    outDir,
    scene,
    look,
    viewport: track.viewport,
    deviceScaleFactor: track.deviceScaleFactor,
    ...(backdrop ? { backdrop } : {}),
  };
  const run = startClips({
    clips: [{ kind: 'take', start: 0, frames: ticks, take, from: 0 }],
    size: look.size,
    fps,
    stills,
    video,
    ffmpeg,
    ...(opts.workers ? { workers: opts.workers } : {}),
  });
  // The steps' crops come from the recording, not the video: they are made once the first
  // part is drawn and cores come free. Awaited by writeSteps; until then a failure isn't unhandled.
  const crops = opts.steps === false ? undefined : run.firstPart.then(() => cropSteps(outDir, track, steps));
  crops?.catch(() => {});
  const got = await run.stills;
  const byStep = new Map([...got].map(([key, still]) => [Number(key), still]));

  // The spoken lines as the audio track, the marks as chapters.
  const chapters: Chapter[] = track.events.flatMap((e) =>
    e.kind === 'mark' ? [{ t: Math.round(timeline.toOutput(Math.min(e.t, track.durationMs))), title: e.label }] : [],
  );
  const cues = (scene.voice ?? []).map((v) => ({ file: path.join(outDir, v.file), at: v.t, ms: v.end - v.t }));
  const g = typeof opts.gif === 'object' ? opts.gif : {};
  const gif = opts.gif ? path.join(outDir, file.replace(/\.mp4$/, '') + '.gif') : undefined;
  // The parts are joined, and the sound and GIF made, while the steps are written.
  const finishing = run.done.then(async () => {
    await addSoundtrack(ffmpeg, video, scene.durationMs, cues, chapters);
    if (gif) await toGif(ffmpeg, video, gif, g.width ?? 800, g.fps ?? 15);
  });
  finishing.catch(() => {});
  const { captions, chapterFile } = await writeTexts(outDir, scene.captions ?? [], chapters);

  const durationMs = scene.durationMs;
  track.render = {
    file,
    ...(gif ? { gif: path.basename(gif) } : {}),
    size: look.size,
    fps,
    durationMs,
    window: scene.window,
    camera: keys.map((k) => ({ t: k.t, ...k.view, reason: k.reason })),
    timeline: timeline.segments,
  };
  await writeFile(trackFile, JSON.stringify(track, null, 2) + '\n');
  // Rows one per line: readable in a diff, and far smaller than pretty-printing every number.
  await writeFile(path.join(outDir, 'scene.json'), sceneJson(scene));
  await rm(path.join(outDir, 'steps'), { recursive: true, force: true });
  const written = opts.steps === false ? undefined : writeSteps({ outDir, track, steps, stills: byStep, ...(crops ? { crops } : {}) });
  // Both finish before either's error is thrown: nothing is left writing into the folder.
  const [video_, steps_] = await Promise.allSettled([finishing, written]);
  if (video_.status === 'rejected') throw video_.reason;
  if (steps_.status === 'rejected') throw steps_.reason;
  const report = steps_.value;
  await rm(path.join(outDir, 'walkthrough.html'), { force: true });
  const walk = opts.walkthrough && report ? await writeWalkthrough({ outDir, ...(opts.look ? { look: opts.look } : {}) }) : undefined;
  return {
    video,
    ...(gif ? { gif } : {}),
    durationMs,
    frames: ticks,
    ...(report ? { steps: report } : {}),
    ...(captions ? { captions } : {}),
    ...(chapterFile ? { chapters: chapterFile } : {}),
    ...(walk ? { walkthrough: walk.file } : {}),
  };
}

/** Writes captions.srt and chapters.txt, and removes ones an earlier render left when there are none. */
export async function writeTexts(
  dir: string,
  captions: { t: number; end: number; text: string }[],
  chapters: Chapter[],
): Promise<{ captions?: string; chapterFile?: string }> {
  const srt = path.join(dir, 'captions.srt');
  const txt = path.join(dir, 'chapters.txt');
  await rm(srt, { force: true });
  await rm(txt, { force: true });
  if (captions.length) await writeFile(srt, toSrt(captions));
  if (chapters.length) await writeFile(txt, toYouTube(chapters));
  return { ...(captions.length ? { captions: srt } : {}), ...(chapters.length ? { chapterFile: txt } : {}) };
}

/** Draws and encodes clips into one MP4, in parallel parts. */
export interface ClipsJob {
  clips: Clip[];
  size: Size;
  fps: number;
  stills: StillRequest[];
  /** The MP4 to write. */
  video: string;
  ffmpeg: string;
  /** Worker threads. Default: from cores and free memory, one for short videos. */
  workers?: number;
}

type Stills = Map<string, { jpeg: Buffer; outT: number }>;

/** A render of clips under way, as `startClips` reports it. */
export interface ClipsRun {
  /** Settles when the first part is drawn: from then on, cores start to come free. */
  firstPart: Promise<void>;
  /** The stills asked for, by key, once every part is drawn; the parts may still be joining. */
  stills: Promise<Stills>;
  /** Settles when the MP4 is written, with the stills. */
  done: Promise<Stills>;
}

/**
 * Cuts the video into parts, draws and encodes each in its own worker, then joins
 * them without re-encoding. Short videos are one part: a worker costs more than it saves.
 * Returns the stills asked for, by key.
 */
export function renderClips(job: ClipsJob): Promise<Stills> {
  return startClips(job).done;
}

/** `renderClips`, reporting when the first part and all of them are drawn, so other work can use the cores that come free. */
export function startClips(job: ClipsJob): ClipsRun {
  let firstDrawn = () => {};
  const firstPart = new Promise<void>((resolve) => (firstDrawn = resolve));
  let allDrawn: (s: Stills) => void = () => {};
  let failed: (err: unknown) => void = () => {};
  const stills = new Promise<Stills>((resolve, reject) => ((allDrawn = resolve), (failed = reject)));
  // Only awaited by those who want them; a failure reaches `done` either way.
  stills.catch(() => {});
  const done = clips(job, firstDrawn, allDrawn);
  done.catch(failed);
  return { firstPart, stills, done };
}

async function clips(job: ClipsJob, onFirstPart: () => void, onDrawn: (stills: Stills) => void): Promise<Stills> {
  const ticks = Math.max(0, ...job.clips.map((c) => c.start + c.frames));
  for (const b of new Set(job.clips.flatMap(backdrops))) {
    await access(b).catch((err: Error) => {
      throw new Error(`Couldn't load the background image ${b}: ${err.message}`);
    });
  }
  const cores = availableParallelism();
  // A count asked for is kept (one frame a part at most); the default leaves short videos whole.
  const count = Math.max(
    1,
    job.workers ? Math.min(job.workers, ticks) : Math.min(defaultWorkers(cores, freemem()), Math.floor(ticks / MIN_PART_TICKS) || 1),
  );
  const threads = Math.max(1, Math.floor(cores / count));
  const partDir = path.join(path.dirname(job.video), `.render-${path.basename(job.video)}`);
  await rm(partDir, { recursive: true, force: true });
  await mkdir(partDir, { recursive: true });
  const parts: PartJob[] = [];
  for (let i = 0; i < count; i++) {
    const from = Math.round((ticks * i) / count);
    const to = Math.round((ticks * (i + 1)) / count);
    parts.push({
      // Each part gets only the clips it shows: a scene holds a row per frame.
      clips: job.clips.map((c) => (c.start < to && c.start + c.frames > from ? c : null)),
      size: job.size,
      from,
      to,
      fps: job.fps,
      file: path.join(partDir, `part-${String(i).padStart(3, '0')}.mp4`),
      stills: job.stills.filter((r) => r.tick >= from && r.tick < to),
      ffmpeg: job.ffmpeg,
      threads,
    });
  }
  const stills: Stills = new Map();
  const workers = new Set<Worker>();
  try {
    const draw = (part: PartJob) => (count === 1 ? renderPart(part) : inWorker(part, workers)).then((r) => (onFirstPart(), r));
    const results = await Promise.all(parts.map(draw)).catch(
      async (err: unknown) => {
        // One part failed: the rest would go on rendering into a folder about to be deleted.
        await Promise.all([...workers].map((w) => w.terminate()));
        throw err;
      },
    );
    for (const r of results) for (const [key, still] of r.stills) stills.set(key, still);
    onDrawn(stills);
    const { ffmpeg, video } = job;
    if (count === 1) {
      await run(ffmpeg, ['-y', '-loglevel', 'error', '-i', parts[0]!.file, '-c', 'copy', '-movflags', '+faststart', video]);
    } else {
      const list = path.join(partDir, 'parts.txt');
      // Each part's exact length: without it, concat starts a part where the one before
      // ends by its MP4 duration, which is kept in whole milliseconds. A part of 38 frames
      // at 60 fps (633.3 ms) then puts every later frame a third of a millisecond early.
      const lines = parts.map((j) => `file '${path.basename(j.file)}'\nduration ${((j.to - j.from) / j.fps).toFixed(6)}`);
      await writeFile(list, lines.join('\n') + '\n');
      await run(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', video]);
    }
  } finally {
    await rm(partDir, { recursive: true, force: true });
  }
  return stills;
}

function backdrops(c: Clip): string[] {
  if (c.kind === 'title') return c.backdrop ? [c.backdrop] : [];
  const shots = c.kind === 'side' ? c.shots : [c];
  return shots.flatMap((s) => (s.take.backdrop ? [s.take.backdrop] : []));
}

/** A part shorter than this many frames isn't worth a worker of its own. */
const MIN_PART_TICKS = 120;

/** What one render worker holds at its peak (images, canvases, its own heap), bytes. */
const WORKER_BYTES = 250 * 1024 * 1024;

/**
 * About one worker per 2.5 cores: each also feeds an x264 encoder, and past that the
 * CPU is full (on a 10-core Mac, 4 workers render as fast as 8 at 1 GB less memory).
 * Never more than free memory allows, so several renders at once don't swap.
 */
export const defaultWorkers = (cores: number, freeBytes: number) =>
  Math.max(1, Math.min(6, Math.round(cores / 2.5), Math.floor((freeBytes - 512 * 1024 * 1024) / WORKER_BYTES)));

/** The worker's module: render-part.ts from source, render-part.js once built. */
const PART_URL = new URL(`./render-part${path.extname(new URL(import.meta.url).pathname)}`, import.meta.url);

/** Runs one part in a worker thread, listed in `running` until it stops. */
function inWorker(job: PartJob, running: Set<Worker>): Promise<PartResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(PART_URL, { workerData: { scriptcamPart: job } });
    running.add(worker);
    worker.once('exit', () => running.delete(worker));
    let settled = false;
    worker.once('message', (msg: { ok: true; result: PartResult } | { ok: false; error: string }) => {
      settled = true;
      if (msg.ok) {
        // Buffers arrive as plain Uint8Arrays.
        resolve({ stills: msg.result.stills.map(([key, s]) => [key, { ...s, jpeg: Buffer.from(s.jpeg) }]) });
      } else reject(new Error(msg.error));
      void worker.terminate();
    });
    worker.once('error', (err) => !settled && reject(err));
    worker.once('exit', (code) => !settled && reject(new Error(`A render worker stopped with code ${code}`)));
  });
}

/** GIFs need their own palette to look decent: build one from the video, then map to it. */
export async function toGif(bin: string, video: string, gif: string, width: number, fps: number): Promise<void> {
  const palette = gif.replace(/\.gif$/, '.palette.png');
  const filters = `fps=${fps},scale=${width}:-1:flags=lanczos`;
  await run(bin, ['-y', '-loglevel', 'error', '-i', video, '-vf', `${filters},palettegen=stats_mode=diff`, palette]);
  await run(bin, [
    '-y', '-loglevel', 'error', '-i', video, '-i', palette,
    '-lavfi', `${filters}[x];[x][1:v]paletteuse=dither=sierra2_4a:diff_mode=rectangle`,
    gif,
  ]);
  await rm(palette, { force: true });
}

/** JSON with each frame row on one line. */
export function sceneJson(scene: Scene): string {
  const { rows, ...rest } = scene;
  const head = JSON.stringify({ ...rest, rows: [] }, null, 2);
  const body = rows.map((r) => '    ' + JSON.stringify(r)).join(',\n');
  return head.replace('"rows": []', `"rows": [\n${body}\n  ]`) + '\n';
}
