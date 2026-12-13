import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planCamera } from '../src/camera.ts';
import { applyEdits, editLook, trim, type Edits } from '../src/edits.ts';
import type { Track, TrackEvent } from '../src/types.ts';

const target = (label: string, x = 100) => ({ tag: 'button', label, selector: `#${label}`, box: { x, y: 100, width: 80, height: 30 } });

function track(): Track {
  const events: TrackEvent[] = [
    { kind: 'mark', t: 0, label: 'Open' },
    { kind: 'click', t: 1000, x: 140, y: 115, button: 0, target: target('one') },
    { kind: 'say', t: 1500, end: 3500, text: 'Hello there.', file: 'voice/a.wav' },
    { kind: 'mark', t: 4000, label: 'Second' },
    { kind: 'callout', t: 4500, end: 6000, style: 'callout', text: 'Look here', target: target('two', 600) },
    { kind: 'click', t: 7000, x: 640, y: 115, button: 0, target: target('two', 600) },
    { kind: 'type', t: 8000, end: 9500, chars: 5, target: target('field', 300) },
  ];
  return {
    version: 1,
    tool: { name: 'scriptcam', version: 'test' },
    script: 'x.take.ts',
    startedAt: '2026-01-01T00:00:00.000Z',
    durationMs: 10_000,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    frameSize: { width: 1280, height: 800 },
    frames: [0, 2000, 4000, 6000, 8000].map((t) => ({ file: `frames/${t}.jpg`, t })),
    events,
    cursor: [0, 2500, 5000, 9000].map((t) => ({ t, x: t / 10, y: 100 })),
    problems: [{ t: 3000, kind: 'console', message: 'oops' }],
  };
}

const edits = (more: Partial<Edits> = {}): Edits => ({ version: 1, recording: '2026-01-01T00:00:00.000Z', ...more });

test('trimming keeps the frame on screen at the start, and moves every time to start at 0', () => {
  const t = trim(track(), 3000, 8500);
  assert.equal(t.durationMs, 5500);
  assert.deepEqual(t.frames.map((f) => [f.file, f.t]), [['frames/2000.jpg', 0], ['frames/4000.jpg', 1000], ['frames/6000.jpg', 3000], ['frames/8000.jpg', 5000]]);
  assert.deepEqual(t.cursor.map((c) => c.t), [0, 2000]);
  assert.deepEqual(t.problems.map((p) => p.t), [0]);
  // The spoken line cut off by the start is left out; the chapter in force carries on from 0;
  // typing that runs past the end stops there.
  assert.deepEqual(t.events.map((e) => [e.kind, e.t, 'end' in e ? e.end : undefined]), [
    ['mark', 0, undefined],
    ['mark', 1000, undefined],
    ['callout', 1500, 3000],
    ['click', 4000, undefined],
    ['type', 5000, 5500],
  ]);
  assert.equal((t.events[0] as Extract<TrackEvent, { kind: 'mark' }>).label, 'Open');
  assert.throws(() => trim(track(), 5000, 5200), /at least 500 ms/);
});

test('edits rename chapters, change callouts and lines, and keep the camera wide where asked', () => {
  const t = applyEdits(
    track(),
    edits({
      marks: [{ t: 7000, label: 'Click two' }, { t: 0, label: ' Start ' }, { t: 2000, label: '  ' }],
      noZoom: [5],
      callouts: { '4': { text: 'New note' } },
      say: { '2': { text: 'Hi.', file: 'voice/b.wav', ms: 800 } },
    }),
  );
  const marks = t.events.filter((e) => e.kind === 'mark').map((e) => [e.t, (e as Extract<TrackEvent, { kind: 'mark' }>).label]);
  assert.deepEqual(marks, [[0, 'Start'], [7000, 'Click two']]);
  // A mark at the same moment as an action comes before it.
  const at7 = t.events.filter((e) => e.t === 7000).map((e) => e.kind);
  assert.deepEqual(at7, ['mark', 'click']);
  const callout = t.events.find((e) => e.kind === 'callout') as Extract<TrackEvent, { kind: 'callout' }>;
  assert.equal(callout.text, 'New note');
  const say = t.events.find((e) => e.kind === 'say') as Extract<TrackEvent, { kind: 'say' }>;
  assert.deepEqual([say.text, say.file, say.end], ['Hi.', 'voice/b.wav', 2300]);
  assert.equal(t.events.find((e) => e.kind === 'click' && e.t === 7000)?.zoom, false);
  // The recording itself is untouched.
  assert.equal(track().events.length, 7);

  const removed = applyEdits(track(), edits({ callouts: { '4': { remove: true } }, say: { '2': { text: 'Captions only' } } }));
  assert.equal(removed.events.some((e) => e.kind === 'callout'), false);
  const captionOnly = removed.events.find((e) => e.kind === 'say') as Extract<TrackEvent, { kind: 'say' }>;
  assert.deepEqual([captionOnly.text, captionOnly.file, captionOnly.end], ['Captions only', 'voice/a.wav', 3500]);
});

test('edits made on another recording are refused', () => {
  assert.throws(() => applyEdits(track(), { version: 1, recording: 'earlier' }), /earlier recording/);
});

test('the camera does not zoom in on an action the edits keep wide', () => {
  const t = track();
  const zooms = (events: TrackEvent[]) => planCamera(events, t.viewport).filter((k) => k.reason === 'focus').length;
  const all = zooms(t.events);
  const wide = zooms(applyEdits(t, edits({ noZoom: t.events.flatMap((e, i) => (e.kind === 'say' || e.kind === 'mark' ? [] : [i])) })).events);
  assert.ok(all > 0);
  assert.equal(wide, 0);
});

test("look edits go over the take's look", () => {
  const look = { camera: { maxZoom: 2, margin: 100 }, cursor: true, accent: '#f00' };
  assert.deepEqual(editLook(look, { camera: { maxZoom: 1.4 }, cursor: false, speedUpIdle: false }), {
    camera: { maxZoom: 1.4, margin: 100 },
    cursor: false,
    accent: '#f00',
    speedUpIdle: false,
  });
  assert.deepEqual(editLook({ camera: false }, { camera: { maxZoom: 1.5 } }), { camera: { maxZoom: 1.5 } });
  assert.equal(editLook(look, undefined), look);
});
