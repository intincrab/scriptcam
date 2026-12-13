import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createCanvas, loadImage, type Image } from '@napi-rs/canvas';
import { chipText } from './compose.ts';
import type { Box, PageProblem, Size, Track, TrackEvent } from './types.ts';

/** One thing the script did, as an agent or reviewer would describe it. */
export interface Step {
  n: number;
  kind: Exclude<TrackEvent['kind'], 'mark' | 'say'>;
  /** e.g. `Click "Add"`, `Type 21 characters into "Add a task"`. */
  label: string;
  /** The nearest mark before this step, if any. */
  mark?: string;
  selector?: string;
  box?: Box;
  /** When the action started, recording ms. */
  t: number;
  /** The moment that shows its result: shortly after it ends, before the next step starts. */
  at: number;
}

export type IssueKind = 'error' | 'blank' | 'offscreen' | 'clipped' | 'hidden';

export interface Issue {
  kind: IssueKind;
  step?: number;
  message: string;
}

export interface StepRecord extends Step {
  /** Output-video time of the still, ms. */
  outT: number;
  /** The finished frame at that moment, relative to the out folder. */
  still: string;
  /** The page around the element at full capture resolution, relative to the out folder. */
  crop: string;
  /** 128×80 greyscale thumbnail of the page (base64), to tell whether the UI changed between takes. */
  print: string;
}

export interface StepsReport {
  version: 1;
  steps: StepRecord[];
  issues: Issue[];
  sheet: string;
}

/** A click this soon before a change or typing in the same element merges into it, ms. */
const MERGE_MS = 1500;
/** A page that loads this soon after its tab opened is that tab's page, ms. */
const NEW_TAB_LOAD_MS = 3000;
/** Time after an action before its result is judged, ms. */
const RESULT_DELAY = 350;

const quote = (s: string | undefined) => (s ? `"${s}"` : 'the page');

