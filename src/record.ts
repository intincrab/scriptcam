import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from 'playwright';
import { startCapture, type FrameCapture } from './capture.ts';
import { keepNativeFrames, startVirtualCapture, type VirtualCapture } from './virtual.ts';
import { buildEvents, type RawEvent } from './collector.ts';
import { findConfig, loadConfig, mergeConfig, moduleUrl } from './config.ts';
import { encodeFrames } from './encode.ts';
import { FFMPEG_HINT, findFfmpeg } from './proc.ts';
import { render } from './render.ts';
import type { StepsReport } from './steps.ts';
import { FrameMapper } from './frames.ts';
import { DOM_BINDING, domRecorder, type DomCapture, type DomEvent } from './dom.ts';
import { pageInstrument, redactCss, redactPage } from './instrument.ts';
import { scrubMessage } from './scrub.ts';
import { Narrator } from './narration.ts';
import { smoothDrag } from './drag.ts';
import { settle, Traffic } from './settle.ts';
import { smoothScroll } from './scroll.ts';
import { serveStatic, type StaticServer } from './serve.ts';
import { importCollecting, specTake } from './spec.ts';
import type { PageProblem, PointOptions, Take, TargetInfo, Track, WindowOptions } from './types.ts';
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
  /** Also write walkthrough.html, a click-through of every step. */
  walkthrough?: boolean;
  /**
   * Also record the page's DOM (dom.json, with rrweb), so `recapture` can film it again
   * with other text, styles or redactions without running the app. Redacted elements
   * are left out of it and password fields are masked; everything else on the page,
   * typed text included, is in it.
   */
  dom?: boolean;
  /** Overrides the take's `clock`. */
  clock?: 'real' | 'virtual';
  /** For a Playwright spec with several tests: the one to film, matched against its full title. */
  test?: string;
  /**
   * Runs the render, after the browser has closed. `ci` passes a shared queue here so
   * that takes record side by side but render one at a time: a render uses every core.
   */
  renderSlot?: <T>(fn: () => Promise<T>) => Promise<T>;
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
  /** captions.srt, when the take spoke. */
  captions?: string;
  /** chapters.txt, from the take's marks. */
  chapters?: string;
  /** walkthrough.html, with `walkthrough`. */
  walkthrough?: string;
  /** dom.json, with `dom`. */
  dom?: string;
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

/**
 * Loads a take, with the settings of the nearest `scriptcam.config.ts` under its own.
 * Pass `shared: false` for the take's settings alone.
 *
 * A Playwright spec works too: its test (the only one, or the one `test` matches) is
 * the take, with playwright.config's `use` and the spec's `test.use` as its settings.
 * `title` is then the test's full title.
 */
export async function loadTake(script: string, opts: { shared?: boolean; test?: string } = {}): Promise<Take & { title?: string }> {
  const { mod, tests } = await importCollecting(moduleUrl(script));
  let take = mod.default as (Partial<Take> & { title?: string }) | undefined;
  const isTake = !!take && typeof take.run === 'function' && typeof take.config === 'object';
  if (!isTake && tests.length) take = await specTake(path.resolve(script), tests, opts.test);
  else if (!isTake) throw new Error(`${script} must \`export default defineTake(...)\`, or be a Playwright spec with a test() in it`);
  const configFile = opts.shared === false ? undefined : findConfig(path.dirname(path.resolve(script)));
  if (!configFile) return take as Take;
  return { config: mergeConfig(await loadConfig(configFile), take!.config!), run: take!.run!, ...(take!.title ? { title: take!.title } : {}) };
}

