import type { CDPSession, Locator, Page } from 'playwright';
import type { ScrollClock } from './scroll.ts';

export interface DragOptions {
  /** How long the pointer takes from the element to where it's dropped, ms. Default: grows with the distance, 700–1600 ms. */
  duration?: number;
}

/** Where a drag ends: on another element, or this far from where it started, CSS px. */
export type DragTo = Locator | { dx: number; dy: number };

const STEP_MS = 16;
const easeInOut = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);

/** The part of an element that is in the window, as a point to grab or drop on. */
async function middle(page: Page, l: Locator): Promise<{ x: number; y: number }> {
  const b = await l.boundingBox();
  if (!b) throw new Error(`drag: ${String(l)} isn't visible`);
  const v = page.viewportSize() ?? { width: Infinity, height: Infinity };
  const x0 = Math.max(0, b.x);
  const y0 = Math.max(0, b.y);
  const x1 = Math.min(v.width, b.x + b.width);
  const y1 = Math.min(v.height, b.y + b.height);
  if (x1 <= x0 || y1 <= y0) throw new Error(`drag: ${String(l)} is outside the window; scroll to it first`);
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
}

/**
 * Drags an element the way a hand does: press, move in small eased steps, let go.
 * The steps go straight to Chrome, so slowMo doesn't turn them into jumps. Elements
 * using the browser's own drag and drop (`draggable`) go through Playwright, which
 * knows how to carry their data.
 */
export async function smoothDrag(session: CDPSession, page: Page, from: Locator, to: DragTo, opts: DragOptions, clock: ScrollClock): Promise<void> {
  await from.scrollIntoViewIfNeeded();
  const native = await from.evaluate((el) => !!el.closest('[draggable="true"]'));
  if (native && !('dx' in to)) {
    await from.dragTo(to, { steps: 24 });
    return;
  }
  const a = await middle(page, from);
  const b = 'dx' in to ? { x: a.x + to.dx, y: a.y + to.dy } : await middle(page, to);
  const send = (type: 'mouseMoved' | 'mousePressed' | 'mouseReleased', x: number, y: number, down: boolean) =>
    session.send('Input.dispatchMouseEvent', { type, x, y, button: down || type !== 'mouseMoved' ? 'left' : 'none', buttons: down ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
  await page.mouse.move(a.x, a.y, { steps: 8 });
  await send('mousePressed', a.x, a.y, true);
  await clock.wait(150);
  const duration = opts.duration ?? Math.min(1600, Math.max(700, Math.hypot(b.x - a.x, b.y - a.y) * 2));
  const start = clock.now();
  for (;;) {
    const p = Math.min(1, (clock.now() - start) / duration);
    const e = easeInOut(p);
    await send('mouseMoved', a.x + (b.x - a.x) * e, a.y + (b.y - a.y) * e, true);
    if (p >= 1) break;
    await clock.wait(STEP_MS);
  }
  await clock.wait(200);
  await send('mouseReleased', b.x, b.y, false);
}
