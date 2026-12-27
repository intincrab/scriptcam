import type { Page, Request } from 'playwright';

/** Counts a page's requests that haven't been answered. Streams that never end don't count. */
export class Traffic {
  private readonly open = new Set<Request>();

  constructor(page: Page) {
    page.on('request', (r) => {
      if (!['websocket', 'eventsource', 'media', 'ping'].includes(r.resourceType())) this.open.add(r);
    });
    page.on('requestfinished', (r) => this.open.delete(r));
    page.on('requestfailed', (r) => this.open.delete(r));
    // The old page's requests die with it, not always with an event.
    page.on('framenavigated', (f) => {
      if (f === page.mainFrame()) this.open.clear();
    });
  }

  get busy(): boolean {
    return this.open.size > 0;
  }
}

export interface SettleOptions {
  /** How long the page has to stay still, ms. Default 450: longer than a search box usually waits before it asks. */
  quiet?: number;
  /** Give up waiting after this long, ms. Default 10000. */
  timeout?: number;
}

const POLL_MS = 90;
/** A page that keeps changing with nothing loading (a clock, a ticker) counts as settled after this long, ms. */
const TICKING_MS = 2500;

/** Runs in the page: a print that differs when what it shows differs. */
const fingerprint = () => `${location.href} ${document.readyState} ${document.querySelectorAll('*').length} ${document.querySelectorAll('dialog[open]').length} ${document.body?.innerText.length ?? 0}`;

/** Waits until nothing is loading and the page has stopped changing. `wait` is the take's own clock. */
export async function settle(page: Page, traffic: Traffic, wait: (ms: number) => Promise<void>, opts: SettleOptions = {}): Promise<void> {
  const quiet = opts.quiet ?? 450;
  const timeout = opts.timeout ?? 10_000;
  let still = 0;
  let idle = 0;
  let last: string | undefined;
  for (let waited = 0; waited < timeout; waited += POLL_MS) {
    await wait(POLL_MS);
    // A page in the middle of a navigation can't answer: it isn't settled.
    const now = await page.evaluate(fingerprint).catch(() => undefined);
    const loading = traffic.busy || now === undefined;
    still = loading || now !== last ? 0 : still + POLL_MS;
    idle = loading ? 0 : idle + POLL_MS;
    last = now;
    if (still >= quiet || idle >= TICKING_MS) return;
  }
}
