import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { animation, exportHyperframes, simplify } from '../src/hyperframes.ts';
import { resolveLook } from '../src/look.ts';
import { sceneJson } from '../src/render.ts';
import { buildScene } from '../src/scene.ts';
import type { Track } from '../src/types.ts';

test('keyframe thinning keeps the ends and the corners, and drops points on a line', () => {
  const times = [0, 1, 2, 3, 4, 5, 6];
  const values = [0, 10, 20, 30, 30, 30, 30].map((v) => [v]);
  const keys = simplify(times, values, [0.25]);
  assert.deepEqual(
    keys.map((k) => [k.t, k.v[0]]),
    [
      [0, 0],
      [3, 30],
      [6, 30],
    ],
  );
  // Within tolerance, a wobble is dropped; beyond it, kept.
  assert.equal(simplify([0, 1, 2], [[0], [0.2], [0]], [0.25]).length, 2);
  assert.equal(simplify([0, 1, 2], [[0], [0.4], [0]], [0.25]).length, 3);
});

const track: Track = {
  version: 1,
  tool: { name: 'scriptcam', version: 'test' },
  script: 'x.take.ts',
  startedAt: new Date(0).toISOString(),
  durationMs: 4000,
  viewport: { width: 640, height: 400 },
  deviceScaleFactor: 1,
  frameSize: { width: 640, height: 400 },
  frames: [0, 2000].map((t, i) => ({ file: `frames/${i}.jpg`, t })),
  events: [
    {
      kind: 'click',
      t: 1500,
      x: 320,
      y: 200,
      button: 0,
      target: { tag: 'button', selector: '#go', label: 'Go', box: { x: 300, y: 190, width: 40, height: 20 } },
    },
    { kind: 'key', t: 2500, key: 'Enter' },
  ],
  cursor: [{ t: 1500, x: 320, y: 200 }],
  problems: [],
};

test('the camera keyframes put the crop exactly over the composition', () => {
  const { scene } = buildScene(track, resolveLook({ speedUpIdle: false }), 30);
  const width = 960;
  const s = width / 640;
  const anim = animation(scene, width);
  assert.ok(anim.camera.length < scene.rows.length / 2, `thinned to ${anim.camera.length} of ${scene.rows.length}`);
  // At every frame, the interpolated layer transform maps the crop's corner to (0, 0) and its width to the composition's.
  for (const [k, row] of scene.rows.entries()) {
    const t = k / 30;
    const i = anim.camera.findLastIndex((c) => c.t <= t);
    const a = anim.camera[i]!;
    const b = anim.camera[Math.min(i + 1, anim.camera.length - 1)]!;
    const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
    const [x, y, z] = a.v.map((v, j) => v + (b.v[j]! - v) * f) as [number, number, number];
    assert.ok(Math.abs(x + row[1] * s * z) < 0.6 && Math.abs(y + row[2] * s * z) < 0.6, `frame ${k}: ${x},${y}`);
    assert.ok(Math.abs(row[3] * s * z - width) < 1.5, `frame ${k}: crop width ${row[3] * s * z}`);
  }
});

test('a take exports as a HyperFrames scene file and a page video on the output clock', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'scriptcam-hf-'));
  const take = path.join(dir, 'demo');
  mkdirSync(path.join(take, 'frames'), { recursive: true });
  for (const [i, colour] of ['#ffffff', '#3355ff'].entries()) {
    const c = createCanvas(640, 400);
    const ctx = c.getContext('2d');
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, 640, 400);
    writeFileSync(path.join(take, 'frames', `${i}.jpg`), c.encodeSync('jpeg', 90));
  }
  const { scene } = buildScene(track, resolveLook({ speedUpIdle: false }), 30);
  writeFileSync(path.join(take, 'scene.json'), sceneJson(scene));

  return exportHyperframes({ takeDir: take, projectDir: path.join(dir, 'project'), width: 960 }).then((r) => {
    const html = readFileSync(r.composition, 'utf8');
    assert.match(html, /^<!--[^\n]*-->\n<template>/, 'a scene file wraps everything in <template>');
    assert.match(html, /<div id="root" data-composition-id="demo" data-width="960" data-height="600">/);
    assert.match(html, /<video id="demo-video" class="clip" src="assets\/demo.mp4" data-start="0" data-duration="4" muted playsinline>/);
    assert.match(html, /window\.__timelines\[id\] = tl;/);
    assert.match(html, /id="demo-ripple-0"/);
    assert.match(html, /id="demo-chip-0">↵ Enter</);
    assert.match(html, /immediateRender: false \}, r\.t\)/, 'ripples stay hidden until their click');
    assert.match(r.snippet, /id="demo" .*data-composition-id="demo" data-composition-src="compositions\/demo.html"/);

    const probe = execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames,width,r_frame_rate', '-of', 'csv=p=0', r.video])
      .toString()
      .trim()
      .replace(/,$/, '');
    assert.equal(probe, '640,30/1,120', 'the full page, one frame per scene row');
  });
});
