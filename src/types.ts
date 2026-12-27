import type { DragOptions, DragTo } from './drag.ts';
import type { SettleOptions } from './settle.ts';
import type { BrowserContext, Locator, Page } from 'playwright';
import type { LookOptions } from './look.ts';
import type { VoiceOptions } from './narration.ts';
import type { ScrollOptions } from './scroll.ts';

/** Size in CSS pixels. */
export interface Size {
  width: number;
  height: number;
}

/** A rectangle in CSS pixels, relative to the top-left of the viewport. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TakeConfig {
  /** Viewport in CSS pixels. Default 1280×800. */
  viewport?: Size;
  /** Device pixel ratio the frames are captured at. Default 2. */
  deviceScaleFactor?: number;
  /**
   * Serve a folder of static files and use it as the base URL.
   * Resolved relative to the script file.
   */
  serve?: string;
  /** Base URL for relative `page.goto` calls. Ignored when `serve` is set. */
  baseURL?: string;
  /**
   * Page to open before the clock starts, so the video begins on a loaded page
   * instead of a blank tab. Relative to the base URL.
   */
  url?: string;
  /**
   * A saved session to start from (Playwright's storage state: cookies and local storage),
   * such as one `scriptcam login` wrote. Resolved relative to the script file.
   */
  storageState?: string;
  /**
   * Name of the first window, such as "Admin". Shown above the window, and in the steps,
   * when the take opens other windows with `window()`. Default "Window 1".
   */
  label?: string;
  /** Delay Playwright inserts before every action, in ms. Default 300. */
  slowMo?: number;
  /** How long to keep filming after the script ends, in ms. Default 1000. */
  tail?: number;
  /** JPEG quality of captured frames, 1–100. Default 92. */
  quality?: number;
  /**
   * `'real'` (default) films the page as Chrome paints it. `'virtual'` steps the page's
   * own clock one frame at a time and shoots each frame, so a slow or busy machine
   * cannot drop or stretch frames; see the README.
   */
  clock?: 'real' | 'virtual';
  /**
   * CSS selectors of elements to hide, such as `['.email', '[data-secret]']`. They are
   * blurred (or blocked, with `redactStyle`) in the page while it is filmed, so what they show never reaches a frame,
   * and steps name them "[hidden]" instead of by their text.
   */
  redact?: string[];
  /**
   * How redacted elements look. `blur` (default) keeps their shape and colour. `block`
   * paints over them in grey, text and pictures gone: use it for keys and passwords,
   * since short blurred text in a known font can sometimes be read back.
   */
  redactStyle?: 'blur' | 'block';
  /** How `say()` speaks: the computer's own voice by default. */
  voice?: VoiceOptions;
  /** How the finished video looks: size, background, zoom, cursor. */
  look?: LookOptions;
  /** Frame rate of the finished video. Default 60; `--fps` overrides it. */
  fps?: number;
}

/** Options for `window()`. */
export interface WindowOptions {
  /** Shown above the window and in the steps, such as "Customer". Default "Window 2", "Window 3"… */
  label?: string;
  /** A saved session for this window, so it can be signed in as someone else. Relative to the script. */
  storageState?: string;
  /** Page to open in it, relative to the base URL. */
  url?: string;
}

export interface TakeContext {
  page: Page;
  context: BrowserContext;
  /**
   * Opens another browser window with its own cookies and storage (a separate
   * Playwright context), to show a second user. It comes on camera at once, and the
   * video cuts to whichever window the take acts in, as it does between tabs.
   * Not available on the virtual clock.
   */
  window: (opts?: WindowOptions) => Promise<Page>;
  /** Labels a moment in the track, for chapters and captions later. */
  mark: (label: string) => void;
  /** Holds the camera still for `ms` milliseconds. */
  pause: (ms: number) => Promise<void>;
  /**
   * Scrolls by `dy` CSS px (negative is up) like a trackpad, eased over a few hundred ms,
   * under the pointer or at `opts.at`. Smoother on video than looping `page.mouse.wheel`,
   * which slowMo turns into a jump every few hundred ms.
   */
  scroll: (dy: number, opts?: ScrollOptions) => Promise<void>;
  /**
   * Drags an element onto another one, or by a distance, in one smooth move:
   * `drag(card, doneColumn)`, `drag(handle, { dx: 120, dy: 0 })`.
   */
  drag: (from: Locator, to: DragTo, opts?: DragOptions) => Promise<void>;
  /**
   * Waits until the page has nothing left to load and has stopped changing, so that a
   * `pause()` after it shows the result and not a spinner.
   */
  settle: (opts?: SettleOptions) => Promise<void>;
  /**
   * Draws a ring around the element and a note next to it, such as "Counts per
   * person". The element is scrolled into view first; the camera frames it.
   */
  callout: (target: Locator, text: string, opts?: PointOptions) => Promise<void>;
  /** Dims the rest of the page around the element, with an optional note. */
  spotlight: (target: Locator, opts?: PointOptions & { text?: string }) => Promise<void>;
  /**
   * Speaks a line over the video, with captions, and waits until it's said. The line
   * is spoken before it starts, so the take's pacing follows the voice. Pass
   * `wait: false` to act while it speaks.
   */
  say: (text: string, opts?: { wait?: boolean }) => Promise<void>;
}

