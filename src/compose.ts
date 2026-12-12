import { createCanvas, Path2D, type Canvas, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { windowRect, type Look } from './look.ts';
import type { SceneFrame } from './scene-frame.ts';
import type { Box, Size } from './types.ts';

/** The pointer as an SVG path, tip at (0, 0), about 12.6 × 19.8 units. */
export const CURSOR_PATH = 'M0 0L0 17L4.2 13.2L7.2 19.8L10 18.6L7.1 12.2L12.6 12.2Z';

export interface FrameInput {
  source: Image;
  /** The part of the page in view, CSS px. */
  crop: Box;
  cursor?: SceneFrame['cursor'];
  ripples: SceneFrame['ripples'];
  /** Shortcut chip and its opacity, 0–1. */
  chip?: { text: string; alpha: number };
  /** The window's label, drawn above it. */
  label?: string;
}

/** Where a compositor draws, for layouts other than one window in the middle. */
export interface ComposeLayout {
  /** The window, output px. Default: centred, as large as the padding allows. */
  window?: Box;
  /** Windows whose shadows go under the background drawn once. Default: just `window`. */
  shadows?: Box[];
  /** Draw on another compositor's canvas, without drawing the background again. */
  shareWith?: Compositor;
}

/** Draws finished frames: background, framed window, camera crop and overlays. */
export class Compositor {
  readonly canvas: Canvas;
  private readonly ctx: SKRSContext2D;
  private readonly base: Canvas | undefined;
  private readonly win: Box;
  private readonly look: Look;
  private readonly deviceScaleFactor: number;
  private readonly backdrop: Image | undefined;

  /** `backdrop` is the background image, when the look names one. */
  constructor(look: Look, viewport: Size, deviceScaleFactor: number, backdrop?: Image, layout: ComposeLayout = {}) {
    this.look = look;
    this.backdrop = backdrop;
    this.deviceScaleFactor = deviceScaleFactor;
    this.canvas = layout.shareWith?.canvas ?? createCanvas(look.size.width, look.size.height);
    this.ctx = this.canvas.getContext('2d');
    this.ctx.imageSmoothingQuality = 'high';
    this.win = layout.window ?? windowRect(look, viewport);
    this.base = layout.shareWith ? undefined : this.drawBase(layout.shadows ?? [this.win]);
  }

  /** The window on the canvas, output px. */
  get window(): Box {
    return this.win;
  }

  /** The background and the windows' shadows never change, so they are drawn once. */
  private drawBase(shadows: Box[]): Canvas {
    const { width, height } = this.look.size;
    const base = createCanvas(width, height);
    const ctx = base.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    drawBackground(ctx, this.look, this.backdrop);
    if (this.look.shadow) {
      for (const w of shadows) {
        ctx.save();
        ctx.shadowColor = 'rgba(20, 16, 60, 0.38)';
        ctx.shadowBlur = Math.round(height * 0.05);
        ctx.shadowOffsetY = Math.round(height * 0.018);
        ctx.fillStyle = '#000';
        roundRect(ctx, w.x, w.y, w.width, w.height, this.look.radius);
        ctx.fill();
        ctx.restore();
      }
    }
    return base;
  }

  draw(f: FrameInput): void {
    const ctx = this.ctx;
    const w = this.win;
    const rect = f.crop;
    const s = this.deviceScaleFactor;
    if (this.base) ctx.drawImage(this.base, 0, 0);

    ctx.save();
    roundRect(ctx, w.x, w.y, w.width, w.height, this.look.radius);
    ctx.clip();
    ctx.drawImage(f.source, rect.x * s, rect.y * s, rect.width * s, rect.height * s, w.x, w.y, w.width, w.height);

    // Page CSS px → output px, through the camera.
    const k = w.width / rect.width;
    const toOut = (x: number, y: number) => [w.x + (x - rect.x) * k, w.y + (y - rect.y) * k] as const;
    for (const r of f.ripples) {
      const [x, y] = toOut(r.x, r.y);
      const fade = 1 - r.progress;
      ctx.beginPath();
      ctx.arc(x, y, (10 + 24 * easeOut(r.progress)) * k, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,255,255,${0.45 * fade})`;
      ctx.fill();
      ctx.lineWidth = 1.5 * k;
      ctx.strokeStyle = `rgba(30,30,60,${0.35 * fade})`;
      ctx.stroke();
    }
    if (f.cursor) {
      const [x, y] = toOut(f.cursor.x, f.cursor.y);
      drawArrow(ctx, x, y, f.cursor.scale);
    }
    ctx.restore();

    if (f.chip && f.chip.alpha > 0) this.drawChip(f.chip.text, f.chip.alpha);
    if (f.label) this.drawLabel(f.label);
  }

  /** A pill with the window's label, above its top-left corner, or just inside it when there is no room. */
  private drawLabel(text: string): void {
    const ctx = this.ctx;
    const h = Math.round(this.look.size.height * 0.036);
    const gap = Math.round(h * 0.3);
    const outside = this.win.y >= h + gap * 2;
    ctx.save();
    ctx.font = `600 ${Math.round(h * 0.48)}px -apple-system, "SF Pro Text", "Segoe UI", "Helvetica Neue", Arial, system-ui, sans-serif`;
    const dot = h * 0.18;
    const width = ctx.measureText(text).width + h * 0.7 + dot * 2 + h * 0.3;
    const x = this.win.x + (outside ? 0 : gap);
    const y = outside ? this.win.y - h - gap : this.win.y + gap;
    ctx.shadowColor = 'rgba(0,0,0,0.25)';
    ctx.shadowBlur = h * 0.35;
    ctx.fillStyle = 'rgba(24, 24, 32, 0.86)';
    roundRect(ctx, x, y, width, h, h / 2);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#7ee2a8';
    ctx.beginPath();
    ctx.arc(x + h * 0.35 + dot, y + h / 2, dot, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + h * 0.35 + dot * 2 + h * 0.3, y + h / 2 + 1);
    ctx.restore();
  }

  private drawChip(text: string, alpha: number): void {
    const ctx = this.ctx;
    const h = Math.round(this.look.size.height * 0.05);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `600 ${Math.round(h * 0.46)}px -apple-system, "SF Pro Text", "Segoe UI", "Helvetica Neue", Arial, system-ui, sans-serif`;
    const width = ctx.measureText(text).width + h * 0.9;
    const x = this.win.x + (this.win.width - width) / 2;
    const y = this.win.y + this.win.height - h * 1.6;
    ctx.shadowColor = 'rgba(0,0,0,0.3)';
    ctx.shadowBlur = h * 0.4;
    ctx.fillStyle = 'rgba(24, 24, 32, 0.88)';
    roundRect(ctx, x, y, width, h, h / 2);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + width / 2, y + h / 2 + 1);
    ctx.restore();
  }

  /** The frame's pixels as RGBA. Every pixel is opaque, so premultiplied equals straight. */
  pixels(): Buffer {
    return this.canvas.data();
  }
}

const easeOut = (p: number) => 1 - (1 - p) ** 3;

/** The look's background over the whole canvas: the image scaled to cover, or the gradient with a soft light. */
export function drawBackground(ctx: SKRSContext2D, look: Look, backdrop: Image | undefined): void {
  const { width, height } = look.size;
  if (backdrop) {
    // Cover: scale to fill the frame, centred, cropping whichever sides overflow.
    const s = Math.max(width / backdrop.width, height / backdrop.height);
    ctx.drawImage(backdrop, (width - backdrop.width * s) / 2, (height - backdrop.height * s) / 2, backdrop.width * s, backdrop.height * s);
    return;
  }
  const [from, to] = look.background as [string, string];
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, from);
  grad.addColorStop(1, to);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  // A soft light from the top keeps a flat gradient from looking like a slide.
  const glow = ctx.createRadialGradient(width * 0.3, -height * 0.2, 0, width * 0.3, -height * 0.2, width * 0.9);
  glow.addColorStop(0, 'rgba(255,255,255,0.35)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
}

function roundRect(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** A classic pointer, tip at (x, y), drawn in a 12×20 unit box. */
function drawArrow(ctx: SKRSContext2D, x: number, y: number, scale: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const arrow = new Path2D(CURSOR_PATH);
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 1;
  ctx.fillStyle = '#111';
  ctx.fill(arrow);
  ctx.shadowColor = 'transparent';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = '#fff';
  ctx.stroke(arrow);
  ctx.restore();
}

/** "Meta+Shift+K" → "⌘ ⇧ K", "Enter" → "↵ Enter". */
export function chipText(key: string): string {
  const names: Record<string, string> = {
    Meta: '⌘',
    Control: '⌃',
    Alt: '⌥',
    Shift: '⇧',
    Enter: '↵ Enter',
    Escape: 'Esc',
    Backspace: '⌫',
    Tab: '⇥ Tab',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    ' ': 'Space',
  };
  return key
    .split(/\+(?=.)/) // "Meta++" is Meta and the plus key

    .map((part) => names[part] ?? (part.length === 1 ? part.toUpperCase() : part))
    .join(' ');
}
