import { followCamera, planCamera, viewRect, type CameraKey } from './camera.ts';
import { chipText, CURSOR_PATH } from './compose.ts';
import { CursorPath, cursorAt, RIPPLE_MS } from './cursor.ts';
import { windowRect, type Look } from './look.ts';
import { captionsFor } from './soundtrack.ts';
import { pickSteps } from './steps.ts';
import { Timeline } from './timeline.ts';
import { CURSOR_SCALE, type Scene, type SceneRow } from './scene-frame.ts';
import type { Track, TrackEvent } from './types.ts';

/** How long a shortcut chip stays up, ms of recording. */
const CHIP_MS = 1100;
/** How long the camera takes to settle after a key, ms: counts as activity, so it isn't sped up. */
const SETTLE_MS = 800;

const r1 = (x: number) => Math.round(x * 10) / 10;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** Plans the whole video: camera, timing, cursor and overlays, one row per output frame. */
export function buildScene(track: Track, look: Look, fps: number): { scene: Scene; timeline: Timeline; keys: CameraKey[] } {
  const { viewport } = track;
  if (track.frames.length === 0) throw new Error('the recording has no frames');

  const keys: CameraKey[] =
    look.camera === false
      ? [{ t: 0, view: { x: viewport.width / 2, y: viewport.height / 2, zoom: 1 }, reason: 'overview' }]
      : planCamera(track.events, viewport, look.camera);
  const timeline =
    look.speedUpIdle === false
      ? Timeline.identity(track.durationMs)
      : Timeline.compressIdle(track.durationMs, activity(track.events, keys), look.speedUpIdle);

  // The spring runs in output time so camera moves keep their speed in sped-up stretches.
  const frames = Math.max(1, Math.round((timeline.duration / 1000) * fps));
  const outTimes = Array.from({ length: frames }, (_, k) => (k * 1000) / fps);
  const views = followCamera(
    keys.map((k) => ({ ...k, t: timeline.toOutput(k.t) })),
    viewport,
    outTimes,
  );
  const cursorPath = new CursorPath(track.cursor, viewport);

  const rows: SceneRow[] = [];
  let source = 0;
  for (let k = 0; k < frames; k++) {
    const src = timeline.toSource(outTimes[k]!);
    while (source + 1 < track.frames.length && track.frames[source + 1]!.t <= src) source++;
    const crop = viewRect(views[k]!, viewport);
    const c = look.cursor ? cursorAt(cursorPath, track.events, src).cursor : undefined;
    rows.push([source, r1(crop.x), r1(crop.y), r1(crop.width), r1(crop.height), c ? r1(c.x) : null, c ? r1(c.y) : null, c ? r3(c.press) : null]);
  }

  const out = (t: number) => Math.round(timeline.toOutput(Math.min(t, track.durationMs)));
  const ripples = look.cursor
    ? track.events
        .filter((e): e is Extract<TrackEvent, { kind: 'click' }> => e.kind === 'click')
        .map((e) => ({ t: out(e.t), end: out(e.t + RIPPLE_MS), x: r1(e.x), y: r1(e.y) }))
    : [];
  const chips = look.keys
    ? track.events
        .filter((e): e is Extract<TrackEvent, { kind: 'key' }> => e.kind === 'key')
        .map((e, i, all) => {
          // A newer chip replaces the one still showing.
          const next = all[i + 1];
          const end = Math.min(e.t + CHIP_MS, next ? next.t : Infinity);
          return { t: out(e.t), end: out(end), text: chipText(e.key) };
        })
    : [];
  const steps = pickSteps(track.events, track.durationMs).map((s) => ({
    n: s.n,
    label: s.label,
    t: out(s.t),
    outT: Math.min(Math.round((Math.min(frames - 1, Math.round((timeline.toOutput(s.at) / 1000) * fps)) * 1000) / fps), Math.round(timeline.duration)),
  }));

  const callouts = track.events
    .filter((e): e is Extract<TrackEvent, { kind: 'callout' }> => e.kind === 'callout')
    .map((e) => ({
      t: out(e.t),
      end: out(e.end),
      style: e.style,
      ...(e.text ? { text: e.text } : {}),
      box: { x: r1(e.target.box.x), y: r1(e.target.box.y), width: r1(e.target.box.width), height: r1(e.target.box.height) },
    }));

  const voice = track.events
    .filter((e): e is Extract<TrackEvent, { kind: 'say' }> => e.kind === 'say')
    .map((e) => ({ t: out(e.t), end: out(e.end), text: e.text, file: e.file }));
  const captions = voice.flatMap((v) => captionsFor(v.text, v.t, v.end));

  // The window on camera: the first, then each one a tab event moves to.
  const labels: NonNullable<Scene['labels']> = [];
  if (look.labels && track.label) {
    let text = track.label;
    let from = 0;
    for (const e of track.events) {
      if (e.kind !== 'tab' || !e.window || e.window === text) continue;
      const at = out(e.t);
      if (at > from) labels.push({ t: from, end: at, text });
      text = e.window;
      from = at;
    }
    labels.push({ t: from, end: Math.round((frames * 1000) / fps), text });
  }

  const scene: Scene = {
    version: 1,
    fps,
    frames,
    durationMs: Math.round((frames * 1000) / fps),
    size: look.size,
    window: windowRect(look, viewport),
    radius: look.radius,
    background: typeof look.background === 'string' ? { image: look.background } : look.background,
    viewport,
    deviceScaleFactor: track.deviceScaleFactor,
    sources: track.frames.map((f) => f.file),
    rows,
    ripples,
    chips,
    ...(labels.length ? { labels } : {}),
    ...(callouts.length ? { callouts } : {}),
    ...(voice.length ? { voice, captions } : {}),
    steps,
    cursorPath: CURSOR_PATH,
    cursorScale: CURSOR_SCALE,
  };
  return { scene, timeline, keys };
}

/** Spans worth watching at normal speed: every action, and the camera settling after each key. */
function activity(events: TrackEvent[], keys: CameraKey[]): [number, number][] {
  const spans: [number, number][] = [];
  for (const e of events) spans.push([e.t, 'end' in e ? e.end : e.t]);
  for (const k of keys.slice(1)) spans.push([k.t, k.t + SETTLE_MS]);
  return spans;
}
