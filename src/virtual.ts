import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { BrowserContext, CDPSession, Page } from 'playwright';
import { jpegSize, type CapturedFrame, type FrameCapture } from './capture.ts';
import type { Size } from './types.ts';

/** Frame capture on the page's own clock, and that clock. */
export interface VirtualCapture extends FrameCapture {
  /** The page's time, as epoch ms: it starts at the wall clock and moves one frame per step. */
  now(): number;
  /** Resolves once the page's clock has moved on by `ms`. */
  wait(ms: number): Promise<void>;
}

/**
 * Moves the page's animations on by one step. CSS animations, transitions and
 * the Web Animations API keep Chrome's own time, not the fake clock, so they
 * would run ahead of the page on a slow machine. Each running animation is paused the first time it is
 * seen and then seeked here, one step at a time; one created during the last
 * step starts at most a step in. An animation that reaches its end is
 * finished, so its end events fire. One the page paused itself is left alone.
 * Same-origin iframes are included.
 *
 * Serialised with `toString()`: it must not reference anything outside its body.
 */
function driveAnimations(step: number): void {
  const win = window as unknown as { __scriptcamDriven?: WeakSet<Animation> };
  const driven = (win.__scriptcamDriven ??= new WeakSet<Animation>());
  const visit = (w: Window): void => {
    let doc: Document;
    try {
      doc = w.document;
    } catch {
      return; // cross-origin
    }
    for (const a of doc.getAnimations()) {
      if (!driven.has(a)) {
        if (a.playState !== 'running') continue;
        a.pause();
        driven.add(a);
        a.currentTime = Math.min(Number(a.currentTime ?? 0), step);
        continue;
      }
      if (a.playState !== 'paused') {
        driven.delete(a); // the page played, finished or cancelled it
        continue;
      }
      const at = Number(a.currentTime ?? 0) + step * a.playbackRate;
      const end = a.effect?.getComputedTiming().endTime;
      if (typeof end === 'number' && Number.isFinite(end) && at >= end) {
        driven.delete(a);
        a.finish();
      } else {
        a.currentTime = at;
      }
    }
    for (let i = 0; i < w.frames.length; i++) visit(w.frames[i]!);
  };
  visit(window);
}

/**
 * Keeps the browser's own `requestAnimationFrame` before the fake clock
 * replaces it, so a step can wait until Chrome has painted what it changed.
 * Added as an init script ahead of `clock.install()`.
 */
export function keepNativeFrames(): void {
  const win = window as unknown as { __scriptcamFrame?: (cb: () => void) => number };
  win.__scriptcamFrame = window.requestAnimationFrame.bind(window);
}

/**
 * Resolves after two real frames: the first runs before Chrome paints the
 * step's changes, the second after. Serialised with `toString()`.
 */
function painted(): Promise<void> {
  const win = window as unknown as { __scriptcamFrame?: (cb: () => void) => number };
  const frame = win.__scriptcamFrame;
  if (!frame) return Promise.resolve();
  return new Promise((resolve) => frame(() => frame(() => resolve())));
}

/** How long to wait for Chrome to paint a step, ms. A tab that never paints still gets its frame. */
const PAINT_TIMEOUT_MS = 1000;

/** How long a step may take before it is given up on and the next one sent, ms. */
const STEP_TIMEOUT_MS = 5000;

const within = <T>(ms: number, p: Promise<T>): Promise<T | undefined> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    p.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e: unknown) => (clearTimeout(timer), reject(e)),
    );
  });

/**
 * Films the page a frame at a time on a virtual clock. The take's browser
 * context runs on Playwright's fake clock (installed before the first page
 * loads): `Date`, `performance.now`, timers and `requestAnimationFrame` in
 * every tab stand still except when a step runs the clock on by exactly one
 * frame. Animations are seeked to match, and each step ends with a screenshot,
 * so every frame of the video is drawn for its moment however long the machine
 * takes to draw it. Chrome itself keeps rendering, so screenshots don't wait.
 *
 * Steps never run ahead of the wall clock. On a machine that cannot keep up,
 * the page's clock falls behind instead, so time Node waits (slowMo, a real
 * timeout) passes faster on video; what the page draws is still frame-exact.
 */
