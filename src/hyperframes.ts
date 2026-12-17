import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { feed, ffmpegBin, pipeTo, write } from './proc.ts';
import type { Scene } from './scene-frame.ts';

export interface HyperframesOptions {
  /** A take's out folder, holding scene.json and frames/. */
  takeDir: string;
  /** The HyperFrames project to write into. */
  projectDir: string;
  /** Composition id and file name. Default: the take folder's name. */
  name?: string;
  /** Width of the composition in px; the height follows the page's aspect ratio. Default 1440. */
  width?: number;
  ffmpeg?: string;
}

export interface HyperframesResult {
  composition: string;
  video: string;
  /** Paste into index.html to place the take. */
  snippet: string;
  durationS: number;
  keyframes: { camera: number; cursor: number };
}

/** Keyframes closer to a straight line than this are dropped: px of the composition, or 0.002 of scale. */
const TOLERANCE = 0.25;

/**
 * Writes a take as a HyperFrames sub-composition: `assets/<name>.mp4`, the
 * page on the output clock with idle stretches already sped up, and
 * `compositions/<name>.html`, which plays it with the camera, cursor, click
 * ripples and shortcut chips as GSAP tweens on a paused timeline.
 */
export async function exportHyperframes(opts: HyperframesOptions): Promise<HyperframesResult> {
  const takeDir = path.resolve(opts.takeDir);
  const projectDir = path.resolve(opts.projectDir);
  const scene = JSON.parse(await readFile(path.join(takeDir, 'scene.json'), 'utf8')) as Scene;
  const name = (opts.name ?? path.basename(takeDir)).replace(/[^a-zA-Z0-9_-]/g, '-');
  const width = opts.width ?? 1440;
  const height = Math.round((width * scene.viewport.height) / scene.viewport.width);

  await mkdir(path.join(projectDir, 'assets'), { recursive: true });
  await mkdir(path.join(projectDir, 'compositions'), { recursive: true });
  const video = path.join(projectDir, 'assets', `${name}.mp4`);
  await pageVideo(scene, takeDir, video, opts.ffmpeg ?? (await ffmpegBin()));

  const anim = animation(scene, width);
  const composition = path.join(projectDir, 'compositions', `${name}.html`);
  await writeFile(composition, compositionHtml(scene, name, width, height, anim));

  const durationS = scene.durationMs / 1000;
  // The host's id must match the scene's composition id, or each render waits 45 s for it.
  const snippet = `<div id="${name}" class="clip" data-composition-id="${name}" data-composition-src="compositions/${name}.html" data-start="0" data-duration="${durationS}" data-track-kind="graphics" style="width: ${width}px; height: ${height}px"></div>`;
  return { composition, video, snippet, durationS, keyframes: { camera: anim.camera.length, cursor: anim.cursor.length } };
}

/** The whole page, frame by frame on the output clock, so HyperFrames can extract any frame. */
async function pageVideo(scene: Scene, takeDir: string, file: string, ffmpeg: string): Promise<void> {
  const enc = pipeTo(ffmpeg, [
    '-y', '-loglevel', 'error',
    '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(scene.fps), '-i', '-',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    file,
  ]);
  const cache = new Map<number, Buffer>();
  await feed(enc, async () => {
    for (const row of scene.rows) {
      let jpeg = cache.get(row[0]);
      if (!jpeg) {
        cache.clear();
        jpeg = await readFile(path.join(takeDir, scene.sources[row[0]]!));
        cache.set(row[0], jpeg);
      }
      await write(enc.stdin, jpeg);
    }
  });
}

export interface Keyframe {
  t: number;
  v: number[];
}

interface Animation {
  camera: Keyframe[];
  cursor: Keyframe[];
}

