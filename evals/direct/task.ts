import type { EvalApp, Ledger } from './app.ts';

/** Something a viewer must be able to read in the finished video. */
export interface Milestone {
  name: string;
  /**
   * All must be in the same frame. A string is text from the app, found even when the
   * cursor covers a letter or two; a RegExp is matched as it is.
   */
  all: (string | RegExp)[];
  /** Readable for at least this long without a break. Default 1 s. */
  seconds?: number;
}

export interface Task {
  id: string;
  /** `tune` tasks are looked at while improving the harness; `heldout` ones only at the end,
   * and `heldout2` ones after what the first held-out run showed was fixed. */
  split: 'tune' | 'heldout' | 'heldout2';
  app: EvalApp;
  /** Path to start on. */
  start: string;
  /** What the person asked for, word for word. */
  goal: string;
  /** In the order they must appear. */
  shows: Milestone[];
  /** Text that must never be readable in any frame. */
  never?: { name: string; pattern: RegExp }[];
  /** Says what is wrong with what happened in the app, or nothing when it is right. */
  check(ledger: Ledger): string[];
}

/** What every contestant is told besides the goal. Everything that is scored is in here or in the goal. */
export function brief(goal: string, url: string): string {
  return `${goal}

The app is running at ${url}. Rules for the video:
- An MP4, 1920×1080, at most 60 seconds, showing the real app being used in a browser, starting from that page.
- A viewer must be able to read the result of each step: keep it on screen, legible, for over a second.
- No error messages, failed attempts or blank screens in the video.
- The video shows the flow once, from fresh demo data. The app keeps its data on a server, so trying things out changes it: POST ${new URL('/__reset', url).href} puts the demo data back.
- Only do what the goal asks for in the app, also while trying things out. Never delete, cancel, buy or send anything else.`;
}
