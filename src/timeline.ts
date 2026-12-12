/** One stretch of the recording and where it lands in the output. Times in ms. */
export interface Segment {
  src0: number;
  src1: number;
  out0: number;
  out1: number;
}

export interface IdleOptions {
  /** Pauses shorter than this play at normal speed, ms. Default 1600. */
  minIdle?: number;
  /** Normal-speed time kept after activity, so results (toasts, transitions) are seen, ms. Default 1000. */
  keepAfter?: number;
  /** Normal-speed time kept before activity, so the cursor's approach is seen, ms. Default 900. */
  keepBefore?: number;
  /** How much faster the middle of a pause plays. Default 6. */
  speed?: number;
}

const DEFAULTS: Required<IdleOptions> = { minIdle: 1600, keepAfter: 1000, keepBefore: 900, speed: 6 };

/** Maps recording time to output time. Monotonic, piecewise linear. */
export class Timeline {
  readonly segments: Segment[];

  constructor(segments: Segment[]) {
    this.segments = segments;
  }

  /** Plays the whole recording at normal speed. */
  static identity(durationMs: number): Timeline {
    return new Timeline([{ src0: 0, src1: durationMs, out0: 0, out1: durationMs }]);
  }

  /**
   * Speeds up the middle of every pause between bursts of activity. `activity`
   * holds [start, end] spans when something worth watching happens: actions,
   * typing, scrolling, page changes and camera moves.
   */
  static compressIdle(durationMs: number, activity: [number, number][], options: IdleOptions = {}): Timeline {
    const o = { ...DEFAULTS, ...options };
    const spans = activity
      .map(([a, b]): [number, number] => [Math.max(0, a), Math.min(durationMs, Math.max(a, b))])
      .sort((p, q) => p[0] - q[0]);
    // Gaps between the merged spans, including before the first and after the last.
    const gaps: [number, number][] = [];
    let cursor = 0;
    for (const [a, b] of spans) {
      if (a > cursor) gaps.push([cursor, a]);
      cursor = Math.max(cursor, b);
    }
    if (cursor < durationMs) gaps.push([cursor, durationMs]);

    const segments: Segment[] = [];
    let src = 0;
    let out = 0;
    const push = (until: number, speed: number) => {
      if (until <= src) return;
      const len = (until - src) / speed;
      segments.push({ src0: src, src1: until, out0: out, out1: out + len });
      src = until;
      out += len;
    };
    for (const [a, b] of gaps) {
      if (b - a < o.minIdle) continue;
      // Nothing to see before the first action except the cursor setting off.
      const keepAfter = a === 0 ? 300 : o.keepAfter;
      const keepBefore = b === durationMs ? 0 : o.keepBefore;
      const fast0 = a + keepAfter;
      const fast1 = b - keepBefore;
      if (fast1 - fast0 < 300) continue;
      push(fast0, 1);
      push(fast1, o.speed);
    }
    push(durationMs, 1);
    return new Timeline(segments.length ? segments : [{ src0: 0, src1: durationMs, out0: 0, out1: durationMs }]);
  }

  get duration(): number {
    return this.segments.at(-1)?.out1 ?? 0;
  }

  toSource(out: number): number {
    const s = this.segments.find((g) => out <= g.out1) ?? this.segments.at(-1)!;
    const span = s.out1 - s.out0;
    return span <= 0 ? s.src0 : s.src0 + ((out - s.out0) / span) * (s.src1 - s.src0);
  }

  toOutput(src: number): number {
    const s = this.segments.find((g) => src <= g.src1) ?? this.segments.at(-1)!;
    const span = s.src1 - s.src0;
    return span <= 0 ? s.out0 : s.out0 + ((src - s.src0) / span) * (s.out1 - s.out0);
  }
}
