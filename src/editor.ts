import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { readEdits, readOriginal, type Edits } from './edits.ts';
import { editorPage } from './editor-page.ts';
import type { LookOptions } from './look.ts';
import { Narrator, type VoiceOptions } from './narration.ts';
import { loadTake } from './record.ts';
import { render } from './render.ts';
import type { Track } from './types.ts';

export interface EditorOptions {
  /** A take's out folder, holding track.json. */
  outDir: string;
  /** Port on 127.0.0.1. Default: a free one. */
  port?: number;
  /** Used instead of the take script's look and voice, for tests and when the script has moved. */
  look?: LookOptions;
  voice?: VoiceOptions;
}

export interface Editor {
  url: string;
  close(): Promise<void>;
}

/** What the page shows: the recording as filmed, its edits, and the last render. */
export interface EditorState {
  name: string;
  recording: Pick<Track, 'startedAt' | 'durationMs' | 'viewport' | 'events'>;
  edits: Edits;
  render?: { durationMs: number; fps: number; timeline: NonNullable<Track['render']>['timeline']; video: string };
  look: LookOptions;
}

const TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.wav': 'audio/wav',
  '.json': 'application/json',
};

/**
 * Serves a page on 127.0.0.1 for changing a take without filming it again: trim, zooms,
 * chapters, callout and caption text, and parts of the look. Each Render writes
 * edits.json and renders the take with it.
 */
