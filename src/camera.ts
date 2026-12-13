import type { Box, Size, TrackEvent } from './types.ts';

/** Where the camera looks: a centre in viewport CSS pixels and a zoom (1 = whole viewport). */
export interface View {
  x: number;
  y: number;
  zoom: number;
}

/** From `t` on, the camera heads for `view`, until the next key. */
export interface CameraKey {
  t: number;
  view: View;
  /** Why the camera moved, for debugging and for adapters that label shots. */
  reason: 'overview' | 'focus';
}

export interface CameraOptions {
  /** Most the camera will zoom in. Default 1.8. */
  maxZoom?: number;
  /** Zooms below this aren't worth the motion and stay at 1. Default 1.2. */
  minZoom?: number;
  /** Room kept around the focused elements, CSS px. Default 140. */
  margin?: number;
  /** How early the camera starts moving towards an action, ms. Default 700. */
  lead?: number;
  /** How long it stays on the last action before pulling back, ms. Default 900. */
  hold?: number;
  /** Actions closer together than this share a shot, ms. Default 1600. */
  mergeGap?: number;
  /** A shot that starts within this of the previous one's end pans straight to it, ms. Default 2200. */
  panGap?: number;
  /** A zoom that would last less than this is skipped, ms. Default 1200. */
  minShot?: number;
}

const DEFAULTS: Required<CameraOptions> = {
  maxZoom: 1.8,
  minZoom: 1.2,
  margin: 140,
  lead: 700,
  hold: 900,
  mergeGap: 1600,
  panGap: 2200,
  minShot: 1200,
};

interface Action {
  t: number;
  end: number;
  box: Box;
}

interface Shot {
  start: number;
  end: number;
  box: Box;
}

const union = (a: Box, b: Box): Box => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
};

/** The zoom that fits `box` plus margin into the viewport, capped to the allowed range. */
export function zoomFor(box: Box, viewport: Size, o: Required<CameraOptions>): number {
  const fit = Math.min(viewport.width / (box.width + 2 * o.margin), viewport.height / (box.height + 2 * o.margin));
  const z = Math.min(o.maxZoom, fit);
  return z < o.minZoom ? 1 : z;
}

/** Keeps the visible rectangle inside the page: no empty space past the viewport's edges. */
export function clampView(v: View, viewport: Size): View {
  const zoom = Math.max(1, v.zoom);
  const halfW = viewport.width / (2 * zoom);
  const halfH = viewport.height / (2 * zoom);
  return {
    zoom,
    x: Math.min(viewport.width - halfW, Math.max(halfW, v.x)),
    y: Math.min(viewport.height - halfH, Math.max(halfH, v.y)),
  };
}

/** The part of the viewport a view shows, in CSS px. */
export function viewRect(v: View, viewport: Size): Box {
  const width = viewport.width / v.zoom;
  const height = viewport.height / v.zoom;
  return { x: v.x - width / 2, y: v.y - height / 2, width, height };
}

/**
 * Plans the shots: actions that happen close together, on elements that fit in
 * one zoomed frame, become one shot. The camera eases in a little before the
 * first action, holds after the last, then pans to the next shot or pulls back.
 * Scrolling and page changes always pull back, because the content moves.
 */
