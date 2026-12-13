import type { CursorSample, TargetInfo, TrackEvent } from './types.ts';

/** What `pageInstrument` sends. `at` is epoch ms. */
export type RawEvent =
  | { kind: 'click'; at: number; x: number; y: number; button: number; target?: TargetInfo }
  | { kind: 'cursor'; at: number; x: number; y: number }
  | { kind: 'input'; at: number; chars: number; target?: TargetInfo }
  | { kind: 'key'; at: number; key: string; target?: TargetInfo }
  | { kind: 'change'; at: number; state: string; option?: string; target?: TargetInfo }
  | { kind: 'scroll'; at: number; x: number; y: number; target?: TargetInfo }
  | { kind: 'navigate'; at: number; url: string }
  /** Sent by the recorder when another tab comes on camera; `tab` numbers tabs from 0. */
  | { kind: 'tab'; at: number; url: string; tab: number; opened: boolean; window?: string }
  | { kind: 'mark'; at: number; label: string }
  /** Sent by the recorder for callout() and spotlight(); `end` is epoch ms too. */
  | { kind: 'callout'; at: number; end: number; style: 'callout' | 'spotlight'; text?: string; target: TargetInfo }
  /** Sent by the recorder for say(); `end` is epoch ms too. */
  | { kind: 'say'; at: number; end: number; text: string; file: string };

/** Keystrokes further apart than this start a new typing burst. */
const TYPE_GAP_MS = 1200;
/**
 * Scroll events further apart than this start a new scroll gesture, as does a
 * change of direction. Generous, because Playwright's slowMo spaces out wheel steps.
 */
const SCROLL_GAP_MS = 700;

/**
 * Turns the raw stream from the page into the track's events: typing becomes
 * one event per burst, scrolling one per gesture, and every time is made
 * relative to the first frame.
 */
export function buildEvents(raw: RawEvent[], t0: number): { events: TrackEvent[]; cursor: CursorSample[] } {
  const rel = (at: number) => Math.max(0, Math.round((at - t0) * 10) / 10);
  const events: TrackEvent[] = [];
  const cursor: CursorSample[] = [];
  // Each tab keeps its own scroll positions, for when the video goes back to it.
  const tabs = new Map<number, Map<string, { x: number; y: number }>>();
  let scrollPos = new Map<string, { x: number; y: number }>();
  tabs.set(0, scrollPos);
  let typing: Extract<TrackEvent, { kind: 'type' }> | undefined;
  let scrolling: { event: Extract<TrackEvent, { kind: 'scroll' }>; key: string } | undefined;

  const sorted = raw.slice().sort((a, b) => a.at - b.at);
  for (const e of sorted) {
    const t = rel(e.at);
    switch (e.kind) {
      case 'cursor':
        cursor.push({ t, x: e.x, y: e.y });
        break;
      case 'click':
        // A click also moves the cursor there, even when no pointermove fired.
        cursor.push({ t, x: e.x, y: e.y });
        if (e.target) events.push({ kind: 'click', t, x: e.x, y: e.y, button: e.button, target: e.target });
        break;
      case 'input': {
        if (!e.target) break;
        const same = typing && typing.target.selector === e.target.selector && t - typing.end <= TYPE_GAP_MS;
        if (same && typing) {
          typing.end = t;
          typing.chars += e.chars;
          typing.target = e.target; // the field may have grown while typing
        } else {
          typing = { kind: 'type', t, end: t, chars: e.chars, target: e.target };
          events.push(typing);
        }
        break;
      }
      case 'key':
        events.push({ kind: 'key', t, key: e.key, ...(e.target ? { target: e.target } : {}) });
        break;
      case 'change':
        if (e.target) events.push({ kind: 'change', t, state: e.state, ...(e.option ? { option: e.option } : {}), target: e.target });
        break;
      case 'scroll': {
        const key = e.target?.selector ?? 'window';
        const to = { x: e.x, y: e.y };
        const prev = scrollPos.get(key) ?? { x: 0, y: 0 };
        const sameWay = (a: number, b: number) => a === 0 || b === 0 || Math.sign(a) === Math.sign(b);
        const continues =
          scrolling &&
          scrolling.key === key &&
          t - scrolling.event.end <= SCROLL_GAP_MS &&
          sameWay(scrolling.event.to.y - scrolling.event.from.y, to.y - prev.y) &&
          sameWay(scrolling.event.to.x - scrolling.event.from.x, to.x - prev.x);
        if (continues && scrolling) {
          scrolling.event.end = t;
          scrolling.event.to = to;
        } else {
          const event: Extract<TrackEvent, { kind: 'scroll' }> = {
            kind: 'scroll',
            t,
            end: t,
            from: prev,
            to,
            ...(e.target ? { target: e.target } : {}),
          };
          scrolling = { event, key };
          events.push(event);
        }
        scrollPos.set(key, to);
        break;
      }
      case 'navigate':
        // A new document starts at the top, and nothing typed before it carries over.
        scrollPos.clear();
        typing = undefined;
        scrolling = undefined;
        events.push({ kind: 'navigate', t, url: e.url });
        break;
      case 'tab':
        scrollPos = tabs.get(e.tab) ?? new Map();
        tabs.set(e.tab, scrollPos);
        typing = undefined;
        scrolling = undefined;
        events.push({ kind: 'tab', t, url: e.url, opened: e.opened, ...(e.window ? { window: e.window } : {}) });
        break;
      case 'mark':
        events.push({ kind: 'mark', t, label: e.label });
        break;
      case 'say':
        events.push({ kind: 'say', t, end: rel(e.end), text: e.text, file: e.file });
        break;
      case 'callout':
        events.push({ kind: 'callout', t, end: rel(e.end), style: e.style, ...(e.text ? { text: e.text } : {}), target: e.target });
        break;
    }
  }
  return { events, cursor };
}
