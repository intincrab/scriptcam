import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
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

async function jpeg(file: string, maxWidth: number, quality: number): Promise<string> {
  const img = await loadImage(await readFile(file));
  const scale = Math.min(1, maxWidth / img.width);
  const canvas = createCanvas(Math.round(img.width * scale), Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return `data:image/jpeg;base64,${(await canvas.encode('jpeg', quality)).toString('base64')}`;
}

async function buildPage(drafts: DraftScreen[], look: Look, title: string, credit: boolean, base: string): Promise<string> {
  // Each frame once: steps often share one.
  const files: string[] = [];
  const screens: Screen[] = drafts.map(({ frame, ...s }) => {
    if (!frame) return s;
    let i = files.indexOf(frame);
    if (i < 0) i = files.push(frame) - 1;
    return { ...s, image: i };
  });
  const images: string[] = [];
  for (const f of files) images.push(await jpeg(f, MAX_IMAGE_WIDTH, 82));
  let background: string;
  if (typeof look.background === 'string') {
    // Named relative to the script, as in the video.
    const bg = path.resolve(base, look.background);
    background = await jpeg(bg, 1600, 70).then(
      (url) => `url("${url}") center / cover`,
      () => '#17151f',
    );
  } else {
    background = `linear-gradient(135deg, ${look.background[0]}, ${look.background[1]})`;
  }
  return walkthroughPage({ title, screens, images, accent: look.accent, background, credit });
}