export function planCamera(events: TrackEvent[], viewport: Size, options: CameraOptions = {}): CameraKey[] {
  const o = { ...DEFAULTS, ...options };
  const overview: View = { x: viewport.width / 2, y: viewport.height / 2, zoom: 1 };
  const shots: Shot[] = [];
  const cuts: number[] = []; // times the camera must be wide
  let current: Shot | undefined;

  const close = () => {
    if (current) shots.push(current);
    current = undefined;
  };

  for (const e of events) {
    if (e.kind === 'scroll' || e.kind === 'navigate' || e.kind === 'tab') {
      close();
      cuts.push(e.t);
      continue;
    }
    const action = toAction(e);
    if (!action) continue;
    if (current && action.t - current.end <= o.mergeGap) {
      const merged = union(current.box, action.box);
      if (zoomFor(merged, viewport, o) > 1) {
        current.box = merged;
        current.end = Math.max(current.end, action.end);
        continue;
      }
    }
    close();
    current = { start: action.t, end: action.end, box: action.box };
  }
  close();

  // Elements too big to zoom on are shown from the overview.
  const focused = shots.filter((s) => zoomFor(s.box, viewport, o) > 1);
  const keys: CameraKey[] = [{ t: 0, view: overview, reason: 'overview' }];
  focused.forEach((shot, i) => {
    const zoom = zoomFor(shot.box, viewport, o);
    const view = clampView(
      { x: shot.box.x + shot.box.width / 2, y: shot.box.y + shot.box.height / 2, zoom },
      viewport,
    );
    const prevEnd = keys.at(-1)!.t;
    keys.push({ t: Math.max(prevEnd, shot.start - o.lead, 0), view, reason: 'focus' });

    // Pan straight to the next shot when it comes soon and nothing moves the page in between.
    const next = focused[i + 1];
    const cutBetween = next !== undefined && cuts.some((c) => c >= shot.end && c <= next.start);
    if (next && !cutBetween && next.start - shot.end <= o.panGap) return;
    // Otherwise pull back after the hold, sooner if the page scrolls or changes.
    const cut = cuts.find((c) => c >= shot.end);
    let out = shot.end + o.hold;
    if (cut !== undefined && cut < out) out = Math.max(shot.end, cut - 150);
    // A shot cut this short (a click that opens a new page) reads as a twitch: stay wide instead.
    const zoomIn = keys.at(-1)!;
    if (zoomIn.reason === 'focus' && out - zoomIn.t < o.minShot) {
      keys.pop();
      // Coming from another shot, pull back instead of panning to this one.
      if (keys.at(-1)?.reason === 'focus') keys.push({ t: zoomIn.t, view: overview, reason: 'overview' });
      return;
    }
    keys.push({ t: out, view: overview, reason: 'overview' });
  });

  // A shot that ended up at zoom 1 can leave two overview keys in a row.
  return keys.filter((k, i) => {
    const prev = keys[i - 1];
    return !prev || k.view.x !== prev.view.x || k.view.y !== prev.view.y || k.view.zoom !== prev.view.zoom;
  });
}

function toAction(e: TrackEvent): Action | undefined {
  if (e.zoom === false) return undefined;
  switch (e.kind) {
    case 'click':
    case 'change':
      return { t: e.t, end: e.t, box: e.target.box };
    case 'type':
      return { t: e.t, end: e.end, box: e.target.box };
    case 'key':
      return e.target ? { t: e.t, end: e.t, box: e.target.box } : undefined;
    case 'callout':
      return { t: e.t, end: e.end, box: e.target.box };
    default:
      return undefined;
  }
}

/** The key in force at time `t`. */
export function keyAt(keys: CameraKey[], t: number): CameraKey {
  let k = keys[0]!;
  for (const key of keys) {
    if (key.t > t) break;
    k = key;
  }
  return k;
}

/**
 * Follows the keys with a critically damped spring (no overshoot) on x, y and
 * log(zoom), so a zoom feels the same in and out. Returns one view per frame.
 */
export function followCamera(
  keys: CameraKey[],
  viewport: Size,
  frameTimes: number[],
  stiffness = 7.5,
): View[] {
  const w = stiffness; // natural frequency, rad/s: ~0.6 s to settle
  const first = keys[0]!.view;
  let x = first.x;
  let y = first.y;
  let lz = Math.log(first.zoom);
  let vx = 0;
  let vy = 0;
  let vz = 0;
  let last = frameTimes[0] ?? 0;
  const out: View[] = [];
  const step = (pos: number, vel: number, target: number, dt: number): [number, number] => {
    // Exact solution of a critically damped spring over dt.
    const d = pos - target;
    const e = Math.exp(-w * dt);
    const c = vel + w * d;
    return [target + (d + c * dt) * e, (vel - w * c * dt) * e];
  };
  for (const t of frameTimes) {
    const target = keyAt(keys, t).view;
    const dt = Math.max(0, (t - last) / 1000);
    last = t;
    [x, vx] = step(x, vx, target.x, dt);
    [y, vy] = step(y, vy, target.y, dt);
    [lz, vz] = step(lz, vz, Math.log(target.zoom), dt);
    out.push(clampView({ x, y, zoom: Math.exp(lz) }, viewport));
  }
  return out;
}
