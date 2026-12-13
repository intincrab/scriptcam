import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createCanvas, loadImage, type Canvas, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { Compositor, drawBackground } from './compose.ts';
import type { Look } from './look.ts';
import { mkvFrame, mkvHeader } from './mkv.ts';
import { feed, pipeTo, write } from './proc.ts';
import { sceneFrame, type Scene } from './scene-frame.ts';
import type { Box, Size } from './types.ts';

/** A recorded take, planned and ready to draw. */
export interface TakeSource {
  /** The take's out folder: scene sources are relative to it. */
  outDir: string;
  scene: Scene;
  look: Look;
  viewport: Size;
  deviceScaleFactor: number;
  /** The background image, an absolute path, when the look names one. */
  backdrop?: string;
}

/** A take shown from scene frame `from` on. */
export interface TakeShot {
  take: TakeSource;
  from: number;
  /** Shown above the window instead of the take's own window labels. */
  label?: string;
}

/**
 * A stretch of the output video, `frames` long from output frame `start`. Clips that
 * overlap crossfade: the later one fades in over the earlier.
 */
export type Clip =
  | ({ kind: 'take'; start: number; frames: number } & TakeShot)
  | { kind: 'side'; start: number; frames: number; shots: TakeShot[] }
  | { kind: 'title'; start: number; frames: number; title: string; sub?: string; look: Look; backdrop?: string };

/** Keep the frame of one take at output frame `tick` as a still, drawn alone in its usual layout. */
export interface StillRequest {
  tick: number;
  key: string;
  clip: number;
  /** For a side-by-side clip, which of its shots. */
  shot: number;
}

/** One stretch of the finished video, drawn and encoded on its own. */
export interface PartJob {
  /** Every clip of the video, by index; clips outside this part are null. */
  clips: (Clip | null)[];
  size: Size;
  /** Output frames from (inclusive) to (exclusive). */
  from: number;
  to: number;
  fps: number;
  /** The MP4 to write. */
  file: string;
  stills: StillRequest[];
  ffmpeg: string;
  /** Encoder threads for this part. */
  threads: number;
}

export interface PartResult {
  stills: [key: string, still: { jpeg: Buffer; outT: number }][];
}

/** x264 settings for every part: `veryfast` is about twice as fast as `medium` on screen footage, at no cost in size. */
export const X264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18'];

/** Windows side by side, each at its page's aspect ratio, as large as the padding allows. */
export function sideRects(look: Look, viewports: Size[]): Box[] {
  const { width: W, height: H } = look.size;
  const pad = Math.round(Math.min(W, H) * look.padding);
  const gap = Math.round(pad * 0.6);
  const n = viewports.length;
  const cellW = (W - 2 * pad - gap * (n - 1)) / n;
  // Room above for the label pills.
  const cellH = H - 2 * pad - Math.round(H * 0.05);
  const sizes = viewports.map((v) => {
    let w = cellW;
    let h = (w * v.height) / v.width;
    if (h > cellH) {
      h = cellH;
      w = (h * v.width) / v.height;
    }
    return { w: Math.round(w), h: Math.round(h) };
  });
  const total = sizes.reduce((s, z) => s + z.w, 0) + gap * (n - 1);
  let x = Math.round((W - total) / 2);
  return sizes.map((z) => {
    const box = { x, y: Math.round((H - z.h) / 2 + H * 0.02), width: z.w, height: z.h };
    x += z.w + gap;
    return box;
  });
}

/** Draws one take's frames through a compositor, decoding the next captured frame ahead. */
class TakeDrawer {
  readonly compositor: Compositor;
  private readonly shot: TakeShot;
  private loaded = -1;
  private image: Image | undefined;
  private next: { source: number; image: Promise<Image> } | undefined;
  private frame: Omit<Parameters<Compositor['draw']>[0], 'source'> | undefined;
  private key: string | undefined;
  /** The key of the frame on the canvas now. */
  private painted: string | undefined;

  private constructor(shot: TakeShot, compositor: Compositor) {
    this.shot = shot;
    this.compositor = compositor;
  }

