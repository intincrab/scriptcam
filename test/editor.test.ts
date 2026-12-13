import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Edits } from '../src/edits.ts';
import { startEditor, type Editor, type EditorState } from '../src/editor.ts';
import { record } from '../src/record.ts';
import type { Track } from '../src/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), 'scriptcam-edit-'));
let editor: Editor;
let base: URL;
let token: string;

before(async () => {
  // Two spoken lines, two marks and a click; the voice is a tone, so this runs anywhere.
  await record({ script: path.join(here, 'fixtures/tone.take.ts'), outDir: out, fps: 30 });
  editor = await startEditor({ outDir: out });
  base = new URL(editor.url);
  token = base.searchParams.get('token')!;
});
after(async () => {
  await editor?.close();
  rmSync(out, { recursive: true, force: true });
});

/** A request to the editor; `host` overrides the Host header. */
function call(pathname: string, opts: { method?: string; body?: unknown; token?: string | null; host?: string; range?: string } = {}) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (opts.token !== null) headers['x-scriptcam-token'] = opts.token ?? token;
    if (opts.host) headers.host = opts.host;
    if (opts.range) headers.range = opts.range;
    const req = request({ host: base.hostname, port: base.port, path: pathname, method: opts.method ?? 'GET', headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(opts.body === undefined ? undefined : JSON.stringify(opts.body));
  });
}

const durationOf = () => (JSON.parse(readFileSync(path.join(out, 'track.json'), 'utf8')) as Track).render!.durationMs;

test('only the address it printed gets in: the token, on this host', async () => {
  assert.equal((await call('/', { token: null })).status, 403);
  assert.equal((await call('/?token=wrong', { token: null })).status, 403);
  assert.equal((await call('/api/state', { host: `attacker.example:${base.port}` })).status, 403);
  const page = await call(`/?token=${token}`, { token: null });
  assert.equal(page.status, 200);
  assert.match(page.body, /scriptcam edit/);
  // Nothing outside the out folder, and nothing hidden in it.
  assert.equal((await call(`/media/..%2F..%2Fetc%2Fpasswd?token=${token}`)).status, 403);
  assert.equal((await call(`/media/.hidden?token=${token}`)).status, 403);
});

test('it serves the video in ranges, so it can be scrubbed', async () => {
  const res = await call(`/media/video.mp4?token=${token}`, { range: 'bytes=0-99' });
  assert.equal(res.status, 206);
  assert.equal(Buffer.byteLength(res.body, 'latin1') > 0, true);
});

test('edits render without filming again, and undoing them brings the take back', async () => {
  const state = JSON.parse((await call('/api/state')).body) as EditorState;
  const filmed = durationOf();
  const says = state.recording.events.flatMap((e, i) => (e.kind === 'say' ? [i] : []));
  assert.equal(says.length, 2);
  const edits: Edits = {
    version: 1,
    recording: state.recording.startedAt,
    trim: { start: 200 },
    marks: [{ t: 0, label: 'The team' }],
    say: { [String(says[1])]: { text: 'Invite someone new.' } },
    look: { cursor: false, speedUpIdle: false },
  };
  const res = await call('/api/render', { method: 'POST', body: { edits } });
  assert.equal(res.status, 200, res.body);
  const done = JSON.parse(res.body) as { ms: number; warnings: string[]; state: EditorState };
  assert.deepEqual(done.warnings, []);
  // The changed line was spoken again and the captions and chapters follow the edits;
  // the first line, which the trim cuts into, is left out.
  const line = done.state.edits.say![String(says[1])]!;
  assert.ok(line.file?.startsWith('voice/') && (line.ms ?? 0) > 0, JSON.stringify(line));
  assert.match(readFileSync(path.join(out, 'captions.srt'), 'utf8'), /Invite someone new\./);
  assert.equal(readFileSync(path.join(out, 'chapters.txt'), 'utf8').trim(), '0:00 The team');
  assert.ok(existsSync(path.join(out, 'track.original.json')));
  // Pauses play at normal speed now, so the video is longer, less the trimmed 200 ms.
  const edited = durationOf();
  assert.notEqual(edited, filmed);
  assert.equal(done.state.recording.events.length, state.recording.events.length, 'the page still sees the recording as filmed');

  const undone = await call('/api/render', { method: 'POST', body: { reset: true } });
  assert.equal(undone.status, 200, undone.body);
  assert.equal(existsSync(path.join(out, 'edits.json')), false);
  assert.equal(durationOf(), filmed);
  assert.match(readFileSync(path.join(out, 'chapters.txt'), 'utf8'), /Team/);
});

test('edits for another recording are refused, and bad ones are cleaned up', async () => {
  const stale = await call('/api/render', { method: 'POST', body: { edits: { version: 1, recording: 'earlier' } } });
  assert.equal(stale.status, 500);
  assert.match(stale.body, /earlier recording/);
  const bad = await call('/api/render', { method: 'POST', body: { edits: { version: 2 } } });
  assert.equal(bad.status, 500);
});
