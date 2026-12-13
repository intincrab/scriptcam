import type { CameraOptions } from './camera.ts';
import type { IdleOptions } from './timeline.ts';
import type { Size } from './types.ts';

/** How the finished video looks. Every field is optional; the defaults are meant to ship as is. */
export interface LookOptions {
  /** Output size in pixels. Default 1920×1080. */
  size?: Size;
  /**
   * Two colours for a gradient, top-left to bottom-right, or an image file (PNG, JPEG,
   * WebP) relative to the take script, scaled to cover the frame. Default a soft
   * indigo-to-violet gradient.
   */
  background?: [string, string] | string;
  /** Space around the window, as a fraction of the output's shorter side. Default 0.07. */
  padding?: number;
  /** Corner radius of the window, output px. Default 18. */
  radius?: number;
  /** Draw a drop shadow under the window. Default true. */
  shadow?: boolean;
  /** Zoom in on actions, or `false` to keep the whole page in view. */
  camera?: CameraOptions | false;
  /** Speed up long pauses, or `false` to play everything at normal speed. */
  speedUpIdle?: IdleOptions | false;
  /** Draw a smoothed cursor with click ripples. Default true. */
  cursor?: boolean;
  /** Show shortcut keys (Enter, ⌘K…) as chips at the bottom. Default true. */
  keys?: boolean;
  /** Show the window's label (see `window()`) above it, when a take films more than one. Default true. */
  labels?: boolean;
  /** Colour of callouts: their ring and note. Default a deep violet. */
  accent?: string;
  /** Show what `say()` speaks as captions at the bottom of the window. Default true. */
  captions?: boolean;
}

export type Look = Required<Omit<LookOptions, 'camera' | 'speedUpIdle'>> & {
  camera: CameraOptions | false;
  speedUpIdle: IdleOptions | false;
};

export function resolveLook(o: LookOptions = {}): Look {
  return {
    size: o.size ?? { width: 1920, height: 1080 },
    background: o.background ?? ['#7b8cf5', '#c07fd6'],
    padding: o.padding ?? 0.07,
    radius: o.radius ?? 18,
    shadow: o.shadow ?? true,
    camera: o.camera ?? {},
    speedUpIdle: o.speedUpIdle ?? {},
    cursor: o.cursor ?? true,
    keys: o.keys ?? true,
    labels: o.labels ?? true,
    accent: o.accent ?? '#5b4cf5',
    captions: o.captions ?? true,
  };
}

/** Where the window sits in the output: as large as the padding allows, at the page's aspect ratio. */
export function windowRect(look: Look, viewport: Size): { x: number; y: number; width: number; height: number } {
  const pad = Math.round(Math.min(look.size.width, look.size.height) * look.padding);
  const availW = look.size.width - 2 * pad;
  const availH = look.size.height - 2 * pad;
  const aspect = viewport.width / viewport.height;
  let width = availW;
  let height = width / aspect;
  if (height > availH) {
    height = availH;
    width = height * aspect;
  }
  width = Math.round(width);
  height = Math.round(height);
  return { x: Math.round((look.size.width - width) / 2), y: Math.round((look.size.height - height) / 2), width, height };
}
