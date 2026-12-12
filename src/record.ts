import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { startCapture, type FrameCapture } from './capture.ts';
import { buildEvents, type RawEvent } from './collector.ts';
import { encodeFrames } from './encode.ts';
import { hasCommand } from './proc.ts';
import { render } from './render.ts';
import type { StepsReport } from './steps.ts';
import { FrameMapper } from './frames.ts';
import { pageInstrument } from './instrument.ts';
import { smoothScroll } from './scroll.ts';
import { serveStatic, type StaticServer } from './serve.ts';
import type { PageProblem, Take, Track } from './types.ts';
import { VERSION } from './version.ts';

const BINDING = '__scriptcam_emit';
const CLOCK_SLACK_MS = 50;

export interface RecordOptions {
  /** Path to a `.take.ts` / `.take.js` file whose default export is `defineTake(...)`. */
  script: string;
  /** Output folder. Its previous frames are replaced. */
  outDir: string;
  /** Frame rate of the MP4. Default 60. */
  fps?: number;
  /** Show the browser window while recording. */
  headed?: boolean;
  /** Skip every video and keep only frames + track. */
  noVideo?: boolean;
  /** Also write the unedited screen as raw.mp4. */
  raw?: boolean;
  /** Also write a GIF of the finished video. */
  gif?: boolean;
}

export interface RecordResult {
  outDir: string;
  track: string;
  /** The finished video: zoomed, framed, with cursor. */
  video?: string;
  gif?: string;
  /** steps.json: every step with its still and crop, the contact sheet, and any issues found. */
  steps?: StepsReport;
  /** The unedited screen, with `raw`. */
  raw?: string;
  frames: number;
  events: number;
  /** Length of the recording; the finished video is shorter when pauses were sped up. */
  durationMs: number;
  videoDurationMs?: number;
  /** Set when the videos were skipped, with the reason. */
  warning?: string;
}

/** Thrown when the take's own steps fail. Carries a screenshot of the moment it broke. */
export class TakeError extends Error {
  readonly screenshot?: string;
  constructor(message: string, screenshot: string | undefined, cause: unknown) {
    super(message, { cause });
    this.name = 'TakeError';
    this.screenshot = screenshot;
  }
}

export async function loadTake(script: string): Promise<Take> {
  const mod: { default?: unknown } = await import(pathToFileURL(path.resolve(script)).href);
  const take = mod.default as Partial<Take> | undefined;
  if (!take || typeof take.run !== 'function' || typeof take.config !== 'object') {
    throw new Error(`${script} must \`export default defineTake(...)\``);
  }
  return take as Take;
}

