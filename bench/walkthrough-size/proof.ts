// Locked proof for the wish "walkthrough.html 10x smaller without changing what it shows".
//
//   node bench/walkthrough-size/proof.ts            check the current code against baseline.json
//   node bench/walkthrough-size/proof.ts --capture  write baseline.json (run once, on the unmodified code)
//
// For every case it writes walkthrough.html with the CLI, then checks:
//   1. the page data minus pictures (title, screens and their text, hotspots, order, narration,
//      accent, credit, background apart from its picture) deep-equals the baseline;
//   2. in Chromium, at two retina viewports, stepping through every screen with the keyboard: the count,
//      tip, card and hotspot (text, classes, place) match the baseline, nothing is fetched from the
//      network, no page errors; and what the stage shows, compared by PSNR with the source frame from
//      the recording shown in the same stage, is no more than 0.5 dB below the baseline on every
//      screen; the same for the page background against its source photo.
// It prints one line: bytes=<tasks in place> ... equivalence=PASS|FAIL, and exits non-zero on failure.

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { chromium, type Browser, type Page } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const BASELINE = path.join(here, 'baseline.json');
const TOLERANCE_DB = 0.5;
const PSNR_CAP = 99;

interface Case {
  name: string;
  /** Out folder of a take or reel. */
  dir: string;
  /** Copy the folder somewhere its script can't be found, so the walkthrough has no look. */
  copy?: boolean;
  /** Source photo of the look's background, when the page shows one. */
  bg?: string;
  heldout?: boolean;
}

const CASES: Case[] = [
  { name: 'tasks', dir: 'bench/.cache/tasks', bg: 'examples/backgrounds/varanasi-ghats.jpg' },
  { name: 'tasks-plain', dir: 'bench/.cache/tasks', copy: true },
  { name: 'narrate', dir: 'bench/walkthrough-size/heldout/narrate', heldout: true },
  { name: 'squoosh', dir: 'bench/walkthrough-size/heldout/squoosh', bg: 'examples/backgrounds/tiger.jpg', heldout: true },
  { name: 'tone', dir: 'bench/walkthrough-size/heldout/tone', heldout: true },
];

const VIEWS = [
  // Both at 2x, as on a retina screen: the picture is drawn larger than it's kept, the same way every run.
  // (At 1x Chromium shrinks a picture one of two ways, depending on whether it was decoded ahead, so the
  // same bytes measure 36.23 or 36.74 dB, too unsteady for a 0.5 dB check.)
  { name: '1600x1000@2', viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 },
  { name: '1200x800@2', viewport: { width: 1200, height: 800 }, deviceScaleFactor: 2 },
];

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
interface ScreenUi {
  [k: string]: Json;
}
interface ViewResult {
  ui: ScreenUi[];
  psnr: number[];
  bgPsnr: number;
}
interface CaseBaseline {
  bytes: number;
  data: Json;
  /** Source frame of each screen, relative to the case folder, or null for a screen without one. */
  frames: (string | null)[];
  views: Record<string, ViewResult>;
  /** sha256 of every input the case reads. */
  inputs: Record<string, string>;
}

const capture = process.argv.includes('--capture');
const failures: string[] = [];
const fail = (msg: string) => failures.push(msg);

