import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadImage, type Image } from '@napi-rs/canvas';
import { Compositor } from './compose.ts';
import { resolveLook, type LookOptions } from './look.ts';
import { pipeTo, run, write } from './proc.ts';
import { buildScene } from './scene.ts';
import { sceneFrame, type Scene } from './scene-frame.ts';
import { pickSteps, writeSteps, type StepsReport } from './steps.ts';
import type { Track } from './types.ts';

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

/** Turns a recording into the finished video: zoom, cursor, framing, faster pauses. */
export async function render(opts: RenderOptions): Promise<RenderResult> {
  const outDir = path.resolve(opts.outDir);
  const trackFile = path.join(outDir, 'track.json');
  const track = JSON.parse(await readFile(trackFile, 'utf8')) as Track;
  if (track.frames.length === 0) throw new Error(`${trackFile} has no frames`);
  const look = resolveLook(opts.look);
  const fps = opts.fps ?? 60;
  const { scene, timeline, keys } = buildScene(track, look, fps);
  const ticks = scene.frames;

  // The tick that shows each step's result, so its still comes straight from the finished video.
  const steps = opts.steps === false ? [] : pickSteps(track.events, track.durationMs);
  const stillTicks = new Map<number, number[]>();
  for (const st of scene.steps) {
    const k = Math.round((st.outT / 1000) * fps);
    stillTicks.set(k, [...(stillTicks.get(k) ?? []), st.n]);
  }
  const stills = new Map<number, { jpeg: Buffer; outT: number }>();

  const file = opts.file ?? 'video.mp4';
  const video = path.join(outDir, file);
  // An image background is named relative to the take script, which sits relative to the out folder.
  const backdrop =
    typeof look.background === 'string'
      ? await loadImage(path.resolve(path.dirname(path.resolve(outDir, track.script)), look.background)).catch((err: Error) => {
          throw new Error(`Couldn't load the background image ${look.background}: ${err.message}`);
        })
      : undefined;
  const compositor = new Compositor(look, track.viewport, track.deviceScaleFactor, backdrop);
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

  let loaded = -1;
  let image: Image | undefined;
  try {
    for (let k = 0; k < ticks; k++) {
      const f = sceneFrame(scene, k);
      if (f.source !== loaded || !image) {
        image = await loadImage(await readFile(path.join(outDir, scene.sources[f.source]!)));
        loaded = f.source;
      }
      compositor.draw({ source: image, crop: f.crop, cursor: f.cursor, ripples: f.ripples, chip: f.chip });
      await write(enc.stdin, compositor.pixels());
      for (const n of stillTicks.get(k) ?? []) {
        stills.set(n, { jpeg: compositor.canvas.encodeSync('jpeg', 82), outT: Math.round((k * 1000) / fps) });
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
  const report = opts.steps === false ? undefined : await writeSteps({ outDir, track, steps, stills });
  return { video, ...(gif ? { gif } : {}), durationMs, frames: ticks, ...(report ? { steps: report } : {}) };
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

/** JSON with each frame row on one line. */
export function sceneJson(scene: Scene): string {
  const { rows, ...rest } = scene;
  const head = JSON.stringify({ ...rest, rows: [] }, null, 2);
  const body = rows.map((r) => '    ' + JSON.stringify(r)).join(',\n');
  return head.replace('"rows": []', `"rows": [\n${body}\n  ]`) + '\n';
}
