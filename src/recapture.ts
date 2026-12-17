import { access, copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { chromium, type Browser, type Page } from 'playwright';
import { domReplayer, type DomCapture } from './dom.ts';
import { redactCss } from './instrument.ts';
import type { Box, Track } from './types.ts';

export interface RecaptureOptions {
  /** An out folder filmed with `dom`. */
  outDir: string;
  /** Text to swap, as `[from, to]` pairs, in the page's text, field values, placeholders, titles and alt text. */
  replace?: [string, string][];
  /** CSS added to every page, such as a brand colour or another font. */
  css?: string;
  /** CSS selectors of more elements to hide. */
  redact?: string[];
  /** How they're hidden. Default blur. */
  redactStyle?: 'blur' | 'block';
  /** Put back the frames as they were filmed and change nothing else. */
  reset?: boolean;
}

export interface RecaptureResult {
  /** Frames written. */
  frames: number;
  /** Distinct page states shot; the other frames repeat one of them. */
  shots: number;
  /** Frames where canvases, videos or embeds were copied from the filmed frame, which the DOM can't redraw. */
  patched: number;
  /**
   * Frames kept as filmed because they show a page the DOM capture has no snapshot of
   * yet: one that painted after a navigation but before its load, when rrweb takes it.
   */
  kept: number;
}

const ORIGINALS = 'frames.pixels';
const QUALITY = 92;
/** A frame and the change it shows are stamped by different clocks a few ms apart: an event this close after a frame counts as in it, ms. */
const SLACK_MS = 20;

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

/**
 * Films a take again from its DOM capture (dom.json) instead of from the app: the page
 * is rebuilt state by state at each frame's moment, with text swapped, CSS added or more
 * elements hidden, and shot in place of the filmed frame. The filmed frames are kept in
 * frames.pixels/ to start from each time. Render afterwards to make the video.
 */
export async function recapture(opts: RecaptureOptions): Promise<RecaptureResult> {
  const outDir = path.resolve(opts.outDir);
  const track = JSON.parse(await readFile(path.join(outDir, 'track.json'), 'utf8')) as Track;
  const framesDir = path.join(outDir, 'frames');
  const originals = path.join(outDir, ORIGINALS);
  const original = (file: string) => path.join(outDir, file.replace(/^frames\//, `${ORIGINALS}/`));

  if (opts.reset) {
    if (await exists(originals)) {
      await rm(framesDir, { recursive: true, force: true });
      await rename(originals, framesDir);
    }
    return { frames: track.frames.length, shots: 0, patched: 0, kept: 0 };
  }

  const dom = JSON.parse(await readFile(path.join(outDir, 'dom.json'), 'utf8').catch(() => {
    throw new Error(`${path.relative(process.cwd(), outDir) || '.'} has no dom.json: film it with --dom (record) or dom: true first`);
  })) as DomCapture;
  if (track.events.some((e) => e.kind === 'tab')) throw new Error('recapture works on takes that stay in one tab; this one switches tabs');
  if (!dom.events.some((e) => e.type === 2)) throw new Error('dom.json has no snapshot of the page');
  for (const [from] of opts.replace ?? []) if (!from) throw new Error('replace: the text to swap out is empty');

  if (!(await exists(originals))) await rename(framesDir, originals);
  await rm(framesDir, { recursive: true, force: true });
  await mkdir(framesDir, { recursive: true });

  const styles = [opts.css ?? '', opts.redact?.length ? redactCss(opts.redact, opts.redactStyle ?? 'blur') : ''].filter(Boolean);
  const { width, height } = track.viewport;
  const scale = track.frameSize.width / width;
  const first = dom.events[0]!.timestamp;
  // Page clock times of each navigation and each full snapshot, oldest first.
  const navigations = track.events.flatMap((e) => (e.kind === 'navigate' ? [dom.t0 + e.t] : []));
  const snapshots = dom.events.flatMap((e) => (e.type === 2 ? [e.timestamp] : []));
  const latest = (times: number[], at: number) => times.findLast((t) => t <= at);

  let browser: Browser | undefined;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: track.viewport, deviceScaleFactor: track.deviceScaleFactor });
    await openPlayer(page, dom, styles, opts.replace ?? []);

    let shots = 0;
    let patched = 0;
    let kept = 0;
    let lastState = -1;
    let lastFile = '';
    let next = 0; // events at or before the frame's moment
    for (const frame of track.frames) {
      const at = dom.t0 + frame.t + SLACK_MS;
      while (next < dom.events.length && dom.events[next]!.timestamp <= at) next++;
      const file = path.join(outDir, frame.file);
      // A page that has navigated shows nothing the capture has until its snapshot: keep the filmed frame.
      const navigated = latest(navigations, dom.t0 + frame.t);
      if (navigated !== undefined && (latest(snapshots, at) ?? -Infinity) < navigated) {
        await copyFile(original(frame.file), file);
        kept++;
        lastState = -1;
        continue;
      }
      // Between events the rebuilt page doesn't change: repeat the last shot.
      if (next === lastState) {
        await copyFile(lastFile, file);
        continue;
      }
      lastState = next;
      lastFile = file;
      shots++;
      const keep = await showAt(page, Math.max(0, at - first));
      let jpeg = await page.screenshot({ type: 'jpeg', quality: QUALITY, clip: { x: 0, y: 0, width, height } });
      if (keep.length) {
        jpeg = await patch(jpeg, original(frame.file), keep, scale);
        patched++;
      }
      await writeFile(file, jpeg);
    }
    return { frames: track.frames.length, shots, patched, kept };
  } finally {
    await browser?.close();
  }
}

