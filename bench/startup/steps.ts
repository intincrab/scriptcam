// Renders a recording with this checkout's code, for steps.json. Untimed.
// Usage: node bench/startup/steps.ts <take> <out-dir>
import path from 'node:path';
import { loadTake } from '../../src/record.ts';
import { render } from '../../src/render.ts';

const [script, outDir] = process.argv.slice(2);
if (!script || !outDir) throw new Error('usage: node bench/startup/steps.ts <take> <out-dir>');
const take = await loadTake(path.resolve(script));
const r = await render({ outDir: path.resolve(outDir), look: take.config.look });
if (!r.steps) throw new Error(`render wrote no steps.json in ${outDir}`);
