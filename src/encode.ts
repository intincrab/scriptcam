import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeTo, write } from './proc.ts';
import type { FrameRef } from './types.ts';

/**
 * For each tick of a constant frame rate, the index of the captured frame on
 * screen at that moment: the latest one that had arrived. Chrome only sends a
 * frame when the page repaints, so a still page holds its last frame.
 */
export function resample(frames: FrameRef[], durationMs: number, fps: number): number[] {
  const ticks = Math.max(1, Math.round((durationMs / 1000) * fps));
  const out: number[] = [];
  let i = 0;
  for (let k = 0; k < ticks; k++) {
    const t = (k * 1000) / fps;
    while (i + 1 < frames.length && frames[i + 1]!.t <= t) i++;
    out.push(i);
  }
  return out;
}

/** Writes the unedited screen as a constant-frame-rate H.264 MP4, as long as the recording to within one frame. */
export async function encodeFrames(opts: {
  outDir: string;
  frames: FrameRef[];
  durationMs: number;
  fps: number;
  file: string;
  ffmpeg?: string;
}): Promise<void> {
  const { outDir, frames, durationMs, fps } = opts;
  if (frames.length === 0) throw new Error('No frames were captured');
  const order = resample(frames, durationMs, fps);
  const enc = pipeTo(opts.ffmpeg ?? 'ffmpeg', [
    '-y',
    '-loglevel', 'error',
    '-f', 'image2pipe',
    '-c:v', 'mjpeg',
    '-framerate', String(fps),
    '-i', '-',
    '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p',
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '18',
    '-r', String(fps),
    '-movflags', '+faststart',
    path.join(outDir, opts.file),
  ]);
  try {
    let loaded = -1;
    let bytes = Buffer.alloc(0);
    for (const index of order) {
      if (index !== loaded) {
        bytes = await readFile(path.join(outDir, frames[index]!.file));
        loaded = index;
      }
      await write(enc.stdin, bytes);
    }
  } finally {
    enc.stdin.end();
  }
  await enc.done;
}
