import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas';
import { resolveLook, type Look, type LookOptions } from './look.ts';
import type { StepRecord, StepsReport } from './steps.ts';
import type { Box, Size, Track } from './types.ts';
import { walkthroughPage } from './walkthrough-page.ts';

/** One screen of a walkthrough, as the page reads it. */
export interface Screen {
  kind: 'step' | 'title' | 'end';
  /** Index into the page's images. */
  image?: number;
  /** Width over height of the page in the image. */
  aspect?: number;
  /** The element to click, as percentages of the page: x, y, width, height. */
  box?: [number, number, number, number];
  /** `click`: the viewer clicks the element to go on. `next`: a Next button does. */
  action?: 'click' | 'next';
  /** Dim more of the page around the element, as a spotlight does. */
  spot?: boolean;
  text: string;
  /** The mark this step falls under, shown above its text. */
  chapter?: string;
  sub?: string;
}

/** A screen before its image is encoded: the frame file it shows. */
export type DraftScreen = Omit<Screen, 'image'> & { frame?: string };

export interface WalkthroughOptions {
  /** A take's out folder, written by `record`, or a reel's, written by `reel`. */
  outDir: string;
  /** The look of the take or reel, for its accent colour and background. */
  look?: LookOptions;
  /** Shown at the top and as the page's title. Default: from the reel's first title card or the take's name. */
  title?: string;
  /** File name in the out folder. Default walkthrough.html. */
  file?: string;
  /** Show a small "Made with scriptcam" link. Default true. */
  credit?: boolean;
}

export interface WalkthroughResult {
  file: string;
  /** Screens in it, title cards and the last screen included. */
  screens: number;
  bytes: number;
}

/** Widest image kept, px: sharp on a retina laptop without making the file huge. */
const MAX_IMAGE_WIDTH = 2048;

/**
 * Writes a click-through walkthrough of a take or reel as one HTML file with its
 * images inside: each step shows the page as it was just before, with the element
 * to click highlighted and the step's narration or label beside it.
 */
export async function writeWalkthrough(opts: WalkthroughOptions): Promise<WalkthroughResult> {
  const outDir = path.resolve(opts.outDir);
  const reelFile = path.join(outDir, 'reel.json');
  const isReel = await readFile(reelFile, 'utf8').then(
    () => true,
    () => false,
  );
  const { screens, title, base } = isReel ? await reelScreens(outDir) : await takeScreens(outDir);
  const look = resolveLook(opts.look);
  const file = path.join(outDir, opts.file ?? 'walkthrough.html');
  const html = await buildPage(screens, look, opts.title ?? title, opts.credit ?? true, base);
  await writeFile(file, html);
  return { file, screens: screens.length, bytes: Buffer.byteLength(html) };
}

interface TakeData {
  track: Track;
  steps: StepRecord[];
}

async function readTake(dir: string): Promise<TakeData> {
  const track = JSON.parse(await readFile(path.join(dir, 'track.json'), 'utf8')) as Track;
  const report = JSON.parse(await readFile(path.join(dir, 'steps.json'), 'utf8').catch(() => {
    throw new Error(`${dir} has no steps.json: render it first`);
  })) as StepsReport;
  return { track, steps: report.steps };
}

/** The captured frame showing the page at recording time `t`. */
function frameAt(track: Track, dir: string, t: number): string {
  let f = track.frames[0]!;
  for (const fr of track.frames) {
    if (fr.t > t) break;
    f = fr;
  }
  return path.join(dir, f.file);
}

const pct = (b: Box, v: Size): [number, number, number, number] => {
  const r = (n: number) => Math.round(n * 100) / 100;
  return [r((b.x / v.width) * 100), r((b.y / v.height) * 100), r((b.width / v.width) * 100), r((b.height / v.height) * 100)];
};

/**
 * Steps of one take as screens. For a reel, `only` keeps those step numbers and
 * `span` the narration within the part of the recording the reel shows.
 */