  static async create(shot: TakeShot, layout: ConstructorParameters<typeof Compositor>[4] = {}): Promise<TakeDrawer> {
    const t = shot.take;
    const backdrop = t.backdrop && !layout.shareWith ? await loadImage(t.backdrop) : undefined;
    return new TakeDrawer(shot, new Compositor(t.look, t.viewport, t.deviceScaleFactor, backdrop, layout));
  }

  private decode(source: number): Promise<Image> {
    const { outDir, scene } = this.shot.take;
    return readFile(path.join(outDir, scene.sources[source]!)).then((bytes) => loadImage(bytes));
  }

  /**
   * Gets scene frame `k` (held on the last frame past the end) ready to paint, and says whether
   * it looks any different from the frame painted last: a still page shows the same frame for
   * many ticks, and drawing it again would give the same pixels.
   */
  async prepare(k: number): Promise<boolean> {
    const { scene } = this.shot.take;
    const f = sceneFrame(scene, k);
    if (f.source !== this.loaded || !this.image) {
      this.image = this.next?.source === f.source ? await this.next.image : await this.decode(f.source);
      this.loaded = f.source;
      let upcoming: number | undefined;
      for (let j = Math.max(0, k + 1); j < scene.rows.length; j++) {
        const s = scene.rows[j]![0];
        if (s !== f.source) {
          upcoming = s;
          break;
        }
      }
      this.next = upcoming === undefined ? undefined : { source: upcoming, image: this.decode(upcoming) };
    }
    this.frame = {
      crop: f.crop,
      cursor: f.cursor,
      ripples: f.ripples,
      chip: f.chip,
      label: this.shot.label ?? f.label,
      callouts: f.callouts,
      ...(f.caption ? { caption: f.caption } : {}),
    };
    this.key = `${f.source} ${JSON.stringify(this.frame)}`;
    return this.key !== this.painted;
  }

  /** Paints the prepared frame on the compositor's canvas. */
  paint(): void {
    this.compositor.draw({ source: this.image!, ...this.frame! });
    this.painted = this.key;
  }

  /** Draws scene frame `k`, unless the canvas already shows it; says whether it drew. */
  async draw(k: number): Promise<boolean> {
    if (!(await this.prepare(k))) return false;
    this.paint();
    return true;
  }
}

/** Draws a clip at its own frame `local` (0 = the clip's first). */
interface ClipDrawer {
  canvas: Canvas;
  /** Draws, and says whether the canvas changed: false when it already showed this frame. */
  draw(local: number): Promise<boolean>;
  /** A still of one of its takes at `local`, as that take looks on its own. */
  still(shot: number, local: number): Promise<Canvas>;
}

const offset = (s: TakeShot, local: number) => s.from + local;

async function takeDrawer(clip: Extract<Clip, { kind: 'take' }>): Promise<ClipDrawer> {
  const d = await TakeDrawer.create(clip);
  return {
    canvas: d.compositor.canvas,
    draw: (local) => d.draw(offset(clip, local)),
    async still(_shot, local) {
      await d.draw(offset(clip, local));
      return d.compositor.canvas;
    },
  };
}

async function sideDrawer(clip: Extract<Clip, { kind: 'side' }>, size: Size): Promise<ClipDrawer> {
  const look = { ...clip.shots[0]!.take.look, size };
  const rects = sideRects(look, clip.shots.map((s) => s.take.viewport));
  const first = await TakeDrawer.create(clip.shots[0]!, { window: rects[0]!, shadows: rects });
  const rest: TakeDrawer[] = [];
  for (const [i, shot] of clip.shots.slice(1).entries()) {
    rest.push(await TakeDrawer.create(shot, { window: rects[i + 1]!, shareWith: first.compositor }));
  }
  const solo = new Map<number, TakeDrawer>();
  return {
    canvas: first.compositor.canvas,
    async draw(local) {
      // The windows share one canvas, and only the first draws the background: when any
      // window changes, all are painted again.
      let changed = await first.prepare(offset(clip.shots[0]!, local));
      for (const [i, d] of rest.entries()) changed = (await d.prepare(offset(clip.shots[i + 1]!, local))) || changed;
      if (!changed) return false;
      first.paint();
      for (const d of rest) d.paint();
      return true;
    },
    async still(shot, local) {
      let d = solo.get(shot);
      if (!d) solo.set(shot, (d = await TakeDrawer.create(clip.shots[shot]!)));
      await d.draw(offset(clip.shots[shot]!, local));
      return d.compositor.canvas;
    },
  };
}