export async function startVirtualCapture(
  context: BrowserContext,
  page: Page,
  dir: string,
  opts: { maxSize: Size; quality: number; fps: number },
): Promise<VirtualCapture> {
  await mkdir(dir, { recursive: true });
  const step = 1000 / opts.fps;
  const frames: CapturedFrame[] = [];
  const writes: Promise<void>[] = [];
  const wallStart = Date.now();
  // The fake clock has run alongside the wall clock since it was installed, and can be
  // a little ahead of Node's; stop it just after whichever is later. It keeps running
  // while we ask, and on a busy machine asking takes more than a moment: leave room, and
  // ask again if it has passed that time anyway.
  let start = 0;
  for (let tries = 1; ; tries++) {
    const pageNow = await page.evaluate(() => Date.now()).catch(() => 0);
    start = Math.max(Date.now(), pageNow) + 50 * tries;
    try {
      await context.clock.pauseAt(start);
      break;
    } catch (err) {
      if (tries >= 5 || !/past/i.test(err instanceof Error ? err.message : String(err))) throw err;
    }
  }
  let steps = 0; // frames of page time since start
  let size: Size = { width: 0, height: 0 };
  let running = true;
  let waiters: { until: number; resolve: () => void }[] = [];

  const drive = (by: number) => `(${driveAnimations.toString()})(${by})`;
  const attach = async (target: Page): Promise<CDPSession> => {
    const s = await context.newCDPSession(target);
    // Hold the animations already running where they are.
    await s.send('Runtime.evaluate', { expression: drive(0) }).catch(() => {});
    return s;
  };
  let session = await attach(page);
  let next: Promise<CDPSession> | undefined; // a tab to move to at the next step

  const elapsed = () => steps * step;
  const advance = async (s: CDPSession): Promise<void> => {
    await within(STEP_TIMEOUT_MS, context.clock.runFor(step));
    await within(STEP_TIMEOUT_MS, s.send('Runtime.evaluate', { expression: drive(step) }));
    await within(PAINT_TIMEOUT_MS, s.send('Runtime.evaluate', { expression: `(${painted.toString()})()`, awaitPromise: true }));
  };
  const shoot = async (s: CDPSession): Promise<void> => {
    const shot = await within(STEP_TIMEOUT_MS, s.send('Page.captureScreenshot', { format: 'jpeg', quality: opts.quality }));
    if (!shot) return; // the previous frame holds
    const bytes = Buffer.from(shot.data, 'base64');
    const file = `${String(frames.length).padStart(6, '0')}.jpg`;
    frames.push({ file, epochMs: start + elapsed() });
    size = jpegSize(bytes) ?? size;
    writes.push(writeFile(path.join(dir, file), bytes));
  };

  const loop = (async () => {
    while (running) {
      if (next) {
        const old = session;
        session = await next;
        next = undefined;
        await old.detach().catch(() => {});
      }
      // A tab mid-navigation can refuse a step or a screenshot; the next step tries again.
      await shoot(session).catch(() => {});
      await advance(session).catch(() => {});
      steps++;
      const due = waiters.filter((w) => elapsed() >= w.until);
      waiters = waiters.filter((w) => elapsed() < w.until);
      for (const w of due) w.resolve();
      const ahead = elapsed() - (Date.now() - wallStart);
      if (ahead > 0) await new Promise((r) => setTimeout(r, ahead));
    }
  })();

  return {
    now: () => start + elapsed(),
    wait: (ms) =>
      ms <= 0 || !running
        ? Promise.resolve()
        : new Promise<void>((resolve) => waiters.push({ until: elapsed() + ms, resolve })),
    frameSize: () => size,
    // The first frame is shot before the clock first moves: it is the start.
    firstFrame: async () => start,
    async follow(target) {
      if (!running) return;
      await target.bringToFront().catch(() => {});
      next = attach(target);
      await next;
    },
    async stop() {
      if (!running) return frames.slice();
      running = false;
      await loop;
      for (const w of waiters) w.resolve();
      waiters = [];
      // Let the pages run on their own again while the browser closes.
      await context.clock.resume().catch(() => {});
      await session.detach().catch(() => {});
      await Promise.all(writes);
      return frames.slice();
    },
  };
}
