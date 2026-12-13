import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { CameraOptions } from './camera.ts';
import type { LookOptions } from './look.ts';
import type { IdleOptions } from './timeline.ts';
import type { Track, TrackEvent } from './types.ts';

/**
 * Changes to a take that need no new filming, kept in `<out>/edits.json` and applied by
 * every render. Times are in recording milliseconds, events are named by their index in
 * the recording's `track.json`, so a new recording starts without edits.
 */
export interface Edits {
  version: 1;
  /** `startedAt` of the recording these edits were made on. */
  recording: string;
  /** Keep only this stretch of the recording. */
  trim?: { start?: number; end?: number };
  /** Events the camera doesn't zoom in on. */
  noZoom?: number[];
  /** The chapters, replacing the take's own `mark()`s. */
  marks?: { t: number; label: string }[];
  /** New text for callouts and spotlights, or `remove` to leave one out. */
  callouts?: Record<string, { text?: string; remove?: boolean }>;
  /** New words for spoken lines: the captions, and the voice when `file` was spoken again. */
  say?: Record<string, { text: string; file?: string; ms?: number }>;
  /** Changes to the take's look. */
  look?: LookEdits;
}

export interface LookEdits {
  camera?: false | Pick<CameraOptions, 'maxZoom'>;
  speedUpIdle?: false | Pick<IdleOptions, 'speed'>;
  cursor?: boolean;
  keys?: boolean;
  captions?: boolean;
}

/** Shortest a trimmed take can be, ms. */
const MIN_TRIMMED_MS = 500;

const EDITS = 'edits.json';
const ORIGINAL = 'track.original.json';

/**
 * The recording as the next render should see it: `track.json`, or the untouched copy an
 * earlier edited render kept, with `edits.json` applied. Keeps that copy the first time.
 */
export async function readRecording(outDir: string): Promise<{ track: Track; edits?: Edits }> {
  const current = JSON.parse(await readFile(path.join(outDir, 'track.json'), 'utf8')) as Track;
  const original = await readJson<Track>(path.join(outDir, ORIGINAL));
  const kept = original?.startedAt === current.startedAt ? original : undefined;
  const base = kept ?? withoutRender(current);
  const edits = await readJson<Edits>(path.join(outDir, EDITS));
  if (!edits) return { track: base };
  if (!kept) await writeFile(path.join(outDir, ORIGINAL), JSON.stringify(base) + '\n');
  return { track: applyEdits(base, edits), edits };
}

/** The recording as filmed, without the edits: what `scriptcam edit` offers to change. */
export async function readOriginal(outDir: string): Promise<Track> {
  const current = JSON.parse(await readFile(path.join(outDir, 'track.json'), 'utf8')) as Track;
  const original = await readJson<Track>(path.join(outDir, ORIGINAL));
  return original?.startedAt === current.startedAt ? original : withoutRender(current);
}

export async function readEdits(outDir: string): Promise<Edits | undefined> {
  return readJson<Edits>(path.join(outDir, EDITS));
}

/** Applies edits to a recording. Throws when they were made on a different one. */
export function applyEdits(track: Track, edits: Edits): Track {
  if (edits.version !== 1) throw new Error(`edits.json has version ${String(edits.version)}; this scriptcam reads version 1`);
  if (edits.recording !== track.startedAt) {
    throw new Error('edits.json was made on an earlier recording of this take: delete it, or edit the new recording');
  }
  const noZoom = new Set(edits.noZoom ?? []);
  let events: TrackEvent[] = track.events.flatMap((e, i): TrackEvent[] => {
    const id = String(i);
    if (e.kind === 'mark' && edits.marks) return [];
    if (e.kind === 'callout') {
      const c = edits.callouts?.[id];
      if (c?.remove) return [];
      if (c?.text !== undefined) {
        const { text: _old, ...rest } = e;
        return [c.text.trim() ? { ...rest, text: c.text.trim() } : rest];
      }
    }
    if (e.kind === 'say') {
      const s = edits.say?.[id];
      if (s) return [{ ...e, text: s.text, ...(s.file && s.ms ? { file: s.file, end: e.t + s.ms } : {}) }];
    }
    return [noZoom.has(i) ? { ...e, zoom: false } : e];
  });
  if (edits.marks) {
    const marks = edits.marks
      .filter((m) => m.label.trim() && Number.isFinite(m.t))
      .map((m): TrackEvent => ({ kind: 'mark', t: Math.max(0, Math.min(track.durationMs, m.t)), label: m.label.trim() }));
    // Stable: a mark at the same moment as an action comes first, as `mark()` before it would.
    events = [...marks, ...events].map((e, k) => [e, k] as const).sort((a, b) => a[0].t - b[0].t || a[1] - b[1]).map(([e]) => e);
  }
  const edited: Track = { ...track, events };
  return edits.trim ? trim(edited, edits.trim.start ?? 0, edits.trim.end ?? track.durationMs) : edited;
}

