// One render for the render-speed proof, in its own process. Prints one JSON line.
// Usage: node bench/render-speed/case.ts <demo|short|reel> <dir> <src-root>
// <dir> already holds the recording (see run.ts); <src-root> is the folder whose src/ renders it.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [name, dirArg, srcArg] = process.argv.slice(2);
if (!name || !dirArg || !srcArg) throw new Error('usage: case.ts <demo|short|reel> <dir> <src-root>');
const dir = path.resolve(dirArg);
const src = path.resolve(srcArg, 'src');
const root = path.resolve(import.meta.dirname, '../..');
const demo = path.join(root, 'examples/tasks.take.ts');
const short = path.join(root, 'bench/takes/short.take.ts');

// Loaded before the clock starts, as bench/scenario.ts does.
const { loadTake } = (await import(pathToFileURL(path.join(src, 'record.ts')).href)) as typeof import('../../src/record.ts');
const { render } = (await import(pathToFileURL(path.join(src, 'render.ts')).href)) as typeof import('../../src/render.ts');
const { recordReel } = (await import(pathToFileURL(path.join(src, 'reel.ts')).href)) as typeof import('../../src/reel.ts');

const started = performance.now();
let frames = 0;
if (name === 'demo' || name === 'short') {
  const look = (await loadTake(name === 'demo' ? demo : short)).config.look;
  const r = await render({ outDir: path.join(dir, 'take'), ...(look ? { look } : {}) });
  frames = r.frames;
} else if (name === 'reel') {
  const reel = path.join(dir, 'bench.reel.ts');
  const d = JSON.stringify(demo);
  await writeFile(
    reel,
    `export default { reel: { fade: 400, clips: [
      { title: 'Held-out reel', sub: 'title, fades, trims, side by side', ms: 2000 },
      { take: ${d}, to: 14000 },
      { side: [{ take: ${d}, label: 'Left' }, { take: ${d}, from: 6000, label: 'Right' }] },
      { take: ${d}, from: 14000 },
    ] } };
`,
  );
  const r = await recordReel({ script: reel, outDir: dir, reuse: true });
  if (r.recorded.length) throw new Error('the reel filmed a take instead of reusing the copied one');
  frames = r.frames;
} else throw new Error(`unknown case ${name}`);
const wallS = (performance.now() - started) / 1000;
console.log(JSON.stringify({ name, wallS: +wallS.toFixed(3), frames, rssMb: Math.round(process.resourceUsage().maxRSS / 1024) }));