export function stepScreens(dir: string, { track, steps }: TakeData, only?: Set<number>, span?: { from: number; to: number }): DraftScreen[] {
  const { byStep } = narration(track, steps, span);
  const notes = new Map(track.events.flatMap((e) => (e.kind === 'callout' && e.text ? [[e.t, e.text] as const] : [])));
  const aspect = track.viewport.width / track.viewport.height;
  const screens: DraftScreen[] = [];
  let chapter: string | undefined;
  for (const s of steps) {
    if (s.mark) chapter = s.mark;
    const said = byStep.get(s.n) ?? [];
    if (only && !only.has(s.n)) continue;
    const box = s.box;
    const onPage =
      box && box.width >= 1 && box.height >= 1 && box.x + box.width > 0 && box.y + box.height > 0 && box.x < track.viewport.width && box.y < track.viewport.height;
    const clickable = onPage && s.kind !== 'callout';
    // A callout or spotlight shows the page while it's up; anything else, the page just before.
    const at = s.kind === 'callout' ? s.t + 100 : Math.max(0, s.t - 30);
    const label = s.label.replace(/^Type \d+ characters? into /, 'Type into ');
    // A callout's own note leads; what was said while it showed follows.
    const note = s.kind === 'callout' ? notes.get(s.t) : undefined;
    const text = note ?? (said.length ? said.join(' ') : label);
    const sub = note && said.length ? said.join(' ') : undefined;
    screens.push({
      kind: 'step',
      frame: frameAt(track, dir, at),
      aspect,
      ...(onPage ? { box: pct(box, track.viewport) } : {}),
      action: clickable ? 'click' : 'next',
      ...(s.kind === 'callout' && s.label.startsWith('Spotlight') ? { spot: true } : {}),
      text,
      ...(sub ? { sub } : {}),
      ...(chapter ? { chapter } : {}),
    });
  }
  return screens;
}

/** What a walkthrough shows, and the folder its script is in: a background image is named relative to it. */
interface Drafts {
  screens: DraftScreen[];
  title: string;
  base: string;
}

/**
 * Which step each spoken line belongs to: the callout showing when it starts, or
 * else the step it leads into. Lines after the last step are `after`.
 */
function narration(track: Track, steps: StepRecord[], span?: { from: number; to: number }): { byStep: Map<number, string[]>; after: string[] } {
  const callouts = track.events.flatMap((e) => (e.kind === 'callout' ? [e] : []));
  const byStep = new Map<number, string[]>();
  const after: string[] = [];
  for (const e of track.events) {
    if (e.kind !== 'say' || (span && (e.t < span.from - 50 || e.t >= span.to))) continue;
    const up = callouts.filter((c) => c.t <= e.t + 50 && e.t < c.end).at(-1);
    const step = (up && steps.find((s) => s.kind === 'callout' && Math.abs(s.t - up.t) < 1)) ?? steps.find((s) => s.t >= e.t - 50);
    if (step) byStep.set(step.n, [...(byStep.get(step.n) ?? []), e.text]);
    else after.push(e.text);
  }
  return { byStep, after };
}

async function takeScreens(dir: string): Promise<Drafts> {
  const data = await readTake(dir);
  const screens = stepScreens(dir, data);
  const { after } = narration(data.track, data.steps);
  screens.push({
    kind: 'end',
    frame: path.join(dir, data.track.frames.at(-1)!.file),
    aspect: data.track.viewport.width / data.track.viewport.height,
    text: after.length ? after.join(' ') : "That's it",
  });
  return { screens, title: titleFrom(data.track.script), base: path.dirname(path.resolve(dir, data.track.script)) };
}

/** "../examples/tasks.take.ts" → "Tasks". */
function titleFrom(script: string): string {
  const name = path.basename(script).replace(/(\.take|\.reel)?\.[cm]?[jt]s$/, '').replace(/[-_]+/g, ' ').trim();
  return name ? name[0]!.toUpperCase() + name.slice(1) : 'Walkthrough';
}

interface ReelJson {
  script: string;
  clips: { kind: 'take' | 'side' | 'title'; t: number; end: number; takes?: string[]; spans?: { take: string; from: number; to: number }[]; title?: string }[];
  steps: { take: string; n: number; t: number }[];
}