/** Camera and cursor as composition-space keyframes: the page layer's x, y, scale; the pointer's x, y, scale. */
export function animation(scene: Scene, width: number): Animation {
  const s = width / scene.viewport.width;
  const times: number[] = [];
  const camera: number[][] = [];
  const cursor: number[][] = [];
  for (const [k, row] of scene.rows.entries()) {
    const [, cx, cy, cw, , px, py, press] = row;
    const zoom = scene.viewport.width / cw;
    times.push((k * 1000) / scene.fps / 1000);
    camera.push([-cx * s * zoom, -cy * s * zoom, zoom]);
    if (px !== null && py !== null && press !== null) {
      // The pointer is drawn in page px inside the zoomed layer: undo the zoom, keep scriptcam's proportions.
      const scale = Math.min(scene.cursorScale.max, Math.sqrt(scene.window.width / cw)) * scene.cursorScale.base * press;
      cursor.push([px, py, (scale * cw) / scene.window.width]);
    }
  }
  return {
    camera: simplify(times, camera, [TOLERANCE, TOLERANCE, 0.002]),
    cursor: cursor.length ? simplify(times, cursor, [TOLERANCE / s, TOLERANCE / s, 0.002]) : [],
  };
}

/**
 * Drops keyframes that lie on the straight line between their neighbours
 * (within `tol`, per value). Greedy: extends each segment for as long as every
 * skipped sample stays within tolerance of it.
 */
export function simplify(times: number[], values: number[][], tol: number[]): Keyframe[] {
  const round = (v: number[]) => v.map((x) => Math.round(x * 1000) / 1000);
  if (times.length === 0) return [];
  const out: Keyframe[] = [{ t: times[0]!, v: round(values[0]!) }];
  let a = 0;
  for (let b = 2; b <= times.length; b++) {
    const end = b - 1;
    let fits = b < times.length;
    if (fits) {
      for (let i = a + 1; i < b && fits; i++) {
        const f = (times[i]! - times[a]!) / (times[b]! - times[a]!);
        for (let j = 0; j < tol.length; j++) {
          const expected = values[a]![j]! + (values[b]![j]! - values[a]![j]!) * f;
          if (Math.abs(values[i]![j]! - expected) > tol[j]!) fits = false;
        }
      }
    }
    if (!fits) {
      out.push({ t: times[end]!, v: round(values[end]!) });
      a = end;
    }
  }
  return out;
}

