import type { CursorSample, Size, TrackEvent } from './types.ts';

export interface CursorState {
  x: number;
  y: number;
  /** 1 at rest, dips briefly when the button goes down. */
  press: number;
}

export interface Ripple {
  x: number;
  y: number;
  /** 0 → 1 over the ripple's life. */
  progress: number;
}

/** Shortest and longest time the cursor takes to travel between two points, ms. */
const TRAVEL_MIN = 300;
const TRAVEL_MAX = 750;
/** Pixels per ms the cursor glides at, before the limits above. */
const TRAVEL_SPEED = 1.4;
const PRESS_MS = 160;
export const RIPPLE_MS = 500;

const easeInOutCubic = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);

/**
 * Playwright teleports the pointer, so the recorded samples jump from one
 * target to the next. This replays them as a person would move: the cursor
 * sets off a little before each recorded position and arrives on time, along
 * an eased curve; it rests where it last stopped.
 */
export class CursorPath {
  private readonly points: CursorSample[];

  constructor(samples: CursorSample[], viewport: Size) {
    // Start off to the lower right, as if the hand were resting on the mouse.
    const start = { t: 0, x: viewport.width * 0.62, y: viewport.height * 0.72 };
    const sorted = samples.slice().sort((a, b) => a.t - b.t);
    // Samples a few ms apart at the same spot add nothing.
    this.points = [start];
    for (const s of sorted) {
      const prev = this.points.at(-1)!;
      if (Math.hypot(s.x - prev.x, s.y - prev.y) < 0.5) continue;
      this.points.push(s);
    }
  }

  at(t: number): { x: number; y: number } {
    const pts = this.points;
    // The first point at or after t is where the cursor is heading.
    const i = pts.findIndex((p) => p.t >= t);
    const xy = (p: CursorSample) => ({ x: p.x, y: p.y });
    if (i === -1) return xy(pts.at(-1)!);
    if (i === 0) return xy(pts[0]!);
    const from = pts[i - 1]!;
    const to = pts[i]!;
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    const travel = Math.min(TRAVEL_MAX, Math.max(TRAVEL_MIN, dist / TRAVEL_SPEED));
    // Leave as late as possible, but never before the cursor arrived at the previous point.
    const leave = Math.max(from.t, to.t - travel);
    if (t <= leave) return xy(from);
    const p = easeInOutCubic((t - leave) / Math.max(1, to.t - leave));
    // A gentle arc reads as a hand, a straight line as a robot.
    const bow = Math.sin(Math.PI * p) * Math.min(40, dist * 0.08);
    const nx = dist ? -(to.y - from.y) / dist : 0;
    const ny = dist ? (to.x - from.x) / dist : 0;
    return { x: from.x + (to.x - from.x) * p + nx * bow, y: from.y + (to.y - from.y) * p + ny * bow };
  }
}

/** The cursor's position and press state, plus ripples of recent clicks, at time t. */
export function cursorAt(path: CursorPath, events: TrackEvent[], t: number): { cursor: CursorState; ripples: Ripple[] } {
  const pos = path.at(t);
  let press = 1;
  const ripples: Ripple[] = [];
  for (const e of events) {
    if (e.kind !== 'click') continue;
    const age = t - e.t;
    if (age < 0 || age > RIPPLE_MS) continue;
    ripples.push({ x: e.x, y: e.y, progress: age / RIPPLE_MS });
    if (age < PRESS_MS) press = Math.min(press, 1 - 0.18 * Math.sin((Math.PI * age) / PRESS_MS));
  }
  return { cursor: { ...pos, press }, ripples };
}