export async function record(opts: RecordOptions): Promise<RecordResult> {
  const scriptPath = path.resolve(opts.script);
  const take = await loadTake(scriptPath);
  const cfg = take.config;
  const viewport = cfg.viewport ?? { width: 1280, height: 800 };
  const dpr = cfg.deviceScaleFactor ?? 2;
  const fps = opts.fps ?? 60;
  const outDir = path.resolve(opts.outDir);
  const framesDir = path.join(outDir, 'frames');
  // A take replaces everything an earlier take left in the folder.
  for (const old of ['frames', 'raw.mp4', 'video.mp4', 'video.gif', 'failure.png', 'track.json', 'steps', 'steps.json']) {
    await rm(path.join(outDir, old), { recursive: true, force: true });
  }
  await mkdir(outDir, { recursive: true });

  let server: StaticServer | undefined;
  let browser: Browser | undefined;
  let capture: FrameCapture | undefined;
  const raw: RawEvent[] = [];

  try {
    if (cfg.serve) server = await serveStatic(path.resolve(path.dirname(scriptPath), cfg.serve));
    const baseURL = server?.url ?? cfg.baseURL;

    browser = await chromium.launch({
      headless: !opts.headed,
      slowMo: cfg.slowMo ?? 300,
      // Without this, headless Chrome sends screencast frames at 1× whatever the context's scale factor.
      args: [`--force-device-scale-factor=${dpr}`],
    });
    const context = await browser.newContext({ viewport, deviceScaleFactor: dpr, ...(baseURL ? { baseURL } : {}) });
    const frames = new FrameMapper();
    const pending: Promise<void>[] = [];
    await context.exposeBinding(BINDING, (source, payload: RawEvent) => {
      if (source.frame === source.page.mainFrame()) {
        raw.push(payload);
      } else {
        pending.push(frames.toPage(source.frame, payload).then((e) => void (e && raw.push(e))));
      }
    });
    await context.addInitScript(pageInstrument, BINDING);

    const page = await context.newPage();
    const problems: (Omit<PageProblem, 't'> & { at: number })[] = [];
    const note = (p: Omit<PageProblem, 't'>) => {
      if (problems.length < MAX_PROBLEMS) problems.push({ ...p, message: p.message.slice(0, 300), at: Date.now() });
    };
    page.on('pageerror', (err) => note({ kind: 'exception', message: err.message }));
    page.on('console', (msg) => {
      // Chrome echoes every failed request to the console; the response handler has it already.
      if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) {
        note({ kind: 'console', message: msg.text() });
      }
    });
    page.on('requestfailed', (req) => {
      const reason = req.failure()?.errorText ?? 'failed';
      // Navigating away aborts requests in flight; that is not the app's fault.
      if (!/ERR_ABORTED/.test(reason)) note({ kind: 'network', message: reason, url: bareUrl(req.url(), server?.url) });
    });
    page.on('response', (res) => {
      const url = res.url();
      if (res.status() >= 400 && !/\/favicon\.ico$/.test(new URL(url).pathname)) {
        note({ kind: 'http', message: `${res.status()} ${res.statusText()}`.trim(), url: bareUrl(url, server?.url), status: res.status() });
      }
    });
    if (cfg.url) await page.goto(cfg.url, { waitUntil: 'load' });

    capture = await startCapture(page, framesDir, {
      maxSize: { width: viewport.width * dpr, height: viewport.height * dpr },
      quality: cfg.quality ?? 92,
    });
    const t0 = await capture.firstFrame(5000);
    // Only what happens on camera belongs in the track.
    raw.length = 0;
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) raw.push({ kind: 'navigate', at: Date.now(), url: frame.url() });
    });

    const input = await context.newCDPSession(page);
    // Where the pointer is, for scroll(): the page reports every move.
    const pointer = () => {
      const last = raw.findLast((e) => e.kind === 'cursor' || e.kind === 'click');
      return last && 'x' in last ? { x: last.x, y: last.y } : { x: viewport.width / 2, y: viewport.height / 2 };
    };
    try {
      await take.run({
        page,
        context,
        mark: (label) => raw.push({ kind: 'mark', at: Date.now(), label }),
        pause: (ms) => page.waitForTimeout(ms),
        scroll: (dy, scrollOpts) => smoothScroll(input, page, pointer(), dy, scrollOpts),
      });
    } catch (err) {
      const shot = path.join(outDir, 'failure.png');
      const saved = await page
        .screenshot({ path: shot })
        .then(() => shot)
        .catch(() => undefined);
      throw new TakeError(err instanceof Error ? err.message : String(err), saved, err);
    }

    await page.waitForTimeout(cfg.tail ?? 1000);
    const endEpoch = Date.now();
    await Promise.all(pending);
    const captured = await capture.stop();
    const frameSize = capture.frameSize();
    capture = undefined;

    const durationMs = Math.round(endEpoch - t0);
    // Chrome stamps frames up to ~10 ms ahead of Node's clock, so an event from the
    // very start can look like it came before the first frame. Keep it, at t = 0.
    const { events, cursor } = buildEvents(
      raw.filter((e) => e.at >= t0 - CLOCK_SLACK_MS),
      t0,
    );
    const track: Track = {
      version: 1,
      tool: { name: 'scriptcam', version: VERSION },
      script: path.relative(outDir, scriptPath),
      startedAt: new Date(t0).toISOString(),
      durationMs,
      viewport,
      deviceScaleFactor: dpr,
      frameSize,
      frames: captured.map((f) => ({ file: `frames/${f.file}`, t: Math.max(0, Math.round((f.epochMs - t0) * 10) / 10) })),
      events,
      cursor,
      problems: problems.map(({ at, ...p }) => ({ t: Math.max(0, Math.round(at - t0)), ...p })),
    };

    const trackFile = path.join(outDir, 'track.json');
    let warning: string | undefined;
    const wantsVideo = !opts.noVideo;
    const ffmpegOk = wantsVideo && (await hasCommand('ffmpeg'));
    if (wantsVideo && !ffmpegOk) warning = 'ffmpeg was not found on PATH, so no video was written';
    if (ffmpegOk && opts.raw) {
      await encodeFrames({ outDir, frames: track.frames, durationMs, fps, file: 'raw.mp4' });
      track.video = { file: 'raw.mp4', fps };
    }
    await writeFile(trackFile, JSON.stringify(track, null, 2) + '\n');
    // The browser is done; free it before the long encode.
    await browser.close();
    browser = undefined;
    await server?.close();
    server = undefined;

    const rendered = ffmpegOk
      ? await render({ outDir, look: cfg.look, fps, gif: opts.gif ?? false })
      : undefined;
    return {
      outDir,
      track: trackFile,
      ...(rendered ? { video: rendered.video, videoDurationMs: rendered.durationMs } : {}),
      ...(rendered?.gif ? { gif: rendered.gif } : {}),
      ...(rendered?.steps ? { steps: rendered.steps } : {}),
      ...(track.video ? { raw: path.join(outDir, track.video.file) } : {}),
      frames: track.frames.length,
      events: events.length,
      durationMs,
      ...(warning ? { warning } : {}),
    };
  } finally {
    await capture?.stop().catch(() => {});
    await browser?.close().catch(() => {});
    await server?.close();
  }
}

/** The most problems kept from one take: a broken loop could log thousands. */
const MAX_PROBLEMS = 50;

/**
 * A URL without its query string or fragment, which can hold tokens. On the
 * folder scriptcam serves itself, just the path: the port changes every run.
 */
function bareUrl(url: string, served?: string): string {
  try {
    const u = new URL(url);
    if (served && u.origin === new URL(served).origin) return u.pathname;
    return u.origin + u.pathname;
  } catch {
    return url.split(/[?#]/)[0]!;
  }
}
