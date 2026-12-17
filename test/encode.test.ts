import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { resample } from '../src/encode.ts';
import { mkvFrame, mkvHeader } from '../src/mkv.ts';

const frames = (...ts: number[]) => ts.map((t, i) => ({ file: `frames/${i}.jpg`, t }));

test('each tick shows the latest frame that had arrived', () => {
  // 10 fps over 500 ms: ticks at 0, 100, 200, 300, 400.
  assert.deepEqual(resample(frames(0, 150, 160, 390), 500, 10), [0, 0, 2, 2, 3]);
});

test('a still page holds its last frame to the end', () => {
  assert.deepEqual(resample(frames(0), 300, 10), [0, 0, 0]);
});

test('a frame landing exactly on a tick is shown on it', () => {
  assert.deepEqual(resample(frames(0, 100, 200), 300, 10), [0, 1, 2]);
});

test('the number of ticks follows the duration and frame rate, at least one', () => {
  assert.equal(resample(frames(0), 1000, 60).length, 60);
  assert.equal(resample(frames(0), 1, 60).length, 1);
  assert.equal(resample(frames(0), 0, 60).length, 1);
});

test('the Matroska header opens an EBML document with one RGBA track of the given size', () => {
  const h = mkvHeader(640, 360);
  assert.deepEqual([...h.subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3], 'EBML magic');
  assert.ok(h.includes(Buffer.from('matroska', 'latin1')));
  assert.ok(h.includes(Buffer.from('V_UNCOMPRESSED', 'latin1')));
  assert.ok(h.includes(Buffer.from('RGBA', 'latin1')));
  const size = (id: number) => {
    const at = h.indexOf(Buffer.from([id]), h.indexOf(Buffer.from([0xe0])));
    return Number(h.readBigUInt64BE(at + 1 + 8));
  };
  assert.equal(size(0xb0), 640, 'pixel width');
  assert.equal(size(0xba), 360, 'pixel height');
});

test('a frame header is a cluster whose size covers its time, block head and pixels', () => {
  const bytes = 4 * 4 * 2 * 2;
  const f = mkvFrame(1_500_000, bytes);
  assert.deepEqual([...f.subarray(0, 4)], [0x1f, 0x43, 0xb6, 0x75], 'Cluster id');
  // Sizes are 8 bytes with the length marker in the first byte.
  assert.equal(f[4], 0x01);
  const clusterSize = Number(f.readBigUInt64BE(4) & 0x00ffffffffffffffn);
  assert.equal(clusterSize, f.length - 12 + bytes, 'the cluster holds everything after its own head, pixels included');
  // Timecode element (0xe7) carries the time in ns, rounded.
  assert.equal(f[12], 0xe7);
  assert.equal(Number(f.readBigUInt64BE(12 + 1 + 8)), 1_500_000);
  assert.equal(mkvFrame(1.6, 0).readBigUInt64BE(12 + 1 + 8), 2n);
});

const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

test('FFmpeg reads the stream, frame times included', { skip: !ffmpeg && 'needs ffmpeg' }, () => {
  const w = 4;
  const h = 2;
  const px = (v: number) => Buffer.alloc(w * h * 4, v);
  const ms = 1_000_000;
  const stream = Buffer.concat([mkvHeader(w, h), mkvFrame(0, w * h * 4), px(10), mkvFrame(40 * ms, w * h * 4), px(200), mkvFrame(120 * ms, w * h * 4), px(90)]);
  const r = spawnSync('ffprobe', ['-v', 'error', '-f', 'matroska', '-i', '-', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0'], {
    input: stream,
    encoding: 'utf8',
  });
  if (r.error) return; // ffprobe isn't always installed alongside ffmpeg
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n').map(Number), [0, 0.04, 0.12]);
});
