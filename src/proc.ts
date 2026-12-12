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

/** Starts a command that reads from stdin, e.g. an encoder fed frame by frame. */
export function pipeTo(bin: string, args: string[]): { stdin: Writable; done: Promise<void> } {
  const child = spawn(bin, args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`${bin} exited with ${code}: ${stderr.trim()}`)),
    );
  });
  return { stdin: child.stdin, done };
}

/** Writes and waits for the stream to accept more when its buffer is full. */
export function write(stream: Writable, chunk: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const ok = stream.write(chunk, (err) => (err ? reject(err) : undefined));
    if (ok) resolve();
    else stream.once('drain', resolve);
  });
}

export async function hasCommand(bin: string): Promise<boolean> {
  try {
    await run(bin, ['-version']);
    return true;
  } catch {
    return false;
  }
}
