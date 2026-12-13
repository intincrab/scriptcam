import assert from 'node:assert/strict';
import { test } from 'node:test';
import { feed, pipeTo, write } from '../src/proc.ts';

test('an encoder that stops early is reported with its own error, not a crash', async () => {
  const enc = pipeTo('ffmpeg', ['-loglevel', 'error', '-f', 'image2pipe', '-i', '-', '-c:v', 'nosuchcodec', '-f', 'null', '-']);
  await assert.rejects(
    feed(enc, async () => {
      for (let i = 0; i < 2000; i++) await write(enc.stdin, Buffer.alloc(256 * 1024));
    }),
    /ffmpeg exited with \d+: \S/,
  );
});

test("a failure while feeding comes through once the encoder has finished", async () => {
  const enc = pipeTo('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'nullsrc=d=0.1', '-f', 'null', '-']);
  await assert.rejects(
    feed(enc, async () => {
      throw new Error('drawing failed');
    }),
    /drawing failed/,
  );
});