async function titleDrawer(clip: Extract<Clip, { kind: 'title' }>, fps: number): Promise<ClipDrawer> {
  const { width: W, height: H } = clip.look.size;
  const base = createCanvas(W, H);
  const bctx = base.getContext('2d');
  drawBackground(bctx, clip.look, clip.backdrop ? await loadImage(clip.backdrop) : undefined);
  if (clip.backdrop) {
    // A picture is busy and often light: darken it so white text reads, most at the centre.
    const shade = bctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W * 0.65);
    shade.addColorStop(0, 'rgba(12, 10, 24, 0.62)');
    shade.addColorStop(1, 'rgba(12, 10, 24, 0.4)');
    bctx.fillStyle = shade;
    bctx.fillRect(0, 0, W, H);
  }
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  let painted: number | undefined;
  return {
    canvas,
    async draw(local) {
      // The text rises into place and fades in over the first 600 ms, then holds.
      const p = Math.min(1, (local * 1000) / fps / 600);
      const e = 1 - (1 - p) ** 3;
      if (e === painted) return false;
      ctx.drawImage(base, 0, 0);
      drawTitle(ctx, W, H, clip.title, clip.sub, e, (1 - e) * H * 0.025);
      painted = e;
      return true;
    },
    still: async () => canvas,
  };
}

const FONT = '-apple-system, "SF Pro Display", "Segoe UI", "Helvetica Neue", Arial, system-ui, sans-serif';

function drawTitle(ctx: SKRSContext2D, W: number, H: number, title: string, sub: string | undefined, alpha: number, dy: number): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff';
  ctx.shadowColor = 'rgba(20, 16, 60, 0.45)';
  ctx.shadowBlur = H * 0.03;
  const lines = title.split('\n');
  // Shrink until the widest line fits in 84% of the frame.
  let size = Math.round(H * 0.085);
  for (;;) {
    ctx.font = `700 ${size}px ${FONT}`;
    if (size <= 12 || Math.max(...lines.map((l) => ctx.measureText(l).width)) <= W * 0.84) break;
    size = Math.round(size * 0.92);
  }
  const lineH = size * 1.15;
  const subSize = Math.round(H * 0.034);
  const block = lines.length * lineH + (sub ? subSize * 2.2 : 0);
  let y = H / 2 - block / 2 + lineH / 2 + dy;
  for (const l of lines) {
    ctx.fillText(l, W / 2, y);
    y += lineH;
  }
  if (sub) {
    ctx.font = `500 ${subSize}px ${FONT}`;
    ctx.globalAlpha = alpha * 0.88;
    ctx.fillText(sub, W / 2, y - lineH / 2 + subSize * 1.6);
  }
  ctx.restore();
}

async function clipDrawer(clip: Clip, size: Size, fps: number): Promise<ClipDrawer> {
  if (clip.kind === 'take') return takeDrawer(clip);
  if (clip.kind === 'side') return sideDrawer(clip, size);
  return titleDrawer(clip, fps);
}

