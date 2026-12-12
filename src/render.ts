import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadImage, type Image } from '@napi-rs/canvas';
import { followCamera, planCamera, type CameraKey } from './camera.ts';
import { chipText, Compositor } from './compose.ts';
import { CursorPath, cursorAt } from './cursor.ts';
import { resolveLook, windowRect, type LookOptions } from './look.ts';
import { pipeTo, run, write } from './proc.ts';
import { pickSteps, writeSteps, type StepsReport } from './steps.ts';
import { Timeline } from './timeline.ts';
import type { Track, TrackEvent } from './types.ts';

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
  ffmpeg?: string;
}

export interface RenderResult {
  video: string;
  gif?: string;
  durationMs: number;
  frames: number;
  steps?: StepsReport;
}

/** How long a shortcut chip stays up, ms. */
const CHIP_MS = 1100;
/** How long the camera takes to settle after a key, ms: counts as activity, so it isn't sped up. */
const SETTLE_MS = 800;

/** Turns a recording into the finished video: zoom, cursor, framing, faster pauses. */
export async function render(opts: RenderOptions): Promise<RenderResult> {
  const outDir = path.resolve(opts.outDir);
  const trackFile = path.join(outDir, 'track.json');
  const track = JSON.parse(await readFile(trackFile, 'utf8')) as Track;
  if (track.frames.length === 0) throw new Error(`${trackFile} has no frames`);
  const look = resolveLook(opts.look);
  const fps = opts.fps ?? 60;
  const { viewport } = track;

  const keys: CameraKey[] =
    look.camera === false
      ? [{ t: 0, view: { x: viewport.width / 2, y: viewport.height / 2, zoom: 1 }, reason: 'overview' }]
      : planCamera(track.events, viewport, look.camera);
  const timeline =
    look.speedUpIdle === false
      ? Timeline.identity(track.durationMs)
      : Timeline.compressIdle(track.durationMs, activity(track.events, keys), look.speedUpIdle);

  // The spring runs in output time so camera moves keep their speed in sped-up stretches.
  const ticks = Math.max(1, Math.round((timeline.duration / 1000) * fps));
  const outTimes = Array.from({ length: ticks }, (_, k) => (k * 1000) / fps);
  const outKeys = keys.map((k) => ({ ...k, t: timeline.toOutput(k.t) }));
  const views = followCamera(outKeys, viewport, outTimes);
  const cursorPath = new CursorPath(track.cursor, viewport);
  const chips = look.keys ? track.events.filter((e): e is Extract<TrackEvent, { kind: 'key' }> => e.kind === 'key') : [];

  // The tick that shows each step's result, so its still comes straight from the finished video.
  const steps = opts.steps === false ? [] : pickSteps(track.events, track.durationMs);
  const stillTicks = new Map<number, number[]>();
  for (const st of steps) {
    const k = Math.min(ticks - 1, Math.round((timeline.toOutput(st.at) / 1000) * fps));
    stillTicks.set(k, [...(stillTicks.get(k) ?? []), st.n]);
  }
  const stills = new Map<number, { jpeg: Buffer; outT: number }>();

  const file = opts.file ?? 'video.mp4';
  const video = path.join(outDir, file);
  const compositor = new Compositor(look, viewport, track.deviceScaleFactor);
  const ffmpeg = opts.ffmpeg ?? 'ffmpeg';
  const enc = pipeTo(ffmpeg, [
    '-y',
    '-loglevel', 'error',
    '-f', 'rawvideo',
    '-pix_fmt', 'rgba',
    '-s', `${look.size.width}x${look.size.height}`,
    '-framerate', String(fps),
    '-i', '-',
    '-vf', 'format=yuv420p',
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '18',
    '-movflags', '+faststart',
    video,
  ]);

  let frameIndex = 0;
  let loadedIndex = -1;
  let image: Image | undefined;
  try {
    for (let k = 0; k < ticks; k++) {
      const src = timeline.toSource(outTimes[k]!);
      while (frameIndex + 1 < track.frames.length && track.frames[frameIndex + 1]!.t <= src) frameIndex++;
      if (frameIndex !== loadedIndex || !image) {
        image = await loadImage(await readFile(path.join(outDir, track.frames[frameIndex]!.file)));
        loadedIndex = frameIndex;
      }
      const { cursor, ripples } = look.cursor
        ? cursorAt(cursorPath, track.events, src)
        : { cursor: undefined, ripples: [] };
      const chip = chipAt(chips, src);
      compositor.draw({ source: image, view: views[k]!, cursor, ripples, chip });
      await write(enc.stdin, compositor.pixels());
      for (const n of stillTicks.get(k) ?? []) {
        stills.set(n, { jpeg: compositor.canvas.encodeSync('jpeg', 82), outT: Math.round(outTimes[k]!) });
      }
    }
  } finally {
    enc.stdin.end();
  }
  await enc.done;

  let gif: string | undefined;
  if (opts.gif) {
    const g = typeof opts.gif === 'object' ? opts.gif : {};
    gif = path.join(outDir, file.replace(/\.mp4$/, '') + '.gif');
    await toGif(ffmpeg, video, gif, g.width ?? 800, g.fps ?? 15);
  }

  const durationMs = Math.round((ticks * 1000) / fps);
  track.render = {
    file,
    ...(gif ? { gif: path.basename(gif) } : {}),
    size: look.size,
    fps,
    durationMs,
    window: windowRect(look, viewport),
    camera: keys.map((k) => ({ t: k.t, ...k.view, reason: k.reason })),
    timeline: timeline.segments,
  };
  await writeFile(trackFile, JSON.stringify(track, null, 2) + '\n');
  await rm(path.join(outDir, 'steps'), { recursive: true, force: true });
  const report = opts.steps === false ? undefined : await writeSteps({ outDir, track, steps, stills });
  return { video, ...(gif ? { gif } : {}), durationMs, frames: ticks, ...(report ? { steps: report } : {}) };
}

/** Spans worth watching at normal speed: every action, and the camera settling after each key. */
function activity(events: TrackEvent[], keys: CameraKey[]): [number, number][] {
  const spans: [number, number][] = [];
  for (const e of events) {
    const end = 'end' in e ? e.end : e.t;
    spans.push([e.t, end]);
  }
  for (const k of keys.slice(1)) spans.push([k.t, k.t + SETTLE_MS]);
  return spans;
}

function chipAt(chips: Extract<TrackEvent, { kind: 'key' }>[], t: number): { text: string; alpha: number } | undefined {
  // The latest chip still showing wins.
  for (let i = chips.length - 1; i >= 0; i--) {
    const c = chips[i]!;
    const age = t - c.t;
    if (age < 0) continue;
    if (age > CHIP_MS) return undefined;
    const fadeIn = Math.min(1, age / 120);
    const fadeOut = Math.min(1, (CHIP_MS - age) / 250);
    return { text: chipText(c.key), alpha: Math.min(fadeIn, fadeOut) };
  }
  return undefined;
}


/** GIFs need their own palette to look decent: build one from the video, then map to it. */
async function toGif(bin: string, video: string, gif: string, width: number, fps: number): Promise<void> {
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