async function reelScreens(dir: string): Promise<Drafts> {
  const reel = JSON.parse(await readFile(path.join(dir, 'reel.json'), 'utf8')) as ReelJson;
  const takes = new Map<string, TakeData>();
  for (const name of new Set(reel.steps.map((s) => s.take))) takes.set(name, await readTake(path.join(dir, name)));
  // Title cards and steps, in the order the reel shows them.
  const items: ({ t: number; title: string; sub?: string } | { t: number; take: string; n: number })[] = [
    ...reel.clips.flatMap((c) => (c.kind === 'title' && c.title ? [{ t: c.t, title: c.title }] : [])),
    ...reel.steps.map((s) => ({ t: s.t, take: s.take, n: s.n })),
  ].sort((a, b) => a.t - b.t);
  const screens: DraftScreen[] = [];
  for (const item of items) {
    if ('title' in item) {
      screens.push({ kind: 'title', text: item.title });
      continue;
    }
    const data = takes.get(item.take)!;
    // The clip showing this step: the last to start by its time.
    const clip = reel.clips.filter((c) => c.t <= item.t && c.spans?.some((s) => s.take === item.take)).at(-1);
    const span = clip?.spans?.find((s) => s.take === item.take);
    screens.push(...stepScreens(path.join(dir, item.take), data, new Set([item.n]), span));
  }
  const lastTake = reel.steps.at(-1)?.take;
  if (lastTake) {
    const data = takes.get(lastTake)!;
    screens.push({
      kind: 'end',
      frame: path.join(dir, lastTake, data.track.frames.at(-1)!.file),
      aspect: data.track.viewport.width / data.track.viewport.height,
      text: "That's it",
    });
  }
  const first = reel.clips.find((c) => c.kind === 'title')?.title;
  return { screens, title: first ?? titleFrom(reel.script), base: path.dirname(path.resolve(dir, reel.script)) };
}

/** Side of a tile, px at the size the pictures are kept. */
const TILE = 64;
/** A tile is one already kept when no channel of any pixel in it differs by more than this. */
const SAME_TILE = 2;
/** JPEG quality the pictures used to have: each AVIF is made at least as faithful. */
const SCREEN_JPEG = 82;
const BACKGROUND_JPEG = 70;

/** How the page puts each picture together from tiles of the images. */
export interface Tiles {
  /** Side of a tile, px. */
  size: number;
  width: number;
  height: number;
  /**
   * For each image, where its tiles come from, row by row: runs of [image, count] for
   * tiles of that image in the same place, or [-1 - picture, count, dy] for tiles of an
   * earlier picture `dy` px lower, as when the page scrolled.
   */
  from: number[][];
}

interface Drawn {
  canvas: Canvas;
  px: Uint8ClampedArray;
}