function sha(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function rel(file: string): string {
  return path.relative(root, file);
}

/** Writes walkthrough.html for the case with the CLI and returns its path. */
function build(c: Case, dir: string): string {
  const r = spawnSync(process.execPath, [path.join(root, 'src/cli.ts'), 'walkthrough', dir], { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${c.name}: walkthrough failed\n${r.stdout}\n${r.stderr}`);
  return path.join(dir, 'walkthrough.html');
}

function pageData(html: string): Record<string, Json> {
  const m = /<script type="application\/json" id="walkthrough">(.*?)<\/script>/s.exec(html);
  if (!m) throw new Error('no walkthrough data in the page');
  return JSON.parse(m[1]!) as Record<string, Json>;
}

/** The page data minus pictures: what must not change. */
function withoutPictures(data: Record<string, Json>): Json {
  const screens = (data.screens as Record<string, Json>[]).map(({ image: _image, ...s }) => s);
  const background = String(data.background).replace(/url\("data:[^"]*"\)/g, 'url(<picture>)');
  return { title: data.title!, accent: data.accent!, credit: data.credit!, background, screens };
}

function canon(v: Json): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canon(v[k]!)}`)
      .join(',')}}`;
  return JSON.stringify(v);
}

async function pixels(buf: Buffer, w?: number, h?: number): Promise<{ w: number; h: number; d: Uint8ClampedArray }> {
  const img = await loadImage(buf);
  const W = w ?? img.width,
    H = h ?? img.height;
  const c = createCanvas(W, H);
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, 0, 0, W, H);
  return { w: W, h: H, d: x.getImageData(0, 0, W, H).data };
}

function mse(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let s = 0;
  for (let i = 0; i < a.length; i += 4) {
    const r = a[i]! - b[i]!,
      g = a[i + 1]! - b[i + 1]!,
      bl = a[i + 2]! - b[i + 2]!;
    s += r * r + g * g + bl * bl;
  }
  return s / ((a.length / 4) * 3);
}

async function psnr(a: Buffer, b: Buffer): Promise<number> {
  const [pa, pb] = await Promise.all([pixels(a), pixels(b)]);
  if (pa.w !== pb.w || pa.h !== pb.h) return -1;
  const e = mse(pa.d, pb.d);
  return e === 0 ? PSNR_CAP : Math.min(PSNR_CAP, 10 * Math.log10((255 * 255) / e));
}

function listFrames(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (path.basename(d) === 'frames' && e.name.endsWith('.jpg')) out.push(p);
    }
  };
  walk(dir);
  return out.sort();
}

/** Capture only: which recorded frame each baseline picture is, by the nearest one in pixels. */
async function sourceFrames(dir: string, images: string[]): Promise<string[]> {
  const frames = listFrames(dir);
  const small = await Promise.all(frames.map(async (f) => (await pixels(readFileSync(f), 160, 100)).d));
  const out: string[] = [];
  for (const url of images) {
    const buf = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
    const s = (await pixels(buf, 160, 100)).d;
    const ranked = frames.map((f, i) => ({ f, e: mse(s, small[i]!) })).sort((a, b) => a.e - b.e).slice(0, 6);
    const big = await pixels(buf);
    let best = ranked[0]!.f,
      bestE = Infinity;
    for (const { f } of ranked) {
      const e = mse(big.d, (await pixels(readFileSync(f), big.w, big.h)).d);
      if (e < bestE) [best, bestE] = [f, e];
    }
    out.push(path.relative(dir, best));
  }
  return out;
}

const HIDE_OVERLAYS = '.hot,.tip,.card{visibility:hidden!important}';

/** A screenshot once nothing has changed for 750 ms: a picture still decoding or composing isn't taken for the screen's. */
async function stableShot(take: () => Promise<Buffer>): Promise<Buffer> {
  let prev = await take();
  let same = 0;
  for (let n = 0; n < 60; n++) {
    await new Promise((r) => setTimeout(r, 250));
    const next = await take();
    same = next.equals(prev) ? same + 1 : 0;
    if (same >= 3) return next;
    prev = next;
  }
  throw new Error('the stage never settled');
}

/** PSNR of what the stage shows, without the highlight, the tip and the card over it, against the same stage showing the recorded frame itself. */
async function stagePsnr(page: Page, frameUrl: string | null): Promise<number> {
  const stage = page.locator('.stage');
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const style = await page.addStyleTag({ content: HIDE_OVERLAYS });
  const shown = await stableShot(() => stage.screenshot({ type: 'png', animations: 'disabled' }));
  await style.evaluate((el) => (el as Element).remove());
  await page.evaluate(async (src) => {
    const st = document.querySelector('.stage') as HTMLElement;
    for (const el of [...st.children] as HTMLElement[]) {
      el.dataset.proofVis = el.style.visibility;
      el.style.setProperty('visibility', 'hidden', 'important');
    }
    if (src) {
      const img = document.createElement('img');
      img.id = 'proof-ref';
      img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:1;visibility:visible';
      img.src = src;
      st.appendChild(img);
      await img.decode();
    }
  }, frameUrl);
  const ref = await stableShot(() => stage.screenshot({ type: 'png', animations: 'disabled' }));
  await page.evaluate(() => {
    document.getElementById('proof-ref')?.remove();
    for (const el of [...document.querySelector('.stage')!.children] as HTMLElement[]) {
      el.style.visibility = el.dataset.proofVis ?? '';
      delete el.dataset.proofVis;
    }
  });
  return psnr(shown, ref);
}

/** What the page shows at one viewport, screen by screen. */
async function inspect(browser: Browser, c: Case, html: string, dir: string, frames: (string | null)[], refBackground: string, view: (typeof VIEWS)[number]): Promise<ViewResult & { errors: string[]; requests: string[] }> {
  const ctx = await browser.newContext({ viewport: view.viewport, deviceScaleFactor: view.deviceScaleFactor, reducedMotion: 'reduce' });
  const requests: string[] = [];
  await ctx.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('file:') || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    requests.push(u);
    return route.abort();
  });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(pathToFileURL(html).href);
  await page.waitForLoadState('load');
  const n = frames.length;
  const ui: ScreenUi[] = [];
  const ps: number[] = [];
  for (let i = 0; i < n; i++) {
    if (i > 0) await page.keyboard.press('ArrowRight');
    await page.waitForFunction((want) => document.querySelector('.count')?.textContent === want, `${i + 1} / ${n}`, { timeout: 5000 }).catch(() => fail(`${c.name} ${view.name}: screen ${i + 1} never came up`));
    ps.push(await stagePsnr(page, frames[i] ? pathToFileURL(path.join(dir, frames[i]!)).href : null));
    ui.push(await readUi(page));
  }
  // The background: the page with everything on it hidden, then the source photo in its place.
  await page.keyboard.press('Home');
  const bgStyle = await page.addStyleTag({ content: '.wt{visibility:hidden!important}' });
  const bgShown = await stableShot(() => page.screenshot({ type: 'png', animations: 'disabled' }));
  await bgStyle.evaluate((el) => (el as Element).remove());
  await page.evaluate(async (bg) => {
    for (const el of [...document.body.children] as HTMLElement[]) el.style.setProperty('visibility', 'hidden', 'important');
    document.body.style.background = bg;
    const m = /url\("([^"]+)"\)/.exec(bg);
    if (m) {
      const img = new Image();
      img.src = m[1]!;
      await img.decode();
    }
  }, refBackground);
  const bgRef = await stableShot(() => page.screenshot({ type: 'png', animations: 'disabled' }));
  const bgPsnr = await psnr(bgShown, bgRef);
  await ctx.close();
  return { ui, psnr: ps, bgPsnr, errors, requests };
}

async function readUi(page: Page): Promise<ScreenUi> {
  // Plain JSON: what the page shows, read in the browser.
  return (await readUiRaw(page)) as unknown as ScreenUi;
}

function readUiRaw(page: Page) {
  return page.evaluate(() => {
    const st = document.querySelector('.stage')!.getBoundingClientRect();
    const box = (el: Element | null) => {
      if (!el) return null;
      const h = el as HTMLElement;
      const cs = getComputedStyle(h);
      if (h.hidden || cs.display === 'none') return { hidden: true };
      const r = h.getBoundingClientRect();
      return {
        x: Math.round(r.x - st.x),
        y: Math.round(r.y - st.y),
        w: Math.round(r.width),
        h: Math.round(r.height),
        text: h.innerText,
        cls: h.className,
        side: h.dataset.side ?? null,
        visibility: cs.visibility,
      };
    };
    return {
      title: document.title,
      h1: document.querySelector('h1')?.textContent ?? null,
      count: document.querySelector('.count')?.textContent ?? null,
      hash: location.hash,
      progress: (document.querySelector('.progress div') as HTMLElement | null)?.style.width ?? null,
      stage: { w: Math.round(st.width), h: Math.round(st.height) },
      hot: box(document.querySelector('.hot')),
      hotLabel: document.querySelector('.hot')?.getAttribute('aria-label') ?? null,
      tip: box(document.querySelector('.tip')),
      card: box(document.querySelector('.card')),
      under: (document.querySelector('.under') as HTMLElement | null)?.innerText ?? null,
      credit: box(document.querySelector('.credit')),
    };
  });
}

function inputsOf(c: Case, dir: string, frames: (string | null)[]): Record<string, string> {
  const files = new Set<string>();
  for (const f of ['track.json', 'steps.json', 'reel.json']) if (existsSync(path.join(dir, f))) files.add(f);
  for (const f of readdirSync(dir, { withFileTypes: true }))
    if (f.isDirectory()) for (const j of ['track.json', 'steps.json']) if (existsSync(path.join(dir, f.name, j))) files.add(path.join(f.name, j));
  for (const f of frames) if (f) files.add(f);
  const out: Record<string, string> = {};
  for (const f of [...files].sort()) out[f] = sha(path.join(dir, f));
  if (c.bg) out[`bg:${c.bg}`] = sha(path.join(root, c.bg));
  return out;
}

async function main() {
  const baseline: Record<string, CaseBaseline> = capture ? {} : JSON.parse(readFileSync(BASELINE, 'utf8'));
  const browser = await chromium.launch();
  const sizes: Record<string, number> = {};
  const notes: string[] = [];
  try {
    for (const c of CASES) {
      const src = path.join(root, c.dir);
      if (!existsSync(src)) throw new Error(`${c.name}: ${c.dir} is missing`);
      let dir = src;
      let tmp: string | undefined;
      if (c.copy) {
        tmp = mkdtempSync(path.join(tmpdir(), 'wish-walk-'));
        dir = path.join(tmp, c.name);
        cpSync(src, dir, { recursive: true, filter: (f) => !f.endsWith('walkthrough.html') && !f.endsWith('.mp4') });
      }
      try {
        const file = build(c, dir);
        const html = readFileSync(file, 'utf8');
        const bytes = statSync(file).size;
        sizes[c.name] = bytes;
        const data = pageData(html);
        const plain = withoutPictures(data);
        const base = baseline[c.name];
        let frames: (string | null)[];
        if (capture) {
          const imgs = data.images as string[];
          const mapped = await sourceFrames(dir, imgs);
          frames = (data.screens as { image?: number }[]).map((s) => (s.image === undefined ? null : mapped[s.image]!));
        } else {
          if (!base) throw new Error(`${c.name}: not in baseline.json`);
          frames = base.frames;
          if (canon(plain) !== canon(base.data)) fail(`${c.name}: page data minus pictures differs from the baseline`);
          const inputs = inputsOf(c, dir, frames);
          if (canon(inputs) !== canon(base.inputs)) fail(`${c.name}: the recording it reads is not the one the baseline was captured from`);
        }
        const bgString = String(data.background);
        const refBackground = c.bg ? bgString.replace(/url\("data:[^"]*"\)/, `url("${pathToFileURL(path.join(root, c.bg)).href}")`) : bgString;
        if (/url\("data:/.test(bgString) !== Boolean(c.bg)) fail(`${c.name}: background picture expected ${c.bg ? 'present' : 'absent'}`);
        const views: Record<string, ViewResult> = {};
        for (const v of VIEWS) {
          const r = await inspect(browser, c, file, dir, frames, refBackground, v);
          views[v.name] = { ui: r.ui, psnr: r.psnr, bgPsnr: r.bgPsnr };
          if (r.errors.length) fail(`${c.name} ${v.name}: page errors: ${r.errors.join('; ')}`);
          if (r.requests.length) fail(`${c.name} ${v.name}: fetched ${r.requests.join(', ')}`);
          if (capture) continue;
          const bv = base!.views[v.name]!;
          r.ui.forEach((u, i) => {
            if (canon(u) !== canon(bv.ui[i]!)) fail(`${c.name} ${v.name}: screen ${i + 1} shows different text, highlight or layout\n  now  ${canon(u)}\n  was  ${canon(bv.ui[i]!)}`);
          });
          let worst = Infinity;
          r.psnr.forEach((p, i) => {
            const d = p - bv.psnr[i]!;
            worst = Math.min(worst, d);
            if (d < -TOLERANCE_DB) fail(`${c.name} ${v.name}: screen ${i + 1} PSNR ${p.toFixed(2)} dB, baseline ${bv.psnr[i]!.toFixed(2)} dB`);
          });
          const bd = r.bgPsnr - bv.bgPsnr;
          if (bd < -TOLERANCE_DB) fail(`${c.name} ${v.name}: background PSNR ${r.bgPsnr.toFixed(2)} dB, baseline ${bv.bgPsnr.toFixed(2)} dB`);
          notes.push(`${c.name} ${v.name}: worst screen ${worst >= 0 ? '+' : ''}${worst.toFixed(2)} dB, background ${bd >= 0 ? '+' : ''}${bd.toFixed(2)} dB`);
        }
        if (capture) baseline[c.name] = { bytes, data: plain, frames, views, inputs: inputsOf(c, dir, frames) };
        else if (base) notes.push(`${c.name}: ${base.bytes} → ${bytes} B (${(base.bytes / bytes).toFixed(2)}x)`);
      } finally {
        if (tmp) rmSync(tmp, { recursive: true, force: true });
      }
    }
  } finally {
    await browser.close();
  }
  if (capture) {
    writeFileSync(BASELINE, JSON.stringify(baseline, null, 1) + '\n');
    console.log(`captured ${rel(BASELINE)}: ${Object.entries(sizes).map(([k, v]) => `${k}=${v}`).join(' ')}`);
    if (failures.length) {
      console.error(failures.join('\n'));
      process.exit(1);
    }
    return;
  }
  for (const n of notes) console.error(`  ${n}`);
  for (const f of failures) console.error(`FAIL ${f}`);
  const ratio = (k: string) => (baseline[k]!.bytes / sizes[k]!).toFixed(2);
  const held = CASES.filter((c) => c.heldout).map((c) => `${c.name}=${sizes[c.name]}(${ratio(c.name)}x)`).join(' ');
  console.log(`bytes=${sizes.tasks} ratio=${ratio('tasks')}x plain=${sizes['tasks-plain']}(${ratio('tasks-plain')}x) heldout ${held} equivalence=${failures.length ? 'FAIL' : 'PASS'}`);
  process.exit(failures.length ? 1 : 0);
}

await main();
