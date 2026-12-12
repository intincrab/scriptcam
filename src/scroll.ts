import type { CDPSession, Page } from 'playwright';

export interface ScrollOptions {
  /** Where to scroll, in viewport CSS px: wheel events go to whatever is under this point. Default: where the pointer is. */
  at?: { x: number; y: number };
  /** How long the scroll takes, in ms. Default: grows with the distance, 500–1600 ms. */
  duration?: number;
  /** Horizontal distance in CSS px. Default 0. */
  dx?: number;
}

/** Two frames at 60 fps: smooth on video without flooding the page with events. */
const STEP_MS = 16;

/** Where scroll() reads the time and waits: the wall clock, or the page's virtual one. */
export interface ScrollClock {
  now(): number;
  wait(ms: number): Promise<void>;
}
const wallClock: ScrollClock = { now: () => performance.now(), wait: (ms) => new Promise((r) => setTimeout(r, ms)) };

const easeInOut = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);

/**
 * Scrolls like a trackpad: small wheel steps every frame, easing in and out.
 *
 * `page.mouse.wheel` makes the whole distance one jump, and with Playwright's
 * slowMo every call waits first, so a loop of them shows as a jump every few
 * hundred ms. These steps go straight to Chrome through CDP, so slowMo doesn't
 * apply, and the screencast sees a repaint per step.
 */
export async function smoothScroll(
  session: CDPSession,
  page: Page,
  pointer: { x: number; y: number },
  dy: number,
  opts: ScrollOptions = {},
  clock: ScrollClock = wallClock,
): Promise<void> {
  const dx = opts.dx ?? 0;
  const distance = Math.hypot(dx, dy);
  if (distance === 0) return;
  const { x, y } = opts.at ?? pointer;
  if (opts.at) await page.mouse.move(x, y, { steps: 8 });
  const duration = opts.duration ?? Math.min(1600, Math.max(500, distance * 1.2));
  const start = clock.now();
  let sentX = 0;
  let sentY = 0;
  for (;;) {
    const p = Math.min(1, (clock.now() - start) / duration);
    const e = easeInOut(p);
    const stepX = Math.round(dx * e - sentX);
    const stepY = Math.round(dy * e - sentY);
    if (stepX !== 0 || stepY !== 0) {
      await session.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: stepX, deltaY: stepY });
      sentX += stepX;
      sentY += stepY;
    }
    if (p >= 1) break;
    await clock.wait(STEP_MS);
  }
}