/** Turns the action log into numbered steps with plain-language labels. */
export function pickSteps(events: TrackEvent[], durationMs: number): Step[] {
  const steps: Step[] = [];
  let mark: string | undefined;
  // A new tab usually loads its page just after it opens: that is one step.
  let opened: Step | undefined;
  let openedWindow: string | undefined;
  for (const e of events) {
    // Spoken lines aren't actions.
    if (e.kind === 'say') continue;
    if (e.kind === 'navigate' && opened && e.t - opened.t <= NEW_TAB_LOAD_MS) {
      opened.label = openedWindow ? `Open ${shortUrl(e.url)} in the ${openedWindow} window` : `Open ${shortUrl(e.url)} in a new tab`;
      opened.at = e.t + 300;
      opened = undefined;
      continue;
    }
    if (e.kind !== 'mark') opened = undefined;
    if (e.kind === 'mark') {
      mark = e.label;
      continue;
    }
    const base = { n: steps.length + 1, t: e.t, at: 0, ...(mark ? { mark } : {}) };
    mark = undefined;
    const end = 'end' in e ? e.end : e.t;
    switch (e.kind) {
      case 'click':
        steps.push({ ...base, kind: e.kind, label: `Click ${quote(e.target.label ?? e.target.tag)}`, selector: e.target.selector, box: e.target.box, at: end });
        break;
      case 'type':
        steps.push({
          ...base,
          kind: e.kind,
          label: `Type ${e.chars} character${e.chars === 1 ? '' : 's'} into ${quote(e.target.label)}`,
          selector: e.target.selector,
          box: e.target.box,
          at: end,
        });
        break;
      case 'change': {
        const label =
          e.state === 'checked'
            ? `Check ${quote(e.target.label)}`
            : e.state === 'unchecked'
              ? `Uncheck ${quote(e.target.label)}`
              : `Choose ${e.option ? `"${e.option}"` : 'an option'} in ${quote(e.target.label)}`;
        steps.push({ ...base, kind: e.kind, label, selector: e.target.selector, box: e.target.box, at: end });
        break;
      }
      case 'key':
        steps.push({
          ...base,
          kind: e.kind,
          label: `Press ${chipText(e.key)}`,
          ...(e.target ? { selector: e.target.selector, box: e.target.box } : {}),
          at: end,
        });
        break;
      case 'scroll': {
        const dy = Math.round(e.to.y - e.from.y);
        const dx = Math.round(e.to.x - e.from.x);
        const dir = Math.abs(dy) >= Math.abs(dx) ? (dy >= 0 ? 'down' : 'up') : dx >= 0 ? 'right' : 'left';
        steps.push({ ...base, kind: e.kind, label: `Scroll ${dir} ${Math.max(Math.abs(dx), Math.abs(dy))} px`, at: end });
        break;
      }
      case 'navigate':
        steps.push({ ...base, kind: e.kind, label: `Open ${shortUrl(e.url)}`, at: end + 300 });
        break;
      case 'callout': {
        const what = e.style === 'spotlight' ? `Spotlight ${quote(e.target.label ?? e.target.tag)}` : `Point at ${quote(e.target.label ?? e.target.tag)}`;
        // Judged once the overlay has faded in.
        steps.push({ ...base, kind: e.kind, label: e.text ? `${what}: ${e.text}` : what, box: e.target.box, at: Math.min(e.end, e.t + 450) });
        break;
      }
      case 'tab': {
        const blank = !e.url || e.url === 'about:blank';
        const label = e.window
          ? e.opened
            ? `Open the ${e.window} window`
            : `Switch to the ${e.window} window`
          : e.opened
            ? blank ? 'Open a new tab' : `Open ${shortUrl(e.url)} in a new tab`
            : `Go back to the tab with ${shortUrl(e.url)}`;
        const step: Step = { ...base, kind: e.kind, label, at: end + 300 };
        steps.push(step);
        if (e.opened) opened = step;
        openedWindow = e.window;
        break;
      }
    }
  }
  // A click that only focuses a field or ticks a box is part of the step it leads to.
  for (let i = steps.length - 2; i >= 0; i--) {
    const s = steps[i]!;
    const next = steps[i + 1]!;
    if (s.kind === 'click' && (next.kind === 'change' || next.kind === 'type') && next.selector === s.selector && next.t - s.at < MERGE_MS) {
      steps.splice(i, 1);
      next.t = s.t;
      if (s.mark && !next.mark) next.mark = s.mark;
    }
  }
  steps.forEach((s, i) => (s.n = i + 1));

  // Judge each step a moment after it ends, but before the next one starts.
  steps.forEach((s, i) => {
    const next = steps[i + 1];
    let at = s.at + RESULT_DELAY;
    if (next) at = Math.min(at, Math.max(s.at, next.t - 30));
    s.at = Math.min(Math.ceil(Math.max(at, s.t)), durationMs);
  });
  return steps;
}

/** Path and hash route only: a query string can hold a token, even in a track recorded before they were dropped. */
function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + (/^#\/[^?=&]*$/.test(u.hash) ? u.hash : '') || '/';
  } catch {
    return url;
  }
}

/** The app's own errors, each pinned to the step that was running when it happened. */
export function problemIssues(steps: Step[], problems: PageProblem[]): Issue[] {
  return problems.map((p) => {
    const step = steps.findLast((s) => s.t <= p.t);
    const what = p.kind === 'exception' ? 'Uncaught error' : p.kind === 'console' ? 'Console error' : p.kind === 'http' ? 'Request returned' : 'Request failed';
    const where = p.url ? ` (${p.url})` : '';
    const when = step ? `During step ${step.n} (${step.label})` : 'Before the first step';
    return { kind: 'error', ...(step ? { step: step.n } : {}), message: `${when}: ${what} ${p.message}${where}` };
  });
}

/** Problems a reviewer would catch at a glance, found from the log alone. */
export function boxIssues(steps: Step[], viewport: Size): Issue[] {
  const issues: Issue[] = [];
  for (const s of steps) {
    const b = s.box;
    if (!b) continue;
    if (b.width < 1 || b.height < 1) {
      issues.push({ kind: 'hidden', step: s.n, message: `Step ${s.n} (${s.label}) acted on an element with no size` });
      continue;
    }
    const outside = b.x + b.width <= 0 || b.y + b.height <= 0 || b.x >= viewport.width || b.y >= viewport.height;
    const partly = b.x < 0 || b.y < 0 || b.x + b.width > viewport.width || b.y + b.height > viewport.height;
    if (outside) issues.push({ kind: 'offscreen', step: s.n, message: `Step ${s.n} (${s.label}) happened outside the visible page` });
    else if (partly) issues.push({ kind: 'clipped', step: s.n, message: `Step ${s.n} (${s.label}) acted on an element cut off by the window edge` });
  }
  return issues;
}

