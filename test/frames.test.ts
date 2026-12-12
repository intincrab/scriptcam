import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { record } from '../src/record.ts';
import type { Box, ClickEvent, ScrollEvent, Track, TypeEvent } from '../src/types.ts';
import { measured } from './fixtures/framed.take.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), 'scriptcam-frames-'));
let track: Track;

before(async () => {
  const result = await record({ script: path.join(here, 'fixtures/framed.take.ts'), outDir: out, fps: 30, noVideo: true });
  track = JSON.parse(readFileSync(result.track, 'utf8')) as Track;
});
after(() => rmSync(out, { recursive: true, force: true }));

const near = (a: Box, b: Box | undefined, what: string) => {
  assert.ok(b, `${what} was not measured`);
  for (const k of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(a[k] - b[k]) < 1, `${what}.${k}: ${a[k]} vs ${b[k]}`);
};

test('actions in a nested iframe are logged on the page, where the video shows them', () => {
  const clicks = track.events.filter((e): e is ClickEvent => e.kind === 'click');
  const note = clicks.find((c) => c.target.label === 'Write a note');
  const go = clicks.find((c) => c.target.label === 'Go');
  assert.ok(note && go, `clicks: ${clicks.map((c) => c.target.label).join(', ')}`);
  near(note.target.box, measured.note, 'note');
  near(go.target.box, measured.go, 'go');
  // The pointer is on the page too: inside the box it clicked.
  for (const c of [note, go]) {
    const b = c.target.box;
    assert.ok(c.x >= b.x && c.x <= b.x + b.width && c.y >= b.y && c.y <= b.y + b.height, `${c.target.label} pointer outside its box`);
  }
  const typed = track.events.find((e): e is TypeEvent => e.kind === 'type');
  assert.ok(typed);
  near(typed.target.box, measured.note, 'typed field');
});

test('scrolling the framed document is logged as the iframe scrolling', () => {
  const scrolls = track.events.filter((e): e is ScrollEvent => e.kind === 'scroll');
  assert.ok(scrolls.length > 0, 'no scroll logged');
  const s = scrolls[0]!;
  assert.equal(s.target?.tag, 'iframe');
  assert.equal(s.target?.label, 'The app');
  assert.ok(s.to.y - s.from.y >= 250, `scrolled ${s.to.y - s.from.y} px`);
});
