// No Node or native imports here: renderers that run in a browser (Remotion,
// HyperFrames) import this module as `scriptcam/scene`.

import type { Box, Size } from './types.ts';

export const CURSOR_SCALE = { base: 1.25, max: 1.5 };

/**
 * One output frame: which captured frame to show, the part of the page the
 * camera sees, and the cursor. Page coordinates are CSS px of the viewport.
 *
 * `[source, cropX, cropY, cropWidth, cropHeight, cursorX, cursorY, press]`
 *
 * The cursor fields are `null` when the look hides the cursor. `press` is 1 at
 * rest and dips while the button is down; scale the cursor by it.
 */
export type SceneRow = [number, number, number, number, number, number | null, number | null, number | null];

/**
 * Everything needed to draw a take frame by frame, with no camera, timing or
 * cursor logic of your own: the contract for Remotion, HyperFrames, fframes
 * and other renderers. Written to scene.json by `render`. Times are ms of
 * output video; `rows[k]` is frame k, at k * 1000 / fps.
 */
export interface Scene {
  version: 1;
  fps: number;
  /** Number of output frames, the length of `rows`. */
  frames: number;
  durationMs: number;
  /** The built-in look's canvas, output px. */
  size: Size;
  /** Where the built-in look puts the page, output px. Adapters may place it anywhere at the same aspect ratio. */
  window: Box;
  radius: number;
  /** Gradient colours, or the image file as the take script names it. */
  background: [string, string] | { image: string };
  /** The page, CSS px. */
  viewport: Size;
  /** Captured frames are this many device px per CSS px. */
  deviceScaleFactor: number;
  /** Captured frames, relative to the take's out folder. */
  sources: string[];
  rows: SceneRow[];
  /** A click ripple at page point (x, y), shown from `t` to `end`: a circle growing from 10 to 34 px, fading out. */
  ripples: { t: number; end: number; x: number; y: number }[];
  /** A shortcut chip shown from `t` to `end`, fading in over 120 ms and out over 250 ms. */
  chips: { t: number; end: number; text: string }[];
  /** Which window is on camera, by label, from `t` to `end`. Only for takes with more than one window. */
  labels?: { t: number; end: number; text: string }[];
  /** Callouts and spotlights on an element (page CSS px), fading in over 220 ms and out over 260 ms. */
  callouts?: { t: number; end: number; style: 'callout' | 'spotlight'; text?: string; box: Box }[];
  /** Lines `say()` spoke: WAVs relative to the take's out folder, played from `t` to `end`. */
  voice?: { t: number; end: number; text: string; file: string }[];
  /** The spoken lines cut into captions short enough to read, back to back within a line. */
  captions?: { t: number; end: number; text: string }[];
  /** Each step of the take: when it starts, and the output time of the frame that shows its result. */
  steps: { n: number; label: string; t: number; outT: number }[];
  /** The pointer as an SVG path, tip at (0, 0), about 12.6 × 19.8 units: fill dark, stroke white. */
  cursorPath: string;
  /** Scale the pointer by `min(cursorScale.max, sqrt(window width / crop width)) * cursorScale.base * press`. */
  cursorScale: { base: number; max: number };
}


export interface SceneFrame {
  /** Index into `scene.sources`. */
  source: number;
  /** The part of the page in view, CSS px. */
  crop: Box;
  /** Pointer tip in page CSS px and its scale, or undefined when hidden. */
  cursor?: { x: number; y: number; scale: number };
  ripples: { x: number; y: number; progress: number }[];
  chip?: { text: string; alpha: number };
  /** The label of the window on camera. */
  label?: string;
  /** The caption showing and its opacity, fading only where captions don't run on. */
  caption?: { text: string; alpha: number };
  /** Callouts and spotlights showing, with their opacity. */
  callouts: { style: 'callout' | 'spotlight'; text?: string; box: Box; alpha: number }[];
}

/** The state of frame k, with ripples and chips resolved: what a renderer draws. */
export function sceneFrame(scene: Scene, k: number): SceneFrame {
  const row = scene.rows[Math.max(0, Math.min(scene.rows.length - 1, k))]!;
  const [source, x, y, width, height, cx, cy, press] = row;
  const t = (k * 1000) / scene.fps;
  const crop = { x, y, width, height };
  const zoomed = scene.window.width / width;
  const frame: SceneFrame = {
    source,
    crop,
    ripples: scene.ripples
      .filter((r) => t >= r.t && t < r.end)
      .map((r) => ({ x: r.x, y: r.y, progress: (t - r.t) / Math.max(1, r.end - r.t) })),
    callouts: (scene.callouts ?? [])
      .filter((c) => t >= c.t && t < c.end)
      .map((c) => ({
        style: c.style,
        ...(c.text ? { text: c.text } : {}),
        box: c.box,
        alpha: Math.max(0, Math.min(1, (t - c.t) / 220, (c.end - t) / 260)),
      })),
  };
  if (cx !== null && cy !== null && press !== null) {
    const scale = Math.min(scene.cursorScale.max, Math.sqrt(zoomed)) * scene.cursorScale.base * press;
    frame.cursor = { x: cx, y: cy, scale };
  }
  const chip = scene.chips.findLast((c) => t >= c.t && t < c.end);
  if (chip) {
    const alpha = Math.max(0, Math.min(1, (t - chip.t) / 120, (chip.end - t) / 250));
    frame.chip = { text: chip.text, alpha };
  }
  const caps = scene.captions ?? [];
  const ci = caps.findLastIndex((c) => t >= c.t && t < c.end);
  if (ci >= 0) {
    const c = caps[ci]!;
    // Captions that follow one another swap without a fade.
    const runsIn = ci > 0 && c.t - caps[ci - 1]!.end < 40;
    const runsOn = ci + 1 < caps.length && caps[ci + 1]!.t - c.end < 40;
    const alpha = Math.max(0, Math.min(1, runsIn ? 1 : (t - c.t) / 140, runsOn ? 1 : (c.end - t) / 180));
    frame.caption = { text: c.text, alpha };
  }
  const label = scene.labels?.findLast((l) => t >= l.t && t < l.end);
  if (label) frame.label = label.text;
  return frame;
}