/** Keeps the stretch from `start` to `end` of a recording, with its times moved to start at 0. */
export function trim(track: Track, start: number, end: number): Track {
  const s = Math.max(0, Math.min(start, track.durationMs));
  const e = Math.max(0, Math.min(end, track.durationMs));
  if (e - s < MIN_TRIMMED_MS) throw new Error(`the trimmed take would be ${Math.max(0, Math.round(e - s))} ms long; keep at least ${MIN_TRIMMED_MS} ms`);
  const inside = <T extends { t: number }>(x: T) => x.t >= s && x.t <= e;
  const shift = <T extends { t: number }>(x: T): T => ({ ...x, t: x.t - s });

  // The frame on screen at `start` becomes the first one.
  const before = track.frames.filter((f) => f.t < s).at(-1);
  const frames = track.frames.filter(inside).map(shift);
  if (before && (frames[0]?.t ?? Infinity) > 0) frames.unshift({ ...before, t: 0 });
  if (frames.length === 0) throw new Error('the trimmed take has no frames');

  // The chapter in force at `start` carries on from 0. Spoken lines cut off by the trim are left out.
  const carried = track.events.filter((x): x is Extract<TrackEvent, { kind: 'mark' }> => x.kind === 'mark' && x.t < s).at(-1);
  const events: TrackEvent[] = track.events
    .filter((x) => inside(x) && !(x.kind === 'say' && x.end > e))
    .map((x) => {
      const moved = shift(x);
      return 'end' in moved ? { ...moved, end: Math.min(moved.end, e) - s } : moved;
    });
  if (carried && !events.some((x) => x.kind === 'mark' && x.t === 0)) events.unshift({ ...carried, t: 0 });

  const cursorBefore = track.cursor.filter((c) => c.t < s).at(-1);
  const cursor = track.cursor.filter(inside).map(shift);
  if (cursorBefore && (cursor[0]?.t ?? Infinity) > 0) cursor.unshift({ ...cursorBefore, t: 0 });

  return {
    ...track,
    durationMs: e - s,
    frames,
    events,
    cursor,
    problems: track.problems.filter(inside).map(shift),
  };
}

/** The take's look with the edits' changes over it. */
export function editLook(look: LookOptions | undefined, edits: LookEdits | undefined): LookOptions | undefined {
  if (!edits) return look;
  const out: LookOptions = { ...look };
  if (edits.camera === false) out.camera = false;
  else if (edits.camera) out.camera = { ...(look?.camera || {}), ...edits.camera };
  if (edits.speedUpIdle === false) out.speedUpIdle = false;
  else if (edits.speedUpIdle) out.speedUpIdle = { ...(look?.speedUpIdle || {}), ...edits.speedUpIdle };
  if (edits.cursor !== undefined) out.cursor = edits.cursor;
  if (edits.keys !== undefined) out.keys = edits.keys;
  if (edits.captions !== undefined) out.captions = edits.captions;
  return out;
}

function withoutRender(track: Track): Track {
  const { render: _render, ...rest } = track;
  return rest;
}

async function readJson<T>(file: string): Promise<T | undefined> {
  const text = await readFile(file, 'utf8').catch(() => undefined);
  return text === undefined ? undefined : (JSON.parse(text) as T);
}