/** The region to crop around a step: the element plus room, at least a readable size, inside the page. */
export function cropRegion(box: Box | undefined, viewport: Size): Box {
  if (!box || box.width < 1 || box.height < 1) return { x: 0, y: 0, width: viewport.width, height: viewport.height };
  const pad = 48;
  const width = Math.min(viewport.width, Math.max(box.width + 2 * pad, 320));
  const height = Math.min(viewport.height, Math.max(box.height + 2 * pad, 160));
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return {
    x: Math.round(Math.min(viewport.width - width, Math.max(0, cx - width / 2))),
    y: Math.round(Math.min(viewport.height - height, Math.max(0, cy - height / 2))),
    width: Math.round(width),
    height: Math.round(height),
  };
}

/** Mean and spread of a greyscale buffer. */
function stats(gray: Uint8Array): { mean: number; sd: number } {
  let sum = 0;
  for (const v of gray) sum += v;
  const mean = sum / gray.length;
  let sq = 0;
  for (const v of gray) sq += (v - mean) ** 2;
  return { mean, sd: Math.sqrt(sq / gray.length) };
}

function grayThumb(image: Image, w: number, h: number): Uint8Array {
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.drawImage(image, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.round(0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!);
  }
  return out;
}

/** A cell counts as changed when its grey level moves by more than this. */
const CELL_DELTA = 24;

/** Print size: each cell covers 10×10 px of a 1280×800 page, fine enough to see a reworded heading. */
const PRINT = { width: 128, height: 80 };

/**
 * How different two prints are: the number of cells that clearly changed.
 * Counting cells rather than averaging keeps a small real change (a renamed
 * button) from drowning in the page around it. Prints of different sizes
 * count as entirely changed.
 */
export function printDiff(a: string, b: string): number {
  const x = Buffer.from(a, 'base64');
  const y = Buffer.from(b, 'base64');
  if (x.length !== y.length) return Math.max(x.length, y.length);
  let changed = 0;
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i]! - y[i]!) > CELL_DELTA) changed++;
  return changed;
}

/** A step's crop of the page (PNG bytes) and its print: both come from the recording alone. */
export interface StepCrop {
  crop: Buffer;
  print: Uint8Array;
}

/** Crops and prints every step from the recorded frames: they don't need the finished video. */
export async function cropSteps(outDir: string, track: Track, steps: Step[]): Promise<Map<number, StepCrop>> {
  const dpr = track.deviceScaleFactor;
  const frameAt = (t: number) => {
    let i = 0;
    while (i + 1 < track.frames.length && track.frames[i + 1]!.t <= t) i++;
    return track.frames[i]!;
  };
  const out = new Map<number, StepCrop>();
  for (const s of steps) {
    const frame = await loadImage(await readFile(path.join(outDir, frameAt(s.at).file)));
    const region = cropRegion(s.box, track.viewport);
    const scale = Math.min(1, 900 / (region.width * dpr));
    const crop = createCanvas(Math.round(region.width * dpr * scale), Math.round(region.height * dpr * scale));
    crop
      .getContext('2d')
      .drawImage(frame, region.x * dpr, region.y * dpr, region.width * dpr, region.height * dpr, 0, 0, crop.width, crop.height);
    out.set(s.n, { crop: crop.encodeSync('png'), print: grayThumb(frame, PRINT.width, PRINT.height) });
  }
  return out;
}

/**
 * Writes a crop and a print for every step, checks for blank pages, and lays
 * the stills out on one contact sheet. `stills` holds the finished frame
 * captured for each step during rendering, as JPEG bytes.
 */