function compositionHtml(scene: Scene, name: string, width: number, height: number, anim: Animation): string {
  const s = width / scene.viewport.width;
  const durationS = scene.durationMs / 1000;
  // Chips sit like scriptcam's own: the same share of the page's height, near the bottom.
  const chipH = Math.round((scene.size.height * 0.05 * height) / scene.window.height);
  const data = {
    camera: anim.camera,
    cursor: anim.cursor,
    ripples: scene.ripples.map((r) => ({ t: r.t / 1000, end: r.end / 1000, x: r.x, y: r.y })),
    chips: scene.chips.map((c) => ({ t: c.t / 1000, end: c.end / 1000, text: c.text })),
  };
  // A HyperFrames scene file: styles, markup and script inside <template>, the root styled as #root,
  // every other id prefixed with the composition id so several takes can share a page.
  const n = name;
  return `<!-- Generated by scriptcam from the ${n} take's scene.json. Re-export instead of editing. -->
<template>
  <style>
    #root { position: absolute; inset: 0; overflow: hidden; background: #fff; }
    #${n}-page { position: absolute; left: 0; top: 0; width: ${width}px; height: ${height}px; transform-origin: 0 0; }
    #${n}-video { position: absolute; inset: 0; width: 100%; height: 100%; }
    #${n}-marks { position: absolute; left: 0; top: 0; width: ${scene.viewport.width}px; height: ${scene.viewport.height}px; transform: scale(${s}); transform-origin: 0 0; }
    #${n}-marks .ripple { position: absolute; width: 68px; height: 68px; margin: -34px 0 0 -34px; border-radius: 50%; background: rgba(255, 255, 255, 0.45); box-shadow: inset 0 0 0 1.5px rgba(30, 30, 60, 0.35); opacity: 0; }
    #${n}-pointer { position: absolute; left: 0; top: 0; overflow: visible; transform-origin: 0 0; filter: drop-shadow(0 1px 1.5px rgba(0, 0, 0, 0.35)); }
    #${n}-chips { position: absolute; left: 0; right: 0; bottom: ${Math.round(chipH * 0.6)}px; height: ${chipH}px; display: flex; justify-content: center; }
    #${n}-chips .chip { position: absolute; height: ${chipH}px; padding: 0 ${Math.round(chipH * 0.45)}px; border-radius: ${chipH / 2}px; display: flex; align-items: center; background: rgba(24, 24, 32, 0.88); box-shadow: 0 0 ${Math.round(chipH * 0.4)}px rgba(0, 0, 0, 0.3); color: #fff; font: 700 ${Math.round(chipH * 0.46)}px "Inter", sans-serif; white-space: nowrap; opacity: 0; }
  </style>
  <div id="root" data-composition-id="${n}" data-width="${width}" data-height="${height}">
    <div id="${n}-page">
      <video id="${n}-video" class="clip" src="assets/${n}.mp4" data-start="0" data-duration="${durationS}" muted playsinline></video>
      <div id="${n}-marks">
${data.ripples.map((r, i) => `        <div class="ripple" id="${n}-ripple-${i}" style="left: ${r.x}px; top: ${r.y}px"></div>`).join('\n')}
        <svg id="${n}-pointer" width="14" height="21" viewBox="0 0 14 21"><path d="${scene.cursorPath}" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round" /></svg>
      </div>
    </div>
    <div id="${n}-chips">
${data.chips.map((c, i) => `      <div class="chip" id="${n}-chip-${i}">${escapeHtml(c.text)}</div>`).join('\n')}
    </div>
  </div>
  <script>
    (() => {
      const id = ${JSON.stringify(n)};
      const data = ${JSON.stringify(data)};
      const $ = (s) => document.getElementById(id + s);
      const tl = gsap.timeline({ paused: true });
      const page = $('-page');
      const pointer = $('-pointer');

      // Camera: the page layer moves and scales so the crop fills the composition.
      const cam = data.camera;
      tl.set(page, { x: cam[0].v[0], y: cam[0].v[1], scale: cam[0].v[2] }, 0);
      for (let i = 1; i < cam.length; i++) {
        tl.to(page, { x: cam[i].v[0], y: cam[i].v[1], scale: cam[i].v[2], duration: cam[i].t - cam[i - 1].t, ease: 'none' }, cam[i - 1].t);
      }
      // Cursor, in page px.
      const cur = data.cursor;
      if (cur.length) {
        tl.set(pointer, { x: cur[0].v[0], y: cur[0].v[1], scale: cur[0].v[2] }, 0);
        for (let i = 1; i < cur.length; i++) {
          tl.to(pointer, { x: cur[i].v[0], y: cur[i].v[1], scale: cur[i].v[2], duration: cur[i].t - cur[i - 1].t, ease: 'none' }, cur[i - 1].t);
        }
      } else {
        tl.set(pointer, { opacity: 0 }, 0);
      }
      // Click ripples grow from 10 to 34 px and fade.
      data.ripples.forEach((r, i) => {
        // immediateRender: false, or every ripple shows from frame 0 in its start state.
        tl.fromTo($('-ripple-' + i), { scale: 10 / 34, opacity: 1 }, { scale: 1, opacity: 0, duration: r.end - r.t, ease: 'power3.out', immediateRender: false }, r.t);
      });
      // Shortcut chips fade in over 120 ms and out over 250 ms.
      data.chips.forEach((c, i) => {
        const el = $('-chip-' + i);
        const fadeIn = Math.min(0.12, (c.end - c.t) / 2);
        const fadeOut = Math.min(0.25, c.end - c.t - fadeIn);
        tl.fromTo(el, { opacity: 0 }, { opacity: 1, duration: fadeIn, ease: 'none' }, c.t);
        tl.fromTo(el, { opacity: 1 }, { opacity: 0, duration: fadeOut, ease: 'none', immediateRender: false }, c.end - fadeOut);
      });

      window.__timelines = window.__timelines || {};
      window.__timelines[id] = tl;
    })();
  </script>
</template>
`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
