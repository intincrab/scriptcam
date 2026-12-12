// One benchmark scenario, run in its own process so its peak memory is its own.
// Prints one JSON line. Usage: node bench/scenario.ts <name> <cache-dir>
import { cpus } from 'node:os';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ci } from '../src/ci.ts';
import { loadTake, record } from '../src/record.ts';
import { recordReel } from '../src/reel.ts';
import { render } from '../src/render.ts';
import type { Track, TrackEvent } from '../src/types.ts';

const [name, cacheArg] = process.argv.slice(2);
const cache = path.resolve(cacheArg ?? 'bench/.cache');
const root = path.resolve(import.meta.dirname, '..');
const demo = path.join(root, 'examples/tasks.take.ts');
const short = path.join(root, 'bench/takes/short.take.ts');
const LONG_MS = 180_000;
const LOAD_TAKES = 6;

const look = async () => (await loadTake(demo)).config.look;

/** A long take made by looping the cached demo: same frames on disk, times and events shifted. */
async function longTrack(dir: string): Promise<void> {
  const base = JSON.parse(await readFile(path.join(cache, 'tasks/track.json'), 'utf8')) as Track;
  const loops = Math.ceil(LONG_MS / base.durationMs);
  const shift = <T extends { t: number }>(x: T, by: number): T => {
    const out: T = { ...x, t: x.t + by };
    if ('end' in out && typeof out.end === 'number') (out as { end: number }).end += by;
    return out;
  };
  const frames: Track['frames'] = [];
  const events: TrackEvent[] = [];
  const cursor: Track['cursor'] = [];
  for (let i = 0; i < loops; i++) {
    const by = i * base.durationMs;
    for (const f of base.frames) frames.push({ file: path.join('..', 'tasks', f.file), t: f.t + by });
    for (const e of base.events) events.push(shift(e, by));
    for (const c of base.cursor) cursor.push(shift(c, by));
  }
  const { render: _r, video: _v, ...rest } = base;
  const track: Track = { ...rest, script: path.relative(dir, demo), durationMs: loops * base.durationMs, frames, events, cursor, problems: [] };
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'track.json'), JSON.stringify(track));
}

const started = performance.now();
let result: Record<string, number | string> = {};
switch (name) {
  case 'render': {
    const r = await render({ outDir: path.join(cache, 'tasks'), look: await look() });
    result = { frames: r.frames, videoS: +(r.durationMs / 1000).toFixed(1) };
    break;
  }
  case 'render-long': {
    const dir = path.join(cache, 'long');
    await longTrack(dir);
    const r = await render({ outDir: dir, look: await look() });
    result = { frames: r.frames, videoS: +(r.durationMs / 1000).toFixed(1) };
    break;
  }
  case 'reel': {
    // The cached demo take, reused as a recording: this times the edit, not the filming.
    const dir = path.join(cache, 'reel');
    await rm(dir, { recursive: true, force: true });
    await mkdir(path.join(dir, 'tasks'), { recursive: true });
    const base = JSON.parse(await readFile(path.join(cache, 'tasks/track.json'), 'utf8')) as Track;
    const { render: _r, video: _v, ...rest } = base;
    const track: Track = { ...rest, script: path.relative(path.join(dir, 'tasks'), demo), frames: base.frames.map((f) => ({ ...f, file: path.join('..', '..', 'tasks', f.file) })) };
    await writeFile(path.join(dir, 'tasks/track.json'), JSON.stringify(track));
    const reel = path.join(dir, 'bench.reel.ts');
    const demoFile = JSON.stringify(demo);
    await writeFile(
      reel,
      `export default { reel: { fade: 400, clips: [
        { title: 'Benchmark reel', sub: 'title, fades, trims, side by side', ms: 2000 },
        { take: ${demoFile}, to: 14000 },
        { side: [{ take: ${demoFile}, label: 'Left' }, { take: ${demoFile}, from: 6000, label: 'Right' }] },
        { take: ${demoFile}, from: 14000 },
      ] } };
`,
    );
    const r = await recordReel({ script: reel, outDir: dir, reuse: true });
    if (r.recorded.length) throw new Error('the reel filmed a take instead of reusing the cached one');
    result = { frames: r.frames, videoS: +(r.durationMs / 1000).toFixed(1), clips: r.clips.length };
    break;
  }
  case 'startup': {
    const r = await record({ script: short, outDir: path.join(cache, 'startup'), noVideo: true });
    // Everything that isn't the take itself: launching Chrome, loading the page, writing the track.
    result = { takeS: +(r.durationMs / 1000).toFixed(2), overheadS: +((performance.now() - started - r.durationMs) / 1000).toFixed(2) };
    break;
  }
  case 'ci-load': {
    const dir = path.join(cache, 'load');
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    const scripts: string[] = [];
    for (let i = 1; i <= LOAD_TAKES; i++) {
      const file = path.join(dir, `take-${i}.take.ts`);
      await writeFile(file, `export { default } from ${JSON.stringify(short)};\n`);
      scripts.push(file);
    }
    const r = await ci({ scripts, outDir: path.join(dir, 'out') });
    if (r.takes.some((t) => !t.ok)) throw new Error(r.takes.find((t) => !t.ok)!.error);
    result = { takes: r.takes.length };
    break;
  }
  default:
    throw new Error(`Unknown scenario ${name}`);
}
const wallS = (performance.now() - started) / 1000;
// maxRSS is in kilobytes. ffmpeg and Chrome are separate processes and not counted.
const rssMb = Math.round(process.resourceUsage().maxRSS / 1024);
if (typeof result.frames === 'number') result.fps = Math.round(result.frames / wallS);
console.log(JSON.stringify({ name, wallS: +wallS.toFixed(2), rssMb, cpus: cpus().length, ...result }));