export async function startEditor(opts: EditorOptions): Promise<Editor> {
  const outDir = path.resolve(opts.outDir);
  const first = await readOriginal(outDir);
  const take = await loadTake(path.resolve(outDir, first.script), first.test ? { test: first.test } : {}).catch(() => undefined);
  const look = opts.look ?? take?.config.look ?? {};
  const voice = opts.voice ?? take?.config.voice;
  const token = randomBytes(16).toString('hex');
  let busy: Promise<unknown> = Promise.resolve();

  const state = async (): Promise<EditorState> => {
    const recording = await readOriginal(outDir);
    const edits = (await readEdits(outDir)) ?? { version: 1, recording: recording.startedAt };
    const current = JSON.parse(await readFile(path.join(outDir, 'track.json'), 'utf8')) as Track;
    const file = current.render?.file;
    const version = file ? (await stat(path.join(outDir, file)).catch(() => undefined))?.mtimeMs : undefined;
    return {
      name: path.basename(outDir),
      recording: { startedAt: recording.startedAt, durationMs: recording.durationMs, viewport: recording.viewport, events: recording.events },
      edits,
      look,
      ...(current.render && file && version
        ? { render: { durationMs: current.render.durationMs, fps: current.render.fps, timeline: current.render.timeline, video: `${file}?v=${Math.round(version)}` } }
        : {}),
    };
  };

  /** Writes the edits (none, to reset) and renders with them, one render at a time. */
  const apply = (edits: Edits | undefined): Promise<{ ms: number; warnings: string[] }> => {
    const job = busy.then(async () => {
      const started = performance.now();
      const warnings: string[] = [];
      const recording = await readOriginal(outDir);
      if (edits) {
        if (edits.recording !== recording.startedAt) throw new Error('These edits are for an earlier recording: reload the page.');
        await speakChanges(edits, recording, outDir, voice, warnings);
        await writeFile(path.join(outDir, 'edits.json'), JSON.stringify(edits, null, 2) + '\n');
      } else {
        await rm(path.join(outDir, 'edits.json'), { force: true });
      }
      const current = JSON.parse(await readFile(path.join(outDir, 'track.json'), 'utf8')) as Track;
      const hadWalkthrough = await stat(path.join(outDir, 'walkthrough.html')).then(() => true, () => false);
      await render({ outDir, look, fps: current.render?.fps ?? 60, gif: Boolean(current.render?.gif), walkthrough: hadWalkthrough });
      return { ms: Math.round(performance.now() - started), warnings };
    });
    busy = job.catch(() => {});
    return job;
  };

  const server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: message }));
    });
  });
  let hosts = new Set<string>();

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://x');
    // Only this machine's browser, by the address printed: no other site can reach in.
    if (!hosts.has(req.headers.host ?? '')) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    const given = url.searchParams.get('token') ?? req.headers['x-scriptcam-token'];
    if (given !== token) {
      res.writeHead(403, { 'content-type': 'text/plain' }).end('Open the address scriptcam edit printed.');
      return;
    }
    if (url.pathname === '/' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(editorPage(token));
      return;
    }
    if (url.pathname === '/api/state' && req.method === 'GET') return json(res, await state());
    if (url.pathname === '/api/render' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req)) as { edits?: Edits; reset?: boolean };
      const result = await apply(body.reset ? undefined : checkEdits(body.edits));
      return json(res, { ...result, state: await state() });
    }
    if (url.pathname.startsWith('/media/') && req.method === 'GET') return media(decodeURIComponent(url.pathname.slice('/media/'.length)), req, res);
    res.writeHead(404).end('Not found');
  }

  async function media(rel: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const file = path.resolve(outDir, rel);
    if (!file.startsWith(outDir + path.sep) || /(^|[\\/])\./.test(rel)) {
      res.writeHead(403).end();
      return;
    }
    const info = await stat(file).catch(() => undefined);
    if (!info?.isFile()) {
      res.writeHead(404).end();
      return;
    }
    const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    // Ranges, so the video can be scrubbed.
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (range) {
      const start = range[1] ? Number(range[1]) : Math.max(0, info.size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1;
      if (start > end || start >= info.size) {
        res.writeHead(416, { 'content-range': `bytes */${info.size}` }).end();
        return;
      }
      res.writeHead(206, { 'content-type': type, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${info.size}`, 'accept-ranges': 'bytes', 'cache-control': 'no-store' });
      createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { 'content-type': type, 'content-length': info.size, 'accept-ranges': 'bytes', 'cache-control': 'no-store' });
    createReadStream(file).pipe(res);
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  return {
    url: `http://127.0.0.1:${port}/?token=${token}`,
    close: async () => {
      await busy;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** Speaks lines whose words changed again, in the take's voice. Keeps the old voice if that fails. */
async function speakChanges(edits: Edits, recording: Track, outDir: string, voice: VoiceOptions | undefined, warnings: string[]): Promise<void> {
  if (!edits.say) return;
  const narrator = new Narrator(outDir, voice);
  for (const [id, line] of Object.entries(edits.say)) {
    const e = recording.events[Number(id)];
    if (e?.kind !== 'say') {
      delete edits.say[id];
      continue;
    }
    const text = line.text.trim();
    if (!text || text === e.text) {
      delete edits.say[id];
      continue;
    }
    line.text = text;
    try {
      const spoken = await narrator.speak(text);
      line.file = spoken.file;
      line.ms = spoken.ms;
      const slot = e.end - e.t;
      if (spoken.ms > slot + 250) {
        warnings.push(`"${short(text)}" takes ${((spoken.ms - slot) / 1000).toFixed(1)} s longer to say than the line it replaces, so it runs into what follows.`);
      }
    } catch (err) {
      delete line.file;
      delete line.ms;
      warnings.push(`Kept the old voice for "${short(text)}", with the new captions: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** Checks edits sent by the page, keeping only fields of the right kind. */
export function checkEdits(raw: unknown): Edits {
  const e = raw as Partial<Edits> | undefined;
  if (!e || e.version !== 1 || typeof e.recording !== 'string') throw new Error('edits must have version 1 and the recording they are for');
  const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
  const out: Edits = { version: 1, recording: e.recording };
  if (e.trim) {
    const start = num(e.trim.start);
    const end = num(e.trim.end);
    if (start !== undefined || end !== undefined) out.trim = { ...(start !== undefined ? { start } : {}), ...(end !== undefined ? { end } : {}) };
  }
  if (Array.isArray(e.noZoom)) out.noZoom = e.noZoom.filter((i): i is number => Number.isInteger(i));
  if (Array.isArray(e.marks)) {
    out.marks = e.marks.flatMap((m) => (num(m?.t) !== undefined && typeof m.label === 'string' ? [{ t: m.t, label: m.label.slice(0, 200) }] : []));
  }
  if (e.callouts && typeof e.callouts === 'object') {
    out.callouts = {};
    for (const [k, v] of Object.entries(e.callouts)) {
      if (!/^\d+$/.test(k) || !v) continue;
      out.callouts[k] = { ...(typeof v.text === 'string' ? { text: v.text.slice(0, 500) } : {}), ...(v.remove === true ? { remove: true } : {}) };
    }
  }
  if (e.say && typeof e.say === 'object') {
    out.say = {};
    for (const [k, v] of Object.entries(e.say)) if (/^\d+$/.test(k) && typeof v?.text === 'string') out.say[k] = { text: v.text.slice(0, 2000) };
  }
  if (e.look && typeof e.look === 'object') {
    const l = e.look;
    out.look = {};
    if (l.camera === false) out.look.camera = false;
    else if (l.camera && num(l.camera.maxZoom) !== undefined) out.look.camera = { maxZoom: Math.min(4, Math.max(1, l.camera.maxZoom!)) };
    if (l.speedUpIdle === false) out.look.speedUpIdle = false;
    else if (l.speedUpIdle && num(l.speedUpIdle.speed) !== undefined) out.look.speedUpIdle = { speed: Math.min(20, Math.max(1, l.speedUpIdle.speed!)) };
    for (const k of ['cursor', 'keys', 'captions'] as const) if (typeof l[k] === 'boolean') out.look[k] = l[k];
  }
  return out;
}

function json(res: ServerResponse, body: unknown): void {
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > 2_000_000) throw new Error('request too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const short = (text: string) => (text.length > 40 ? `${text.slice(0, 39)}…` : text);
