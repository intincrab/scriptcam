import { spawn } from 'node:child_process';
import type { Writable } from 'node:stream';

/** Runs a command to completion; rejects with its stderr on a non-zero exit. */
export function run(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`${bin} exited with ${code}: ${stderr.trim()}`)),
    );
  });
}

export interface Pipe {
  stdin: Writable;
  /** Settles when the command exits: rejects with its stderr if it failed. */
  done: Promise<void>;
}

/** Starts a command that reads from stdin, e.g. an encoder fed frame by frame. Feed it with `feed`. */
export function pipeTo(bin: string, args: string[]): Pipe {
  const child = spawn(bin, args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
  // Writing to a command that has exited fails with EPIPE. Unheard, that error would
  // end the whole process; `write` rejects with it instead, and `done` says why.
  child.stdin.on('error', () => {});
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`${bin} exited with ${code}: ${stderr.trim()}`)),
    );
  });
  // Awaited by feed; until then a failure isn't an unhandled rejection.
  done.catch(() => {});
  return { stdin: child.stdin, done };
}

/** Writes and waits for the stream to accept more when its buffer is full. */
export function write(stream: Writable, chunk: Buffer | Uint8Array): Promise<void> {
  return new Promise((resolve, reject) => {
    if (stream.destroyed) return reject(new Error('write after the command exited'));
    const ok = stream.write(chunk, (err) => (err ? reject(err) : undefined));
    if (ok) return resolve();
    // A command that exits never drains: give up when the pipe closes.
    const settle = (fn: () => void) => () => {
      stream.off('drain', drained);
      stream.off('close', closed);
      fn();
    };
    const drained = settle(resolve);
    const closed = settle(() => reject(new Error('the command exited before reading everything')));
    stream.once('drain', drained);
    stream.once('close', closed);
  });
}

/**
 * Runs `produce`, which writes to the pipe, then closes its stdin and waits for the
 * command. When the command failed, its own error is thrown: ffmpeg saying why it
 * stopped beats the broken pipe that writing to it gave.
 */
export async function feed(pipe: Pipe, produce: () => Promise<void>): Promise<void> {
  let failed: { err: unknown } | undefined;
  try {
    await produce();
  } catch (err) {
    failed = { err };
  }
  pipe.stdin.end();
  await pipe.done;
  if (failed) throw failed.err;
}

export async function hasCommand(bin: string): Promise<boolean> {
  try {
    await run(bin, ['-version']);
    return true;
  } catch {
    return false;
  }
}

export interface FoundFfmpeg {
  bin: string;
  /** Where it came from: SCRIPTCAM_FFMPEG, the PATH, or the optional ffmpeg-static package. */
  from: 'env' | 'path' | 'ffmpeg-static';
}

let found: Promise<FoundFfmpeg | undefined> | undefined;

/**
 * The FFmpeg to use: $SCRIPTCAM_FFMPEG, then `ffmpeg` on the PATH, then the binary of
 * the `ffmpeg-static` package when it's installed. Looked up once per process.
 */
export function findFfmpeg(): Promise<FoundFfmpeg | undefined> {
  return (found ??= (async () => {
    const env = process.env.SCRIPTCAM_FFMPEG;
    if (env && (await hasCommand(env))) return { bin: env, from: 'env' as const };
    if (await hasCommand('ffmpeg')) return { bin: 'ffmpeg', from: 'path' as const };
    const bundled = await staticFfmpeg();
    if (bundled && (await hasCommand(bundled))) return { bin: bundled, from: 'ffmpeg-static' as const };
    return undefined;
  })());
}

/** The FFmpeg command, or plain `ffmpeg` (which fails with its own error) when none was found. */
export async function ffmpegBin(): Promise<string> {
  return (await findFfmpeg())?.bin ?? 'ffmpeg';
}

/** How to get FFmpeg, for messages when it's missing. */
export const FFMPEG_HINT =
  'install FFmpeg (brew install ffmpeg, apt install ffmpeg, winget install ffmpeg), or npm install --save-dev ffmpeg-static';

async function staticFfmpeg(): Promise<string | undefined> {
  // An optional peer dependency: a variable keeps TypeScript from looking for it.
  const name = 'ffmpeg-static';
  try {
    const mod = (await import(name)) as { default?: unknown };
    return typeof mod.default === 'string' ? mod.default : undefined;
  } catch {
    return undefined;
  }
}
