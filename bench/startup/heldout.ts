// Records any take the way the startup scenario records its own, and prints the same JSON line.
// Usage: node bench/startup/heldout.ts <take> <out-dir>
import path from 'node:path';
import { record } from '../../src/record.ts';

const [script, outDir] = process.argv.slice(2);
if (!script || !outDir) throw new Error('usage: node bench/startup/heldout.ts <take> <out-dir>');
const started = performance.now();
const r = await record({ script: path.resolve(script), outDir: path.resolve(outDir), noVideo: true });
const wallS = (performance.now() - started) / 1000;
console.log(
  JSON.stringify({ name: 'heldout', wallS: +wallS.toFixed(2), takeS: +(r.durationMs / 1000).toFixed(2), overheadS: +(wallS - r.durationMs / 1000).toFixed(2) }),
);
