#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadTake, record, TakeError } from './record.ts';
import { render } from './render.ts';
import type { Track } from './types.ts';
import { VERSION } from './version.ts';

const HELP = `scriptcam ${VERSION}: film a Playwright script as a product video

Usage:
  scriptcam record <script.take.ts> [options]   film the script, then render it
  scriptcam render <out-dir> [options]          render an earlier recording again

Options:
  -o, --out <dir>   Output folder for record (default: out/<script name>)
      --fps <n>     Frame rate of the video (default: 60)
      --gif         Also write a GIF
      --raw         Also write the unedited screen as raw.mp4 (record)
      --headed      Show the browser while recording (record)
      --no-video    Write frames and track.json only (record)
      --json        Print one JSON object instead of text
  -h, --help        Show this help
  -v, --version     Print the version

record writes <out>/video.mp4 (zoomed, framed, with cursor), <out>/track.json
(every click, keystroke, scroll and navigation with the element's box) and
<out>/frames/.`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      fps: { type: 'string' },
      gif: { type: 'boolean' },
      raw: { type: 'boolean' },
      headed: { type: 'boolean' },
      'no-video': { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });

  if (values.version) {
    console.log(VERSION);
    return 0;
  }
  const [command, target] = positionals;
  if (values.help || !command) {
    console.log(HELP);
    return values.help ? 0 : 1;
  }
  if ((command !== 'record' && command !== 'render') || !target) {
    console.error(`Unknown command: ${positionals.join(' ')}\n\n${HELP}`);
    return 1;
  }
  const fps = values.fps ? Number(values.fps) : 60;
  if (!Number.isFinite(fps) || fps <= 0 || fps > 240) {
    console.error(`--fps must be a number between 1 and 240, got ${values.fps}`);
    return 1;
  }
  const rel = (p: string) => path.relative(process.cwd(), p) || '.';

  try {
    if (command === 'render') {
      const outDir = path.resolve(target);
      const track = JSON.parse(await readFile(path.join(outDir, 'track.json'), 'utf8')) as Track;
      // Use the take's look, if the script is still where it was.
      const look = await loadTake(path.resolve(outDir, track.script))
        .then((t) => t.config.look)
        .catch(() => undefined);
      const result = await render({ outDir, look, fps, gif: values.gif ?? false });
      if (values.json) console.log(JSON.stringify({ ok: true, ...result }));
      else {
        console.log(`Rendered ${(result.durationMs / 1000).toFixed(1)} s, ${result.frames} frames`);
        console.log(`  video  ${rel(result.video)}`);
        if (result.gif) console.log(`  gif    ${rel(result.gif)}`);
      }
      return 0;
    }

    const name = path.basename(target).replace(/(\.take)?\.[cm]?[jt]s$/, '');
    const result = await record({
      script: target,
      outDir: values.out ?? path.join('out', name),
      fps,
      headed: values.headed ?? false,
      noVideo: values['no-video'] ?? false,
      raw: values.raw ?? false,
      gif: values.gif ?? false,
    });
    if (values.json) {
      console.log(JSON.stringify({ ok: true, ...result }));
    } else {
      const len = result.videoDurationMs
        ? ` → ${(result.videoDurationMs / 1000).toFixed(1)} s video`
        : '';
      console.log(
        `Recorded ${(result.durationMs / 1000).toFixed(1)} s${len}: ${result.frames} frames, ${result.events} events`,
      );
      if (result.video) console.log(`  video  ${rel(result.video)}`);
      if (result.gif) console.log(`  gif    ${rel(result.gif)}`);
      if (result.raw) console.log(`  raw    ${rel(result.raw)}`);
      console.log(`  track  ${rel(result.track)}`);
      if (result.warning) console.warn(`  note   ${result.warning}`);
    }
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const screenshot = err instanceof TakeError ? err.screenshot : undefined;
    if (values.json) {
      console.log(JSON.stringify({ ok: false, error: message, ...(screenshot ? { screenshot } : {}) }));
    } else {
      console.error(`${command === 'render' ? 'Rendering' : 'Recording'} failed: ${message}`);
      if (screenshot) console.error(`  screenshot of the failing step: ${rel(screenshot)}`);
    }
    return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
