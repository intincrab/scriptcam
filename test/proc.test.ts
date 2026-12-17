import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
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

// findFfmpeg looks once per process, so each case runs in a fresh Node.
const lookUp = (env: Record<string, string>): unknown => {
  const proc = pathToFileURL(path.resolve('src/proc.ts')).href;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `import { findFfmpeg } from ${JSON.stringify(proc)}; console.log(JSON.stringify((await findFfmpeg()) ?? null));`], {
    env: { ...env, NODE_NO_WARNINGS: '1' },
    encoding: 'utf8',
  });
  return JSON.parse(out);
};

test('$SCRIPTCAM_FFMPEG is used before the PATH', () => {
  const bin = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['ffmpeg'], { encoding: 'utf8' }).split(/\r?\n/)[0]!;
  assert.deepEqual(lookUp({ PATH: process.env.PATH ?? '', SCRIPTCAM_FFMPEG: bin }), { bin, from: 'env' });
});

test('a $SCRIPTCAM_FFMPEG that does not run falls back to the PATH', () => {
  assert.deepEqual(lookUp({ PATH: process.env.PATH ?? '', SCRIPTCAM_FFMPEG: '/no/such/ffmpeg' }), { bin: 'ffmpeg', from: 'path' });
});

test('with no FFmpeg anywhere, none is found', () => {
  assert.equal(lookUp({ PATH: mkdtempSync(path.join(tmpdir(), 'scriptcam-path-')) }), null);
});