export async function record(opts: RecordOptions): Promise<RecordResult> {
  const scriptPath = path.resolve(opts.script);
  const take = await loadTake(scriptPath, opts.test !== undefined ? { test: opts.test } : {});
  const cfg = take.config;
  const viewport = cfg.viewport ?? { width: 1280, height: 800 };
  const dpr = cfg.deviceScaleFactor ?? 2;
  const fps = opts.fps ?? cfg.fps ?? 60;
  const clock = opts.clock ?? cfg.clock ?? 'real';
  if (clock !== 'real' && clock !== 'virtual') throw new Error(`clock must be 'real' or 'virtual', got ${String(clock)}`);
  const redact = cfg.redact ?? [];
  if (!Array.isArray(redact) || redact.some((s) => typeof s !== 'string' || !s.trim())) {
    throw new Error('redact must be a list of CSS selectors');
  }
  const redactStyle = cfg.redactStyle ?? 'blur';
  if (redactStyle !== 'blur' && redactStyle !== 'block') throw new Error(`redactStyle must be 'blur' or 'block', got ${String(redactStyle)}`);
  const outDir = path.resolve(opts.outDir);
  // A reel keeps its video, step sheet and reel.json at the top of its folder. Recording a take
  // there would delete them, so a take and a reel of the same name (both out/<name>) can't share it.
  if (existsSync(path.join(outDir, 'reel.json'))) {
    throw new Error(`${opts.outDir} holds a reel's video (reel.json), which recording this take there would replace: record into another folder, or rename the take or the reel`);
  }
  const framesDir = path.join(outDir, 'frames');
  // A take replaces everything an earlier take left in the folder.
  // voice/ stays: lines that didn't change aren't spoken again. Edits name the old
  // recording's events, so a new recording starts without them.
  for (const old of ['frames', 'frames.pixels', 'dom.json', 'raw.mp4', 'video.mp4', 'video.gif', 'failure.png', 'track.json', 'track.original.json', 'edits.json', 'steps', 'steps.json', 'captions.srt', 'chapters.txt', 'walkthrough.html']) {
    await rm(path.join(outDir, old), { recursive: true, force: true });
  }
  await mkdir(outDir, { recursive: true });

  let server: StaticServer | undefined;
  let browser: Browser | undefined;
  let capture: FrameCapture | undefined;
  let virtual: VirtualCapture | undefined;
  // Event times: the wall clock, or on the virtual clock the page's own time.
  const now = (): number => virtual?.now() ?? Date.now();
  const raw: RawEvent[] = [];
  // With `dom`: the first tab's DOM, as rrweb events.
  const domEvents: DomEvent[] = [];
  let domPage: Page | undefined;

  try {
    if (cfg.serve) server = await serveStatic(path.resolve(path.dirname(scriptPath), cfg.serve));
    const baseURL = server?.url ?? cfg.baseURL;

    browser = await chromium.launch({
      headless: !opts.headed,
      slowMo: cfg.slowMo ?? 300,
      // Without this, headless Chrome sends screencast frames at 1× whatever the context's scale factor.
      args: [`--force-device-scale-factor=${dpr}`],
    });
    const newContext = (storageState: string | undefined) =>
      browser!.newContext({
        viewport,
        deviceScaleFactor: dpr,
        ...(baseURL ? { baseURL } : {}),
        ...(storageState ? { storageState: path.resolve(path.dirname(scriptPath), storageState) } : {}),
      });
    const context = await newContext(cfg.storageState);
    // Every window is a context of its own: other cookies, so another user.
    const windows = new Map<BrowserContext, string | undefined>([[context, cfg.label]]);
    const windowLabel = (c: BrowserContext): string => {
      const i = [...windows.keys()].indexOf(c);
      return windows.get(c) ?? `Window ${i + 1}`;
    };
    // The video films one tab at a time: the first, then any tab the take opens,
    // acts in or comes back to when the filmed one closes.
    const tabs = new Map<Page, number>();
    const seen: Page[] = []; // tabs in the order they were last on camera
    let onCamera: Page | undefined;
    let cameraWindow: BrowserContext | undefined;
    let switching: Promise<void> = Promise.resolve();
    const forget = (p: Page): void => {
      const i = seen.indexOf(p);
      if (i >= 0) seen.splice(i, 1);
    };
    const film = (p: Page, opened: boolean, at: number): void => {
      if (p === onCamera || p.isClosed()) return;
      // Kept apart from onCamera, which a closing tab clears before the switch back.
      const otherWindow = cameraWindow !== undefined && cameraWindow !== p.context();
      cameraWindow = p.context();
      onCamera = p;
      forget(p);
      seen.push(p);
      if (!capture) return; // before the first frame, nothing to switch
      raw.push({ kind: 'tab', at, url: pageUrl(p.url()), tab: tabs.get(p) ?? 0, opened, ...(otherWindow ? { window: windowLabel(p.context()) } : {}) });
      const c = capture;
      switching = switching.then(() => c.follow(p)).catch(() => {});
    };

    const frames = new FrameMapper();
    const pending: Promise<void>[] = [];
    // Actions that move the video to their tab; a tab scrolling or hovering on its own does not.
    const SWITCHES = new Set<RawEvent['kind']>(['click', 'input', 'key', 'change']);
    const problems: (Omit<PageProblem, 't'> & { at: number })[] = [];
    const note = (p: Omit<PageProblem, 't'>) => {
      if (problems.length < MAX_PROBLEMS) problems.push({ ...p, message: scrubMessage(p.message).slice(0, 300), at: now() });
    };
    const traffic = new Map<Page, Traffic>();
    const watch = (p: Page): void => {
      tabs.set(p, tabs.size);
      traffic.set(p, new Traffic(p));
      p.on('pageerror', (err) => note({ kind: 'exception', message: err.message }));
      p.on('console', (msg) => {
        // Chrome echoes every failed request to the console; the response handler has it already.
        if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) {
          note({ kind: 'console', message: msg.text() });
        }
      });
      p.on('requestfailed', (req) => {
        const reason = req.failure()?.errorText ?? 'failed';
        // Navigating away aborts requests in flight; that is not the app's fault.
        if (!/ERR_ABORTED/.test(reason)) note({ kind: 'network', message: reason, url: bareUrl(req.url(), server?.url) });
      });
      p.on('response', (res) => {
        const url = res.url();
        if (res.status() >= 400 && !/\/favicon\.ico$/.test(new URL(url).pathname)) {
          note({ kind: 'http', message: `${res.status()} ${res.statusText()}`.trim(), url: bareUrl(url, server?.url), status: res.status() });
        }
      });
      p.on('framenavigated', (frame) => {
        // Only what happens on camera belongs in the track.
        if (capture && p === onCamera && frame === p.mainFrame()) raw.push({ kind: 'navigate', at: now(), url: pageUrl(frame.url()) });
      });
      p.on('close', () => {
        forget(p);
        const back = seen.at(-1);
        if (p === onCamera && back) {
          onCamera = undefined;
          film(back, false, now());
        }
      });
    };
    /** Instruments a window: every page in it reports its events, and its new tabs come on camera. */
    const prepare = async (c: BrowserContext): Promise<void> => {
      await c.exposeBinding(BINDING, (source, sent: RawEvent) => {
        // The page stamps its events with its own clock, which only agrees with the
        // frames on the wall clock; on the virtual one, stamp them here.
        const payload: RawEvent = virtual ? { ...sent, at: virtual.now() } : sent;
        if (source.page !== onCamera) {
          if (!SWITCHES.has(payload.kind)) return; // not on camera
          film(source.page, false, payload.at - 1);
        }
        if (source.frame === source.page.mainFrame()) {
          raw.push(payload);
        } else {
          pending.push(frames.toPage(source.frame, payload).then((e) => void (e && raw.push(e))));
        }
      });
      if (opts.dom && c === context) {
        await c.exposeBinding(DOM_BINDING, (source, event: DomEvent) => {
          if (source.page === domPage && source.frame === source.page.mainFrame()) domEvents.push(event);
        });
        await c.addInitScript({ content: await domRecorder(redact) });
      }
      if (redact.length) await c.addInitScript(redactPage, { selectors: redact, css: redactCss(redact, redactStyle) });
      await c.addInitScript(pageInstrument, BINDING);
      // The fake clock has to be in place before the app's first timer.
      if (clock === 'virtual') {
        await c.addInitScript(keepNativeFrames);
        await c.clock.install();
      }

      c.on('page', (p) => {
        watch(p);
        film(p, true, now());
      });
    };
    await prepare(context);

    const page = await context.newPage();
    domPage = page;
    for (const sel of redact) {
      // A selector the browser can't parse would leave everything unblurred.
      const ok = await page.evaluate((q) => {
        try {
          document.querySelector(q);
          return true;
        } catch {
          return false;
        }
      }, sel);
      if (!ok) throw new Error(`redact: ${JSON.stringify(sel)} isn't a valid CSS selector`);
    }
    if (cfg.url) await openFirst(page, cfg.url, baseURL);

    const shots = { maxSize: { width: viewport.width * dpr, height: viewport.height * dpr }, quality: cfg.quality ?? 92 };
    if (clock === 'virtual') {
      // A frame every 33 ms of page time; the render fills a 60 fps video from them.
      capture = virtual = await startVirtualCapture(context, page, framesDir, { ...shots, fps: Math.min(fps, VIRTUAL_FPS) });
    } else {
      capture = await startCapture(page, framesDir, shots);
    }
    const t0 = await capture.firstFrame(5000);
    // Only what happens on camera belongs in the track.
    raw.length = 0;

    const inputs = new Map<Page, Promise<CDPSession>>();
    const input = (p: Page): Promise<CDPSession> => {
      let s = inputs.get(p);
      if (!s) inputs.set(p, (s = p.context().newCDPSession(p)));
      return s;
    };
    const filmed = (): Page => (onCamera && !onCamera.isClosed() ? onCamera : page);
    // Where the pointer is, for scroll(): the page reports every move.
    const pointer = () => {
      const last = raw.findLast((e) => e.kind === 'cursor' || e.kind === 'click');
      return last && 'x' in last ? { x: last.x, y: last.y } : { x: viewport.width / 2, y: viewport.height / 2 };
    };
    const narrator = new Narrator(outDir, cfg.voice);
    const wait = (ms: number): Promise<void> => (virtual ? virtual.wait(ms) : new Promise((resolve) => setTimeout(resolve, ms)));
    // callout() and spotlight(): measured now, drawn by the render.
    const point = async (style: 'callout' | 'spotlight', target: Locator, text: string | undefined, o: PointOptions = {}) => {
      const ms = o.ms ?? POINT_MS;
      if (!(ms > 0)) throw new Error(`${style}: ms must be more than 0`);
      await switching;
      await target.scrollIntoViewIfNeeded();
      const p = target.page();
      if (p !== onCamera) film(p, false, now());
      await switching;
      const box = await target.boundingBox();
      if (!box) throw new Error(`${style}: ${String(target)} isn't visible`);
      const target_: TargetInfo = { ...(await target.evaluate(describeForCallout)), selector: String(target), box };
      const at = now();
      raw.push({ kind: 'callout', at, end: at + ms, style, ...(text ? { text } : {}), target: target_ });
      if (o.wait !== false) await wait(ms);
    };
    try {
      await take.run({
        page,
        context,
        mark: (label) => raw.push({ kind: 'mark', at: now(), label }),
        window: async (w: WindowOptions = {}) => {
          if (clock === 'virtual') throw new Error("window() isn't available on the virtual clock yet: use clock: 'real'");
          const c = await newContext(w.storageState);
          windows.set(c, w.label);
          await prepare(c);
          const p = await c.newPage(); // comes on camera through the page listener
          if (w.url) await p.goto(w.url, { waitUntil: 'load' });
          return p;
        },
        pause: (ms) => (virtual ? virtual.wait(ms) : page.waitForTimeout(ms)),
        callout: (target, text, o) => point('callout', target, text, o),
        spotlight: (target, o) => point('spotlight', target, o?.text, o),
        say: async (text, o = {}) => {
          if (typeof text !== 'string' || !text.trim()) throw new Error('say() needs something to say');
          // Spoken first, so the line starts on the clock only once it's ready to play.
          const line = await narrator.speak(text.trim());
          const at = now();
          raw.push({ kind: 'say', at, end: at + line.ms, text: text.trim(), file: line.file });
          if (o.wait !== false) await wait(line.ms + SAY_GAP_MS);
        },
        // scroll() always scrolls the tab on camera.
        scroll: async (dy, scrollOpts) => {
          await switching;
          const p = filmed();
          await smoothScroll(await input(p), p, pointer(), dy, scrollOpts, virtual);
        },
        drag: async (from, to, o = {}) => {
          await switching;
          const p = from.page();
          await smoothDrag(await input(p), p, from, to, o, virtual ?? { now: () => performance.now(), wait });
        },
        // settle() waits for the tab on camera.
        settle: async (o) => {
          await switching;
          const p = filmed();
          await settle(p, traffic.get(p) ?? new Traffic(p), wait, o);
        },
      });
    } catch (err) {
      const shot = path.join(outDir, 'failure.png');
      const saved = await filmed()
        .screenshot({ path: shot })
        .then(() => shot)
        .catch(() => undefined);
      throw new TakeError(err instanceof Error ? err.message : String(err), saved, err);
    }

    await switching;
    await narrator.prune();
    // Not page.waitForTimeout: the take may have closed the first tab.
    const tail = cfg.tail ?? 1000;
    await (virtual ? virtual.wait(tail) : new Promise((resolve) => setTimeout(resolve, tail)));
    const endEpoch = now();
    await Promise.all(pending);
    const captured = await capture.stop();
    const frameSize = capture.frameSize();
    capture = undefined;
    virtual = undefined;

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
      ...(take.title ? { test: take.title } : {}),
      startedAt: new Date(t0).toISOString(),
      durationMs,
      viewport,
      deviceScaleFactor: dpr,
      frameSize,
      ...(clock === 'virtual' ? { clock } : {}),
      ...(windows.size > 1 ? { label: windowLabel(context) } : {}),
      frames: captured.map((f) => ({ file: `frames/${f.file}`, t: Math.max(0, Math.round((f.epochMs - t0) * 10) / 10) })),
      events,
      cursor,
      problems: problems.map(({ at, ...p }) => ({ t: Math.max(0, Math.round(at - t0)), ...p })),
    };

    const trackFile = path.join(outDir, 'track.json');
    let domFile: string | undefined;
    if (opts.dom) {
      domFile = path.join(outDir, 'dom.json');
      const dom: DomCapture = { version: 1, t0, events: domEvents.sort((a, b) => a.timestamp - b.timestamp) };
      await writeFile(domFile, JSON.stringify(dom));
    }
    let warning: string | undefined;
    const wantsVideo = !opts.noVideo;
    const ffmpeg = wantsVideo ? (await findFfmpeg())?.bin : undefined;
    const ffmpegOk = ffmpeg !== undefined;
    if (wantsVideo && !ffmpegOk) warning = `FFmpeg was not found, so no video was written: ${FFMPEG_HINT}`;
    if (ffmpegOk && opts.raw) {
      await encodeFrames({ outDir, frames: track.frames, durationMs, fps, file: 'raw.mp4', ffmpeg });
      track.video = { file: 'raw.mp4', fps };
    }
    await writeFile(trackFile, JSON.stringify(track, null, 2) + '\n');
    // The browser is done; free it before the long encode.
    await browser.close();
    browser = undefined;
    await server?.close();
    server = undefined;

    const slot = opts.renderSlot ?? ((fn) => fn());
    const rendered = ffmpegOk
      ? await slot(() => render({ outDir, look: cfg.look, fps, gif: opts.gif ?? false, walkthrough: opts.walkthrough ?? false, ffmpeg }))
      : undefined;
    return {
      outDir,
      track: trackFile,
      ...(rendered ? { video: rendered.video, videoDurationMs: rendered.durationMs } : {}),
      ...(rendered?.gif ? { gif: rendered.gif } : {}),
      ...(rendered?.steps ? { steps: rendered.steps } : {}),
      ...(rendered?.captions ? { captions: rendered.captions } : {}),
      ...(rendered?.chapters ? { chapters: rendered.chapters } : {}),
      ...(rendered?.walkthrough ? { walkthrough: rendered.walkthrough } : {}),
      ...(track.video ? { raw: path.join(outDir, track.video.file) } : {}),
      ...(domFile ? { dom: domFile } : {}),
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

/**
 * page.goto(url, { waitUntil: 'load' }) for the page the take starts on, without slowMo.
 * Playwright sleeps slowMo after every goto, once the page has loaded; before the first
 * frame nobody sees that pause, it only keeps the take from starting. Navigates the way
 * Playwright does (Page.navigate, the URL resolved against baseURL) and fails the same way.
 */
async function openFirst(page: Page, url: string, baseURL: string | undefined): Promise<void> {
  let target = url;
  if (baseURL) {
    try {
      target = new URL(url, baseURL).toString();
    } catch {
      // Playwright navigates to the URL as given.
    }
  }
  const cdp = await page.context().newCDPSession(page);
  try {
    const loaded = page.waitForNavigation({ waitUntil: 'load' });
    loaded.catch(() => {}); // awaited below once the navigation has started
    const res = (await cdp.send('Page.navigate', { url: target, referrerPolicy: 'unsafeUrl' })) as { errorText?: string; isDownload?: boolean };
    if (res.isDownload) throw new Error(`page.goto: Download is starting at ${target}`);
    if (res.errorText) throw new Error(`page.goto: ${res.errorText} at ${target}`);
    await loaded;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/** A breath after each line say() waits for, ms, so the next action doesn't land on its last word. */
const SAY_GAP_MS = 250;

/** How long a callout or spotlight stays up by default, ms. */
const POINT_MS = 2500;

/** Runs in the page: the element's tag and a short label, "[hidden]" when the take redacts it. */
function describeForCallout(el: Element): { tag: string; label?: string } {
  const tag = el.tagName.toLowerCase();
  const sel = (window as unknown as Record<string, unknown>).__scriptcamRedact;
  if (typeof sel === 'string' && sel && el.closest(sel)) return { tag, label: '[hidden]' };
  // Text inside it that the take redacts reads as "[hidden]".
  const hidden = typeof sel === 'string' && sel ? Array.from(el.querySelectorAll(sel)) : [];
  const parts: string[] = [];
  const walk = (node: Node): void => {
    if (node instanceof Element && hidden.includes(node)) {
      parts.push(' [hidden] ');
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) parts.push(node.textContent ?? '');
    else if (node instanceof Element && getComputedStyle(node).display === 'none') return;
    else node.childNodes.forEach(walk);
    if (node instanceof Element && getComputedStyle(node).display !== 'inline') parts.push(' ');
  };
  const text0 = el.getAttribute('aria-label') ?? (hidden.length ? (walk(el), parts.join('')) : el instanceof HTMLElement ? el.innerText : el.textContent);
  const raw = text0 || '';
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return { tag };
  return { tag, label: text.length > 60 ? text.slice(0, 59) + '…' : text };
}

/** Frame rate of the virtual clock: each step costs a full screenshot. */
const VIRTUAL_FPS = 30;

/** The most problems kept from one take: a broken loop could log thousands. */
const MAX_PROBLEMS = 50;

/**
 * A page's address as the track keeps it: without the query string, and without a
 * fragment unless it is a route like `#/settings`. Reset links, sign-in callbacks
 * and magic links carry their tokens there, and steps.json and walkthroughs show it.
 */
export function pageUrl(url: string): string {
  try {
    const u = new URL(url);
    const route = /^#\/[^?=&]*$/.test(u.hash) ? u.hash : '';
    u.search = '';
    u.hash = '';
    return u.href + route;
  } catch {
    return url.split(/[?#]/)[0]!;
  }
}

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