/** Loads rrweb's player in the page with the capture, the added styles and the text swaps. */
async function openPlayer(page: Page, dom: DomCapture, styles: string[], replace: [string, string][]): Promise<void> {
  const lib = await domReplayer();
  await page.setContent(
    `<!doctype html><html><head><style>${lib.css}
html, body { margin: 0; padding: 0; overflow: hidden; background: #fff; }
.replayer-wrapper { position: absolute; left: 0; top: 0; }
.replayer-wrapper > iframe { border: 0 !important; display: block; }
.replayer-mouse, .replayer-mouse-tail { display: none !important; }
</style></head><body><div id="root"></div></body></html>`,
  );
  await page.addScriptTag({ content: lib.js });
  await page.evaluate(
    ({ events, styles, replace }) => {
      // The player inserts each string as one rule, so split the stylesheets into theirs.
      const rules: string[] = [];
      for (const css of styles) {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(css);
        for (const rule of Array.from(sheet.cssRules)) rules.push(rule.cssText);
      }
      type Player = { pause(ms: number): void; iframe: HTMLIFrameElement };
      const lib = (window as unknown as { __scriptcamReplay: { Replayer: new (events: unknown[], opts: object) => Player } }).__scriptcamReplay;
      const player = new lib.Replayer(events, {
        root: document.getElementById('root'),
        mouseTail: false,
        showWarning: false,
        skipInactive: false,
        triggerFocus: false,
        pauseAnimation: true,
        insertStyleRules: rules,
      });
      // What each text node and attribute was set to, so a swap whose result contains
      // the original text isn't applied twice.
      const written = new WeakMap<Node, string>();
      const swap = (s: string): string => replace.reduce((acc, [from, to]) => acc.split(from).join(to), s);
      const swapAll = (): void => {
        const doc = player.iframe.contentDocument;
        if (!doc || !replace.length) return;
        const walker = doc.createTreeWalker(doc, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (n.nodeType === Node.TEXT_NODE) {
            const t = n as Text;
            if (written.get(t) === t.data) continue;
            const next = swap(t.data);
            if (next !== t.data) t.data = next;
            written.set(t, next);
          } else {
            const el = n as Element;
            for (const name of ['placeholder', 'title', 'alt', 'aria-label', 'value']) {
              const v = el.getAttribute(name);
              if (v === null) continue;
              const attr = el.getAttributeNode(name)!;
              if (written.get(attr) === v) continue;
              const next = swap(v);
              if (next !== v) el.setAttribute(name, next);
              written.set(el.getAttributeNode(name)!, next);
            }
            if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
              const field = el as HTMLInputElement;
              if (written.get(field) !== field.value) {
                field.value = swap(field.value);
                written.set(field, field.value);
              }
            }
          }
        }
      };
      (window as unknown as { __show: (ms: number) => Promise<{ x: number; y: number; width: number; height: number }[]> }).__show = async (ms) => {
        player.pause(ms);
        swapAll();
        const doc = player.iframe.contentDocument;
        if (!doc) return [];
        // Pictures inlined as data URLs decode in the background.
        await Promise.race([Promise.all(Array.from(doc.images).map((img) => img.decode().catch(() => {}))), new Promise((r) => setTimeout(r, 1000))]);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        // What the DOM can't redraw: the filmed frame's pixels are kept there.
        const boxes: { x: number; y: number; width: number; height: number }[] = [];
        for (const el of Array.from(doc.querySelectorAll('canvas, video, embed, object, iframe'))) {
          if (el.tagName === 'IFRAME') {
            const inner = (el as HTMLIFrameElement).contentDocument;
            if (inner && inner.body && inner.body.childElementCount > 0) continue; // same-origin: rebuilt
          }
          const r = el.getBoundingClientRect();
          const x = Math.max(0, r.left);
          const y = Math.max(0, r.top);
          const w = Math.min(window.innerWidth, r.right) - x;
          const h = Math.min(window.innerHeight, r.bottom) - y;
          if (w > 0 && h > 0) boxes.push({ x, y, width: w, height: h });
        }
        return boxes;
      };
    },
    { events: dom.events, styles, replace },
  );
}

async function showAt(page: Page, ms: number): Promise<Box[]> {
  return page.evaluate((t) => (window as unknown as { __show: (ms: number) => Promise<Box[]> }).__show(t), ms);
}

/** Copies the filmed frame's pixels into `boxes` (CSS px) of the new shot. */
async function patch(shot: Buffer, originalFile: string, boxes: Box[], scale: number): Promise<Buffer> {
  const [img, orig] = await Promise.all([loadImage(shot), loadImage(await readFile(originalFile))]);
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  for (const b of boxes) {
    const [x, y, w, h] = [b.x * scale, b.y * scale, b.width * scale, b.height * scale];
    ctx.drawImage(orig, x, y, w, h, x, y, w, h);
  }
  return canvas.encode('jpeg', QUALITY);
}