/** Options for `callout()` and `spotlight()`. */
export interface PointOptions {
  /** How long it stays up, ms. Default 2500. */
  ms?: number;
  /**
   * Wait until it goes away before the take goes on. Default true; `false` returns at
   * once, to keep it up while the take acts or speaks.
   */
  wait?: boolean;
}

export type TakeFn = (ctx: TakeContext) => Promise<void>;

export interface Take {
  config: TakeConfig;
  run: TakeFn;
}

/** What the recorder knows about the element an action landed on. */
export interface TargetInfo {
  tag: string;
  /** Short human label: aria-label, visible text, placeholder or name. */
  label?: string;
  role?: string;
  id?: string;
  testId?: string;
  /** A CSS path that can find the element again. */
  selector: string;
  box: Box;
}

interface EventBase {
  /** Milliseconds since the first frame of the video. */
  t: number;
  /** Set by edits: the camera doesn't zoom in on this action. */
  zoom?: false;
}

export interface ClickEvent extends EventBase {
  kind: 'click';
  /** Pointer position in CSS pixels. */
  x: number;
  y: number;
  button: number;
  target: TargetInfo;
}

export interface TypeEvent extends EventBase {
  kind: 'type';
  /** When the last character of this burst landed. */
  end: number;
  /** Characters inserted. Values are never recorded, only their length. */
  chars: number;
  target: TargetInfo;
}

export interface KeyEvent extends EventBase {
  kind: 'key';
  /** e.g. "Enter", "Meta+K", "Shift+Tab". */
  key: string;
  target?: TargetInfo;
}

export interface ChangeEvent extends EventBase {
  kind: 'change';
  /** "checked", "unchecked" or "selected". */
  state: string;
  /** For a select, the visible text of the chosen option. */
  option?: string;
  target: TargetInfo;
}

export interface ScrollEvent extends EventBase {
  kind: 'scroll';
  end: number;
  from: { x: number; y: number };
  to: { x: number; y: number };
  /** Absent when the window itself scrolled. */
  target?: TargetInfo;
}

export interface NavigateEvent extends EventBase {
  kind: 'navigate';
  /** Without its query string or a fragment that isn't a route: those can hold tokens. */
  url: string;
}

/** The video moved to another tab: one the take opened, or one it went back to. */
export interface TabEvent extends EventBase {
  kind: 'tab';
  /** The tab's address when it came on camera; a new tab may still be blank. */
  url: string;
  /** True for a tab the take just opened. */
  opened: boolean;
  /** Set when the video moved to another window (see `window()`): that window's label. */
  window?: string;
}

export interface MarkEvent extends EventBase {
  kind: 'mark';
  label: string;
}

/** A callout or spotlight on an element, drawn by the render from `t` to `end`. */
export interface CalloutEvent extends EventBase {
  kind: 'callout';
  end: number;
  style: 'callout' | 'spotlight';
  text?: string;
  target: TargetInfo;
}

/** A line `say()` spoke, from `t` to `end`. */
export interface SayEvent extends EventBase {
  kind: 'say';
  end: number;
  text: string;
  /** The spoken line, a WAV relative to the out folder. */
  file: string;
}

export type TrackEvent =
  | ClickEvent
  | TypeEvent
  | KeyEvent
  | ChangeEvent
  | ScrollEvent
  | NavigateEvent
  | TabEvent
  | MarkEvent
  | CalloutEvent
  | SayEvent;

export interface CursorSample {
  t: number;
  x: number;
  y: number;
}

export interface FrameRef {
  file: string;
  t: number;
}

/** The integration contract other renderers read. Version bumps on breaking change. */
export interface PageProblem {
  /** ms from the first frame; problems from before it count as 0. */
  t: number;
  /** An uncaught exception, a console.error, a request that failed, or a 4xx/5xx response. */
  kind: 'exception' | 'console' | 'network' | 'http';
  message: string;
  url?: string;
  status?: number;
}

export interface Track {
  version: 1;
  tool: { name: 'scriptcam'; version: string };
  script: string;
  /** Set when the script is a Playwright spec: the full title of the test that was filmed. */
  test?: string;
  startedAt: string;
  durationMs: number;
  viewport: Size;
  deviceScaleFactor: number;
  /** Size of the captured frames in device pixels. */
  frameSize: Size;
  /** Set when the take ran on the page's virtual clock: frames are evenly spaced, one per step. */
  clock?: 'virtual';
  /** Set when the take opened other windows: the first window's label. Tab events name the rest. */
  label?: string;
  frames: FrameRef[];
  /** The unedited screen, when recorded with `--raw`. */
  video?: { file: string; fps: number };
  events: TrackEvent[];
  cursor: CursorSample[];
  /** Errors the app raised while filming. Query strings are dropped from URLs. */
  problems: PageProblem[];
  /** Written by `render`: the finished video and the camera that made it. */
  render?: {
    file: string;
    gif?: string;
    size: Size;
    fps: number;
    durationMs: number;
    /** Where the page sits in the output, px. */
    window: Box;
    /** Camera targets in recording time; the camera eases towards each from its `t`. */
    camera: { t: number; x: number; y: number; zoom: number; reason: 'overview' | 'focus' }[];
    /** Recording time → output time. Pauses play faster. */
    timeline: { src0: number; src1: number; out0: number; out1: number }[];
  };
}
