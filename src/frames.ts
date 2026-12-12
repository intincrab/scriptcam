import type { Frame } from 'playwright';
import type { RawEvent } from './collector.ts';
import type { TargetInfo } from './types.ts';

/** Where an iframe's content sits in the top page's viewport, and the iframe itself as a target. */
interface FramePlace {
  x: number;
  y: number;
  iframe: TargetInfo;
}

/** An iframe rarely moves; look it up again after this long in case it did. */
const STALE_MS = 250;

/**
 * Moves what the instrument reports from inside an iframe into the top page's
 * coordinates, so boxes, clicks and the cursor line up with the video.
 */
export class FrameMapper {
  private readonly places = new Map<Frame, { at: number; place: Promise<FramePlace | undefined> }>();

  /** The event at page coordinates, or undefined when the frame is gone. */
  async toPage(frame: Frame, e: RawEvent): Promise<RawEvent | undefined> {
    const place = await this.place(frame);
    if (!place) return undefined;
    const { x: dx, y: dy } = place;
    const shift = (t: TargetInfo): TargetInfo => ({ ...t, box: { ...t.box, x: t.box.x + dx, y: t.box.y + dy } });
    switch (e.kind) {
      case 'click':
        return { ...e, x: e.x + dx, y: e.y + dy, ...(e.target ? { target: shift(e.target) } : {}) };
      case 'cursor':
        return { ...e, x: e.x + dx, y: e.y + dy };
      case 'input':
      case 'key':
      case 'change':
        return e.target ? { ...e, target: shift(e.target) } : e;
      case 'scroll':
        // The frame's own document scrolled: on the page, that is the iframe scrolling.
        return { ...e, target: e.target ? shift(e.target) : place.iframe };
      default:
        return e;
    }
  }

  private place(frame: Frame): Promise<FramePlace | undefined> {
    const now = Date.now();
    const cached = this.places.get(frame);
    if (cached && now - cached.at < STALE_MS) return cached.place;
    const place = measure(frame).catch(() => undefined);
    this.places.set(frame, { at: now, place });
    return place;
  }
}

async function measure(frame: Frame): Promise<FramePlace | undefined> {
  const el = await frame.frameElement();
  try {
    // Relative to the top page's viewport, however deeply the frame is nested.
    const box = await el.boundingBox();
    if (!box) return undefined;
    const inner = await el.evaluate((node: Element) => {
      const cs = getComputedStyle(node);
      const attr = (n: string) => node.getAttribute(n) || undefined;
      return {
        x: node.clientLeft + parseFloat(cs.paddingLeft),
        y: node.clientTop + parseFloat(cs.paddingTop),
        id: node.id || undefined,
        label: attr('title') ?? attr('aria-label') ?? attr('name'),
        name: attr('name'),
        src: attr('src'),
      };
    });
    const selector = inner.id
      ? `#${inner.id}`
      : inner.name
        ? `iframe[name="${inner.name}"]`
        : inner.src
          ? `iframe[src="${inner.src.split(/[?#]/)[0]}"]`
          : 'iframe';
    return {
      x: box.x + inner.x,
      y: box.y + inner.y,
      iframe: { tag: 'iframe', ...(inner.label ? { label: inner.label } : {}), ...(inner.id ? { id: inner.id } : {}), selector, box },
    };
  } finally {
    await el.dispose().catch(() => {});
  }
}
