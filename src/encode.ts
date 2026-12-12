import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Writable } from 'node:stream';
import type { FrameRef } from './types.ts';

export async function hasFfmpeg(bin = 'ffmpeg'): Promise<boolean> {
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(bin, ['-version'], { stdio: 'ignore' });
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(String(code)))));
    });
    return true;
  } catch {
    return false;
  }
}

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

/** Writes a constant-frame-rate H.264 MP4 whose length matches `durationMs` to within one frame. */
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

  const child = spawn(
    opts.ffmpeg ?? 'ffmpeg',
    [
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
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] },
  );
  let stderr = '';
  child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}: ${stderr.trim()}`)),
    );
  });

  try {
    let loaded = -1;
    let bytes = Buffer.alloc(0);
    for (const index of order) {
      if (index !== loaded) {
        bytes = await readFile(path.join(outDir, frames[index]!.file));
        loaded = index;
      }
      await write(child.stdin, bytes);
    }
  } finally {
    child.stdin.end();
  }
  await done;
}

function write(stream: Writable, chunk: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const ok = stream.write(chunk, (err) => (err ? reject(err) : undefined));
    if (ok) resolve();
    else stream.once('drain', resolve);
  });
}