async function drawn(file: string, maxWidth: number): Promise<Drawn> {
  const img = await loadImage(await readFile(file));
  const scale = Math.min(1, maxWidth / img.width);
  const canvas = createCanvas(Math.round(img.width * scale), Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { canvas, px: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
}

type Rect = [x0: number, y0: number, x1: number, y1: number];

/** Summed squared error of `img` against `px` over `rects`. */
async function error(img: Buffer, px: Uint8ClampedArray, width: number, height: number, rects: Rect[]): Promise<number> {
  const c = createCanvas(width, height);
  const ctx = c.getContext('2d');
  ctx.drawImage(await loadImage(img), 0, 0);
  const got = ctx.getImageData(0, 0, width, height).data;
  let sum = 0;
  for (const [x0, y0, x1, y1] of rects) {
    for (let y = y0; y < y1; y++) {
      for (let o = (y * width + x0) * 4, end = (y * width + x1) * 4; o < end; o += 4) {
        const r = got[o]! - px[o]!,
          g = got[o + 1]! - px[o + 1]!,
          b = got[o + 2]! - px[o + 2]!;
        sum += r * r + g * g + b * b;
      }
    }
  }
  return sum;
}

/**
 * `canvas` as AVIF at the lowest quality whose error against `px` over `rects` is no
 * more than a JPEG of `whole` at `jpegQuality` would have: as faithful as the JPEG it
 * replaces, picture by picture, whatever the picture is.
 */
async function avif(canvas: Canvas, whole: Canvas, px: Uint8ClampedArray, rects: Rect[], jpegQuality: number): Promise<string> {
  const { width, height } = canvas;
  const budget = await error(await whole.encode('jpeg', jpegQuality), px, width, height, rects);
  const encode = (quality: number) => canvas.encode('avif', { quality, speed: 6 });
  let lo = 1,
    hi = 100,
    best = await encode(100);
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const img = await encode(mid);
    if ((await error(img, px, width, height, rects)) <= budget) {
      hi = mid;
      best = img;
    } else lo = mid + 1;
  }
  return `data:image/avif;base64,${best.toString('base64')}`;
}

/** Whether `b`'s pixels x0..x1 × y0..y1 are `a`'s, `dy` rows lower in `a`. */
function sameTile(a: Uint8ClampedArray, b: Uint8ClampedArray, width: number, x0: number, y0: number, x1: number, y1: number, dy = 0): boolean {
  for (let y = y0; y < y1; y++) {
    for (let o = (y * width + x0) * 4, p = o + dy * width * 4, end = (y * width + x1) * 4; o < end; o += 4, p += 4) {
      if (Math.abs(a[p]! - b[o]!) > SAME_TILE || Math.abs(a[p + 1]! - b[o + 1]!) > SAME_TILE || Math.abs(a[p + 2]! - b[o + 2]!) > SAME_TILE) return false;
    }
  }
  return true;
}

/** The row of a tile with the most detail, to look for it by; undefined for a tile of one colour. */
function keyRow(px: Uint8ClampedArray, width: number, x0: number, y0: number, x1: number, y1: number): number | undefined {
  let best: number | undefined,
    most = 0;
  for (let y = y0; y < y1; y++) {
    let detail = 0;
    for (let o = (y * width + x0) * 4 + 4, end = (y * width + x1) * 4; o < end; o += 4) detail += Math.abs(px[o]! - px[o - 4]!) + Math.abs(px[o + 1]! - px[o - 3]!) + Math.abs(px[o + 2]! - px[o - 2]!);
    if (detail > most) [best, most] = [y, detail];
  }
  return best;
}

/** How far up or down an earlier picture has this tile, as when the page scrolled: [picture, dy], latest picture and nearest place first. */
function shifted(pics: Drawn[], px: Uint8ClampedArray, width: number, height: number, x0: number, y0: number, x1: number, y1: number): [number, number] | undefined {
  const key = keyRow(px, width, x0, y0, x1, y1);
  if (key === undefined) return undefined;
  const rowMatches = (a: Uint8ClampedArray, dy: number) => sameTile(a, px, width, x0, key, x1, key + 1, dy);
  for (let m = pics.length - 1; m >= 0; m--) {
    const a = pics[m]!.px;
    for (let d = 1; d < height; d++) {
      for (const dy of [d, -d]) {
        if (y0 + dy < 0 || y1 + dy > height) continue;
        if (rowMatches(a, dy) && sameTile(a, px, width, x0, y0, x1, y1, dy)) return [m, dy];
      }
    }
  }
  return undefined;
}

/**
 * The frames as AVIF images, each tile kept once: steps mostly change a small part
 * of the page, so an image holds only the tiles no earlier image had, and the page
 * puts each picture together from them. `of` maps each frame to its image.
 */
async function pictures(files: string[], maxWidth: number): Promise<{ images: string[]; of: number[]; tiles?: Tiles }> {
  const frames: Drawn[] = [];
  for (const f of files) frames.push(await drawn(f, maxWidth));
  const width = frames[0]?.canvas.width ?? 0,
    height = frames[0]?.canvas.height ?? 0;
  if (frames.some((f) => f.canvas.width !== width || f.canvas.height !== height)) {
    // Frames of different sizes: each whole.
    const images: string[] = [];
    for (const f of frames) images.push(await avif(f.canvas, f.canvas, f.px, [[0, 0, f.canvas.width, f.canvas.height]], SCREEN_JPEG));
    return { images, of: frames.map((_, i) => i) };
  }
  const cols = Math.ceil(width / TILE),
    rows = Math.ceil(height / TILE);
  // For each tile, the images holding a version of it.
  const held: number[][] = Array.from({ length: cols * rows }, () => []);
  const owner: Drawn[] = [];
  const maps: (number | string)[][] = [];
  const images: string[] = [];
  const of: number[] = [];
  for (const frame of frames) {
    const n = images.length;
    // Each tile's source: an image's own tile, or `picture:dy`.
    const map: (number | string)[] = [];
    const layer = createCanvas(width, height);
    const ctx = layer.getContext('2d');
    const fresh: Rect[] = [];
    for (let ty = 0; ty < rows; ty++) {
      for (let tx = 0; tx < cols; tx++) {
        const x0 = tx * TILE,
          y0 = ty * TILE,
          x1 = Math.min(width, x0 + TILE),
          y1 = Math.min(height, y0 + TILE);
        const k = ty * cols + tx;
        const from = held[k]!.find((m) => sameTile(owner[m]!.px, frame.px, width, x0, y0, x1, y1));
        if (from !== undefined) {
          map.push(from);
          continue;
        }
        const moved = shifted(owner, frame.px, width, height, x0, y0, x1, y1);
        if (moved) {
          map.push(`${moved[0]}:${moved[1]}`);
          continue;
        }
        map.push(n);
        fresh.push([x0, y0, x1, y1]);
        ctx.drawImage(frame.canvas, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
      }
    }
    // The same picture as an earlier image: that image.
    const same = fresh.length === 0 ? maps.findIndex((m) => m.every((v, i) => v === map[i])) : -1;
    if (same >= 0) {
      of.push(same);
      continue;
    }
    for (let k = 0; k < map.length; k++) if (map[k] === n) held[k]!.push(n);
    owner.push(frame);
    maps.push(map);
    images.push(await avif(layer, frame.canvas, frame.px, fresh, SCREEN_JPEG));
    of.push(n);
  }
  // Runs, row by row: [image, count] or [-1 - picture, count, dy].
  const from = maps.map((map) => {
    const runs: number[] = [];
    let last: number | string | undefined,
      at = -1;
    for (const v of map) {
      if (v === last) {
        runs[at]!++;
        continue;
      }
      last = v;
      if (typeof v === 'number') runs.push(v, 1);
      else {
        const [m, dy] = v.split(':').map(Number) as [number, number];
        runs.push(-1 - m, 1, dy);
      }
      at = typeof v === 'number' ? runs.length - 1 : runs.length - 2;
    }
    return runs;
  });
  return { images, of, tiles: { size: TILE, width, height, from } };
}

async function buildPage(drafts: DraftScreen[], look: Look, title: string, credit: boolean, base: string): Promise<string> {
  // Each frame once: steps often share one.
  const files: string[] = [];
  const at = drafts.map(({ frame }) => {
    if (!frame) return undefined;
    let i = files.indexOf(frame);
    if (i < 0) i = files.push(frame) - 1;
    return i;
  });
  const { images, of, tiles } = await pictures(files, MAX_IMAGE_WIDTH);
  const screens: Screen[] = drafts.map(({ frame: _frame, ...s }, k) => (at[k] === undefined ? s : { ...s, image: of[at[k]!]! }));
  let background: string;
  if (typeof look.background === 'string') {
    // Named relative to the script, as in the video.
    const bg = path.resolve(base, look.background);
    background = await readFile(bg)
      .then(async (buf) => {
        const img = await loadImage(buf);
        const scale = Math.min(1, 1600 / img.width);
        const canvas = createCanvas(Math.round(img.width * scale), Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        return `url("${await avif(canvas, canvas, px, [[0, 0, canvas.width, canvas.height]], BACKGROUND_JPEG)}") center / cover`;
      })
      .catch(() => '#17151f');
  } else {
    background = `linear-gradient(135deg, ${look.background[0]}, ${look.background[1]})`;
  }
  return walkthroughPage({ title, screens, images, ...(tiles ? { tiles } : {}), accent: look.accent, background, credit });
}