export async function writeSteps(opts: {
  outDir: string;
  track: Track;
  steps: Step[];
  stills: Map<number, { jpeg: Buffer; outT: number }>;
  /** Where the page sits in the stills, for the contact sheet. Default: as the take's render put it. */
  window?: Box;
  /** The steps' crops and prints, if `cropSteps` already made them. */
  crops?: Promise<Map<number, StepCrop>>;
}): Promise<StepsReport> {
  const { outDir, track, steps, stills } = opts;
  const dir = path.join(outDir, 'steps');
  await mkdir(dir, { recursive: true });
  const records: StepRecord[] = [];
  const issues: Issue[] = [...problemIssues(steps, track.problems ?? []), ...boxIssues(steps, track.viewport)];
  const crops = await (opts.crops ?? cropSteps(outDir, track, steps));

  for (const s of steps) {
    const id = String(s.n).padStart(2, '0');
    const still = stills.get(s.n);
    const stillFile = `steps/${id}.jpg`;
    if (still) await writeFile(path.join(outDir, stillFile), still.jpeg);

    const { crop, print: thumb } = crops.get(s.n)!;
    const cropFile = `steps/${id}-crop.png`;
    await writeFile(path.join(outDir, cropFile), crop);

    if (stats(thumb).sd < 1) {
      issues.push({ kind: 'blank', step: s.n, message: `Step ${s.n} (${s.label}) left a blank page` });
    }
    records.push({ ...s, outT: still?.outT ?? 0, still: stillFile, crop: cropFile, print: Buffer.from(thumb).toString('base64') });
  }

  const sheet = 'steps/sheet.jpg';
  const flagged = new Set(issues.flatMap((i) => (i.step ? [i.step] : [])));
  await writeFile(path.join(outDir, sheet), await contactSheet(records, outDir, opts.window ?? track.render?.window, flagged));
  const report: StepsReport = { version: 1, steps: records, issues, sheet };
  await writeFile(path.join(outDir, 'steps.json'), JSON.stringify(report, null, 2) + '\n');
  return report;
}

/** Every step's finished frame in a grid, numbered and labelled, for a human or a model to scan. */
export async function contactSheet(steps: StepRecord[], outDir: string, window: Box | undefined, flagged: Set<number>): Promise<Buffer> {
  const cols = 3;
  const cellW = 560;
  // Only the app window: the background around it says nothing about the step.
  const src = window ? { x: window.x, y: window.y, width: window.width, height: window.height } : undefined;
  const imgH = Math.round(src ? (cellW * src.height) / src.width : (cellW * 9) / 16);
  const capH = 54;
  const gap = 16;
  const rows = Math.max(1, Math.ceil(steps.length / cols));
  const width = cols * cellW + (cols + 1) * gap;
  const height = rows * (imgH + capH) + (rows + 1) * gap;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f4f4f6';
  ctx.fillRect(0, 0, width, height);
  const font = '-apple-system, "SF Pro Text", "Segoe UI", "Helvetica Neue", Arial, system-ui, sans-serif';
  for (const [i, s] of steps.entries()) {
    const x = gap + (i % cols) * (cellW + gap);
    const y = gap + Math.floor(i / cols) * (imgH + capH + gap);
    try {
      const img = await loadImage(await readFile(path.join(outDir, s.still)));
      if (src) ctx.drawImage(img, src.x, src.y, src.width, src.height, x, y, cellW, imgH);
      else ctx.drawImage(img, x, y, cellW, imgH);
      ctx.strokeStyle = flagged.has(s.n) ? '#d92d20' : '#d4d4da';
      ctx.lineWidth = flagged.has(s.n) ? 4 : 1;
      ctx.strokeRect(x, y, cellW, imgH);
    } catch {
      ctx.fillStyle = '#ddd';
      ctx.fillRect(x, y, cellW, imgH);
    }
    ctx.fillStyle = flagged.has(s.n) ? '#d92d20' : '#16161d';
    ctx.font = `600 17px ${font}`;
    ctx.textBaseline = 'top';
    ctx.fillText(fit(ctx, `${s.n}. ${s.label}`, cellW - 70), x, y + imgH + 8);
    ctx.fillStyle = '#6b6b78';
    ctx.font = `14px ${font}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${(s.outT / 1000).toFixed(1)} s`, x + cellW, y + imgH + 10);
    ctx.textAlign = 'left';
    if (s.mark) ctx.fillText(fit(ctx, s.mark, cellW), x, y + imgH + 31);
  }
  return canvas.encodeSync('jpeg', 85);
}

function fit(ctx: { measureText(t: string): { width: number } }, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}
