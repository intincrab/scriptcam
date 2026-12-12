#!/usr/bin/env node
import path from 'node:path';
import { parseArgs } from 'node:util';
import { record, TakeError } from './record.ts';
import { VERSION } from './version.ts';

const HELP = `scriptcam ${VERSION} — film a Playwright script as a product video

Usage:
  scriptcam record <script.take.ts> [options]

Options:
  -o, --out <dir>   Output folder (default: out/<script name>)
      --fps <n>     Frame rate of the MP4 (default: 60)
      --headed      Show the browser while recording
      --no-video    Write frames and track.json only
      --json        Print one JSON object instead of text
  -h, --help        Show this help
  -v, --version     Print the version

Writes <out>/raw.mp4, <out>/track.json (every click, keystroke, scroll and
navigation with the element's box) and <out>/frames/.`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      fps: { type: 'string' },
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
  const [command, script] = positionals;
  if (values.help || !command) {
    console.log(HELP);
    return values.help ? 0 : 1;
  }
  if (command !== 'record' || !script) {
    console.error(`Unknown command: ${positionals.join(' ')}\n\n${HELP}`);
    return 1;
  }

  const fps = values.fps ? Number(values.fps) : 60;
  if (!Number.isFinite(fps) || fps <= 0 || fps > 240) {
    console.error(`--fps must be a number between 1 and 240, got ${values.fps}`);
    return 1;
  }
  const name = path.basename(script).replace(/(\.take)?\.[cm]?[jt]s$/, '');
  const outDir = values.out ?? path.join('out', name);

  try {
    const result = await record({
      script,
      outDir,
      fps,
      headed: values.headed ?? false,
      noVideo: values['no-video'] ?? false,
    });
    if (values.json) {
      console.log(JSON.stringify({ ok: true, ...result }));
    } else {
      const rel = (p: string) => path.relative(process.cwd(), p) || '.';
      console.log(
        `Recorded ${(result.durationMs / 1000).toFixed(1)} s: ${result.frames} frames, ${result.events} events`,
      );
      if (result.video) console.log(`  video  ${rel(result.video)}`);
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
      console.error(`Recording failed: ${message}`);
      if (screenshot) console.error(`  screenshot of the failing step: ${path.relative(process.cwd(), screenshot)}`);
    }
    return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
