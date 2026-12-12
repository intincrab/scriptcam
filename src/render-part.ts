import { readFile } from 'node:fs/promises';
import { setImmediate as nextTurn } from 'node:timers/promises';
import path from 'node:path';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { loadImage, type Image } from '@napi-rs/canvas';
import { Compositor } from './compose.ts';
import type { Look } from './look.ts';
import { pipeTo, write } from './proc.ts';
import { sceneFrame, type Scene } from './scene-frame.ts';
import type { Size } from './types.ts';

/** One stretch of the finished video, drawn and encoded on its own. */
export interface PartJob {
  outDir: string;
  scene: Scene;
  look: Look;
  viewport: Size;
  deviceScaleFactor: number;
  /** The background image file, when the look names one. */
  backdrop?: string;
  /** Ticks from (inclusive) to (exclusive). */
  from: number;
  to: number;
  fps: number;
  /** The MP4 to write. */
  file: string;
  /** Ticks that show a step's result: their frame is kept as that step's still. */
  stills: [tick: number, steps: number[]][];
  ffmpeg: string;
  /** Encoder threads for this part. */
  threads: number;
}

export interface PartResult {
  stills: [step: number, still: { jpeg: Buffer; outT: number }][];
}

/** x264 settings for every part: `veryfast` is about twice as fast as `medium` on screen footage, at no cost in size. */
export const X264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18'];

/** Draws ticks [from, to) and encodes them to `file`. */
export async function renderPart(job: PartJob): Promise<PartResult> {
  const { scene, look, fps } = job;
  const backdrop = job.backdrop ? await loadImage(job.backdrop) : undefined;
  const compositor = new Compositor(look, job.viewport, job.deviceScaleFactor, backdrop);
  const stillTicks = new Map(job.stills);
  const stills: PartResult['stills'] = [];
  const enc = pipeTo(job.ffmpeg, [
    '-y',
    '-loglevel', 'error',
    '-f', 'rawvideo',
    '-pix_fmt', 'rgba',
    '-s', `${look.size.width}x${look.size.height}`,
    '-framerate', String(fps),
    '-i', '-',
    '-vf', 'format=yuv420p',
    ...X264,
    '-threads', String(job.threads),
    job.file,
  ]);

  // Decode the next frame while this one is drawn and sent.
  const decode = (source: number): Promise<Image> =>
    readFile(path.join(job.outDir, scene.sources[source]!)).then((bytes) => loadImage(bytes));
  let loaded = -1;
  let image: Image | undefined;
  let next: { source: number; image: Promise<Image> } | undefined;
  const nextSource = (k: number): number | undefined => {
    const current = sceneFrame(scene, k).source;
    for (let j = k + 1; j < job.to; j++) {
      const s = scene.rows[j]![0];
      if (s !== current) return s;
    }
    return undefined;
  };
  try {
    for (let k = job.from; k < job.to; k++) {
      const f = sceneFrame(scene, k);
      if (f.source !== loaded || !image) {
        image = next?.source === f.source ? await next.image : await decode(f.source);
        loaded = f.source;
        const upcoming = nextSource(k);
        next = upcoming === undefined ? undefined : { source: upcoming, image: decode(upcoming) };
      }
      compositor.draw({ source: image, crop: f.crop, cursor: f.cursor, ripples: f.ripples, chip: f.chip, label: f.label });
      await write(enc.stdin, compositor.pixels());
      // Each frame's pixels and decoded images are native memory that is freed in finalizers,
      // which only run when the event loop turns. Without this, a part grows by 8 MB a frame
      // until it finishes (5 GB for 600 frames).
      await nextTurn();
      for (const n of stillTicks.get(k) ?? []) {
        stills.push([n, { jpeg: compositor.canvas.encodeSync('jpeg', 82), outT: Math.round((k * 1000) / fps) }]);
      }
    }
  } finally {
    enc.stdin.end();
  }
  await enc.done;
  return { stills };
}

if (!isMainThread && (workerData as { scriptcamPart?: PartJob } | null)?.scriptcamPart) {
  const job = (workerData as { scriptcamPart: PartJob }).scriptcamPart;
  // Stills are copied, not transferred: Skia's buffers can't move between threads, and there are few.
  renderPart(job)
    .then((result) => parentPort!.postMessage({ ok: true, result }))
    .catch((err: unknown) => parentPort!.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) }));
}