/** Draws output frames [from, to) and encodes them to `file`. */
export async function renderPart(job: PartJob): Promise<PartResult> {
  const { size, fps } = job;
  const stills: PartResult['stills'] = [];
  const wanted = new Map<number, StillRequest[]>();
  for (const r of job.stills) wanted.set(r.tick, [...(wanted.get(r.tick) ?? []), r]);
  const mix = createCanvas(size.width, size.height);
  const mixCtx = mix.getContext('2d');
  const drawers = new Map<number, ClipDrawer>();
  const enc = pipeTo(job.ffmpeg, [
    '-y',
    '-loglevel', 'error',
    // Raw RGBA frames with timestamps (see mkv.ts); fps repeats a frame until the next one arrives.
    '-f', 'matroska',
    '-i', '-',
    '-vf', `format=yuv420p,fps=${fps}`,
    ...X264,
    '-threads', String(job.threads),
    '-frames:v', String(job.to - job.from),
    job.file,
  ]);

  /** The finished frame from the clips' canvases: one as it is, none as black, two crossfading. */
  const frameOf = (k: number, active: [number, Clip][], canvases: Canvas[]): Canvas => {
    if (canvases.length === 1) return canvases[0]!;
    if (canvases.length === 0) {
      mixCtx.fillStyle = '#000';
      mixCtx.fillRect(0, 0, size.width, size.height);
      return mix;
    }
    // A crossfade: the later clip over the earlier, more opaque each frame.
    const [, a] = active[0]!;
    const [, b] = active[1]!;
    const overlap = Math.max(1, a.start + a.frames - b.start);
    mixCtx.globalAlpha = 1;
    mixCtx.drawImage(canvases[0]!, 0, 0);
    mixCtx.globalAlpha = Math.min(1, (k - b.start + 0.5) / overlap);
    mixCtx.drawImage(canvases[1]!, 0, 0);
    mixCtx.globalAlpha = 1;
    return mix;
  };
  // The last frame sent, and the clips it showed.
  let last: { pixels: Buffer; clips: string } | undefined;
  await feed(enc, async () => {
    await write(enc.stdin, mkvHeader(size.width, size.height));
    for (let k = job.from; k < job.to; k++) {
      const active: [number, Clip][] = [];
      for (const [i, c] of job.clips.entries()) if (c && k >= c.start && k < c.start + c.frames) active.push([i, c]);
      // Clips that ended are dropped, with their images.
      for (const i of drawers.keys()) if (!active.some(([j]) => j === i)) drawers.delete(i);
      const canvases: Canvas[] = [];
      let changed = false;
      for (const [i, c] of active) {
        let d = drawers.get(i);
        if (!d) drawers.set(i, (d = await clipDrawer(c, size, fps)));
        changed = (await d.draw(k - c.start)) || changed;
        canvases.push(d.canvas);
      }
      const clips = active.map(([i]) => i).join(' ');
      // A frame no clip changed is the last one again, and goes unsent: the encoder repeats
      // it. The part's final frame is always sent, so the part ends where it should.
      const same = canvases.length < 2 && !changed && last?.clips === clips;
      if (!same || k === job.to - 1) {
        const pixels = same ? last!.pixels : frameOf(k, active, canvases).data();
        last = { pixels, clips };
        await write(enc.stdin, mkvFrame(((k - job.from) * 1e9) / fps, pixels.length));
        await write(enc.stdin, pixels);
      }
      for (const r of wanted.get(k) ?? []) {
        const c = job.clips[r.clip]!;
        const d = drawers.get(r.clip)!;
        const canvas = await d.still(r.shot, k - c.start);
        stills.push([r.key, { jpeg: canvas.encodeSync('jpeg', 82), outT: Math.round((k * 1000) / fps) }]);
      }
      // Each frame's pixels and decoded images are native memory that is freed in finalizers,
      // which only run when the event loop turns. Without this, a part grows by 8 MB a frame
      // until it finishes (5 GB for 600 frames).
      await nextTurn();
    }
  });
  return { stills };
}

if (!isMainThread && (workerData as { scriptcamPart?: PartJob } | null)?.scriptcamPart) {
  const job = (workerData as { scriptcamPart: PartJob }).scriptcamPart;
  // Stills are copied, not transferred: Skia's buffers can't move between threads, and there are few.
  renderPart(job)
    .then((result) => parentPort!.postMessage({ ok: true, result }))
    .catch((err: unknown) => parentPort!.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) }));
}
