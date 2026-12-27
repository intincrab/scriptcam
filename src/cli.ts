#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { watch, type FSWatcher } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ci } from './ci.ts';
import { codegen } from './codegen.ts';
import { findConfig, reloadModules } from './config.ts';
import { doctor, formatCheck } from './doctor.ts';
import { startEditor } from './editor.ts';
import { formatInit, init } from './init.ts';
import { exportHyperframes } from './hyperframes.ts';
import { login } from './login.ts';
import { loadTake, record, TakeError } from './record.ts';
import { recapture } from './recapture.ts';
import { recordReel } from './reel.ts';
import { render } from './render.ts';
import { loadReel } from './reel.ts';
import { writeWalkthrough } from './walkthrough.ts';
import type { StepsReport } from './steps.ts';
import type { Track } from './types.ts';
import { VERSION } from './version.ts';

const HELP = `scriptcam ${VERSION}: film a Playwright script as a product video

Usage:
  scriptcam init [url]                          write scriptcam.config.ts and a first take,
                                                takes/hello.take.ts, to film url
  scriptcam record <script.take.ts> [options]   film the script, then render it
  scriptcam record <file.spec.ts> [-g <title>]  film a test from a Playwright spec as it is
  scriptcam render <out-dir> [options]          render an earlier recording again
  scriptcam ci <script.take.ts>... [options]    film several takes, compare each with a
                                                baseline, write out/summary.md and ci.json
  scriptcam reel <film.reel.ts> [options]       film the takes a reel names and join them into
                                                one video: cuts, crossfades, title cards and
                                                side-by-side clips
  scriptcam hyperframes <out-dir> <project-dir>  write a take into a HyperFrames project as a
                                                scene (compositions/) and its video (assets/)
  scriptcam walkthrough <out-dir>               write walkthrough.html from an earlier take or
                                                reel: every step to click through, one file
  scriptcam login <url> --save <file>           open a window to sign in by hand; the session
                                                is saved for a take's storageState
  scriptcam codegen <url> [-o file.take.ts]     click through your app in a browser; the steps
                                                are written as a take (default: recorded.take.ts)
  scriptcam direct "<goal>" --url <url>         Claude explores your app, writes the take,
                                                films it, checks the result and films again
                                                until it's right (needs Claude API access)
  scriptcam recapture <out-dir> [changes]       film a take recorded with --dom again from its
                                                DOM: other text, CSS or redactions, no app
                                                needed; then render it
  scriptcam edit <out-dir>                      open an editor for a filmed take: trim, zooms,
                                                chapters, callout and caption text, the look.
                                                Saved to edits.json; no filming again
  scriptcam doctor                              check Node, Chromium, FFmpeg and the config,
                                                and say how to fix what's missing

Options:
  -o, --out <dir>   Output folder for record (default: out/<script name>);
                    for ci, the folder that holds one folder per take (default: out)
      --baseline <dir>  ci: an out folder from an earlier run to compare with
      --storage <file>  codegen, direct: start signed in, from a file scriptcam login saved
      --viewport <WxH>  codegen, direct: the browser's size in CSS px (default: 1280x800,
                        direct 1152x720)
      --url <url>   direct: the page to start on
      --take <file> direct: the take to write (default: <out>/direct.take.ts)
      --model <id>  direct: the Claude model (default: claude-opus-5-6)
      --effort <e>  direct: low, medium, high, xhigh or max (default: medium)
      --engine <e>  direct: api (the Claude API) or claude-code (your Claude Code sign-in)
      --max-rounds <n>  direct: times it may film the take (default: 3)
      --max-steps <n>   direct: steps it may try before filming (default: 80)
      --max-cost <usd>  direct: stop at about this cost (default: 5)
      --reset-data <how>  direct: puts the app's data back before each try and film: a URL
                        to POST to, or a shell command
      --narrate     direct: let the take speak, in the computer's voice
      --allow-origin <url>  direct: another site it may visit, such as a sign-in
                    page (repeatable)
  -g, --grep <text> record: the test of a spec to film, by its title (a regex)
      --dom         record: also save the page's DOM (dom.json) for recapture
      --replace <a=b>   recapture: show b wherever the page said a (repeatable)
      --css <file>  recapture: add this stylesheet to every page
      --redact <sel>    recapture: hide more elements, by CSS selector (repeatable)
      --redact-style <s>  recapture: blur (default) or block
      --reset       recapture: put back the frames as filmed
      --port <n>    edit: the port on 127.0.0.1 (default: a free one)
      --no-open     edit: print the address instead of opening a browser
      --name <id>   hyperframes: the scene's id and file name (default: the out folder's name)
      --width <px>  hyperframes: the scene's width; height follows the page (default: 1440)
      --fps <n>     Frame rate of the video (default: 60)
      --gif         Also write a GIF
      --walkthrough Also write walkthrough.html (record, render, reel)
      --jobs <n>    ci, reel: takes recorded at once (default: from cores and memory);
                    renders still run one at a time
      --reuse       reel: keep a take's earlier recording in the out folder instead
                    of filming it again, to re-edit in seconds
      --clock <c>   real or virtual: virtual steps the page's clock a frame at a
                    time, so a busy machine can't drop frames (record, ci)
      --raw         Also write the unedited screen as raw.mp4 (record)
      --headed      Show the browser while recording (record)
      --watch       record: film again whenever the take or scriptcam.config.ts
                    changes; add --no-video for the fastest tries
      --no-video    Write frames and track.json only (record)
      --strict      Exit with code 2 when the take has issues (app errors,
                    blank pages, actions outside the window)
      --json        Print one JSON object instead of text
  -h, --help        Show this help
  -v, --version     Print the version

record writes <out>/video.mp4 (zoomed, framed, with cursor), <out>/track.json
(every click, keystroke, scroll and navigation with the element's box) and
<out>/frames/, and <out>/steps/: a still and a close-up per step, plus sheet.jpg,
one image of every step to check at a glance. steps.json lists them with any
issues found.`;

let strict = false;

function exitFor(steps: StepsReport | undefined): number {
  return strict && steps && steps.issues.length > 0 ? 2 : 0;
}

function printSteps(steps: StepsReport | undefined, video: string | undefined): void {
  if (!steps || !video) return;
  const dir = path.dirname(video);
  console.log(`  steps  ${path.relative(process.cwd(), path.join(dir, steps.sheet))} (${steps.steps.length} steps)`);
  for (const issue of steps.issues) console.warn(`  issue  ${issue.message}`);
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      fps: { type: 'string' },
      clock: { type: 'string' },
      jobs: { type: 'string' },
      reuse: { type: 'boolean' },
      gif: { type: 'boolean' },
      walkthrough: { type: 'boolean' },
      raw: { type: 'boolean' },
      headed: { type: 'boolean' },
      'no-video': { type: 'boolean' },
      json: { type: 'boolean' },
      strict: { type: 'boolean' },
      baseline: { type: 'string' },
      name: { type: 'string' },
      width: { type: 'string' },
      save: { type: 'string' },
      storage: { type: 'string' },
      viewport: { type: 'string' },
      url: { type: 'string' },
      take: { type: 'string' },
      model: { type: 'string' },
      effort: { type: 'string' },
      engine: { type: 'string' },
      'max-rounds': { type: 'string' },
      'max-steps': { type: 'string' },
      'max-cost': { type: 'string' },
      'reset-data': { type: 'string' },
      narrate: { type: 'boolean' },
      'allow-origin': { type: 'string', multiple: true },
      dom: { type: 'boolean' },
      replace: { type: 'string', multiple: true },
      css: { type: 'string' },
      redact: { type: 'string', multiple: true },
      'redact-style': { type: 'string' },
      reset: { type: 'boolean' },
      port: { type: 'string' },
      'no-open': { type: 'boolean' },
      watch: { type: 'boolean' },
      grep: { type: 'string', short: 'g' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });

  strict = values.strict ?? false;
  if (values.version) {
    console.log(VERSION);
    return 0;
  }
  const [command, target] = positionals;
  if (values.help || !command) {
    console.log(HELP);
    return values.help ? 0 : 1;
  }
  if (command === 'doctor') {
    const result = await doctor();
    if (values.json) console.log(JSON.stringify(result));
    else {
      console.log(`scriptcam ${VERSION}`);
      for (const c of result.checks) console.log(formatCheck(c));
      console.log(result.ok ? '\nReady to film.' : '\nFix the items marked ✗, then run scriptcam doctor again.');
    }
    return result.ok ? 0 : 1;
  }
  if (command === 'init') {
    try {
      const result = await init({ dir: process.cwd(), ...(target ? { url: target } : {}) });
      if (values.json) console.log(JSON.stringify({ ok: true, ...result }));
      else console.log(formatInit(result));
      return 0;
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      return 1;
    }
  }
  if (command === 'record' && values.watch && target) {
    return watchTake(target, argv.filter((a) => a !== '--watch'), values.json ?? false);
  }
  if (command === 'login') {
    if (!target || !values.save) {
      console.error('Usage: scriptcam login <url> --save <file>');
      return 1;
    }
    console.log('Sign in in the window that opened, then close it.');
    const result = await login(target, values.save);
    console.log(`Saved ${result.cookies} cookies to ${path.relative(process.cwd(), result.file)}. It holds live session tokens: keep it out of git.`);
    return 0;
  }
  if (command === 'codegen') {
    if (!target) {
      console.error('Usage: scriptcam codegen <url> [-o file.take.ts]');
      return 1;
    }
    const size = values.viewport ? /^(\d+)x(\d+)$/.exec(values.viewport) : undefined;
    if (values.viewport && !size) {
      console.error(`--viewport must look like 1280x800, got ${values.viewport}`);
      return 1;
    }
    const out = values.out ?? 'recorded.take.ts';
    console.log('Click through your app in the window that opens, then close it.');
    try {
      const result = await codegen({
        url: target,
        out,
        ...(values.storage ? { storageState: values.storage } : {}),
        ...(size ? { viewport: { width: Number(size[1]), height: Number(size[2]) } } : {}),
      });
      console.log(`Wrote ${result.actions} actions to ${path.relative(process.cwd(), result.file)}`);
      if (result.passwords) console.log('  note   password fields read TAKE_PASSWORD from the environment; it is not saved in the take');
      console.log(`Film it: npx scriptcam record ${path.relative(process.cwd(), result.file)}`);
      return 0;
    } catch (err) {
      console.error(`Recording failed: ${err instanceof Error ? err.message : String(err)}`);
      return 1;
    }
  }
  if (command === 'direct') {
    if (!target || !values.url) {
      console.error('Usage: scriptcam direct "<goal>" --url <url> [-o out/direct]');
      return 1;
    }
    const size = values.viewport ? /^(\d+)x(\d+)$/.exec(values.viewport) : undefined;
    if (values.viewport && !size) {
      console.error(`--viewport must look like 1280x800, got ${values.viewport}`);
      return 1;
    }
    const efforts = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
    const effort = efforts.find((e) => e === values.effort);
    if (values.effort && !effort) {
      console.error(`--effort must be one of ${efforts.join(', ')}, got ${values.effort}`);
      return 1;
    }
    const count = (flag: 'max-rounds' | 'max-steps'): number | undefined | null => {
      const v = values[flag];
      if (v === undefined) return undefined;
      const n = Number(v);
      return Number.isInteger(n) && n >= 1 ? n : null;
    };
    const maxRounds = count('max-rounds');
    const maxSteps = count('max-steps');
    if (maxRounds === null || maxSteps === null) {
      console.error('--max-rounds and --max-steps must be whole numbers from 1');
      return 1;
    }
    const maxCost = values['max-cost'] === undefined ? undefined : Number(values['max-cost']);
    if (maxCost !== undefined && !(maxCost > 0)) {
      console.error(`--max-cost must be a number of dollars, got ${values['max-cost']}`);
      return 1;
    }
    const { direct, loadClaudeSdk, pickEngine } = await import('./direct.ts');
    const engine = values.engine ?? pickEngine();
    if (engine !== 'api' && engine !== 'claude-code') {
      console.error(`--engine must be api or claude-code, got ${engine}`);
      return 1;
    }
    try {
      if (engine === 'api') await loadClaudeSdk();
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      return 1;
    }
    try {
      const result = await direct({
        goal: target,
        url: values.url,
        engine,
        outDir: values.out ?? 'out/direct',
        ...(values.take ? { takeFile: values.take } : {}),
        ...(values.storage ? { storageState: values.storage } : {}),
        ...(size ? { viewport: { width: Number(size[1]), height: Number(size[2]) } } : {}),
        ...(values.model ? { model: values.model } : {}),
        ...(effort ? { effort } : {}),
        ...(maxRounds ? { maxRounds } : {}),
        ...(maxSteps ? { maxSteps } : {}),
        ...(maxCost ? { maxCostUsd: maxCost } : {}),
        ...(values['reset-data'] ? { reset: values['reset-data'] } : {}),
        narrate: values.narrate ?? false,
        allowOrigins: values['allow-origin'] ?? [],
        headed: values.headed ?? false,
        log: (line) => console.log(line),
      });
      const rel = (p: string) => path.relative(process.cwd(), p);
      if (values.json) {
        console.log(JSON.stringify(result));
      } else {
        console.log(result.approved ? `Done: ${result.summary ?? 'the take is filmed'}` : `Stopped early: ${result.stopped}.`);
        console.log(`  take   ${rel(result.take)}`);
        if (result.video) console.log(`  video  ${rel(result.video)}`);
        console.log(`  trace  ${rel(result.trace)}`);
        const u = result.usage;
        console.log(
          `  usage  ${u.requests} requests, ${u.inputTokens + u.cacheWriteTokens + u.cacheReadTokens} tokens in (${u.cacheReadTokens} from cache), ${u.outputTokens} out${u.costUsd !== undefined ? `, about $${u.costUsd.toFixed(2)}` : ''}`,
        );
      }
      return result.video ? 0 : 1;
    } catch (err) {
      console.error(`Directing failed: ${err instanceof Error ? err.message : String(err)}`);
      const sdk = await loadClaudeSdk().catch(() => undefined);
      const Anthropic = sdk?.default;
      if (Anthropic && (err instanceof Anthropic.AuthenticationError || (err instanceof Anthropic.AnthropicError && !(err instanceof Anthropic.APIError)))) {
        console.error('  Sign in to the Claude API with `ant auth login`, or set ANTHROPIC_API_KEY.');
      }
      return 1;
    }
  }
  if (command === 'edit') {
    if (!target) {
      console.error('Usage: scriptcam edit <out-dir>');
      return 1;
    }
    const port = values.port === undefined ? undefined : Number(values.port);
    if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536)) {
      console.error(`--port must be a port number, got ${values.port}`);
      return 1;
    }
    try {
      const editor = await startEditor({ outDir: target, ...(port ? { port } : {}) });
      console.log(`Editing ${path.relative(process.cwd(), path.resolve(target)) || '.'} at\n  ${editor.url}\nPress Ctrl+C to stop.`);
      if (!values['no-open']) openBrowser(editor.url);
      await new Promise<void>((resolve) => process.once('SIGINT', resolve));
      await editor.close();
      return 0;
    } catch (err) {
      console.error(`The editor failed: ${err instanceof Error ? err.message : String(err)}`);
      return 1;
    }
  }
  if (!['record', 'render', 'recapture', 'ci', 'reel', 'hyperframes', 'walkthrough'].includes(command) || !target || (command === 'hyperframes' && !positionals[2])) {
    console.error(`Unknown command: ${positionals.join(' ')}\n\n${HELP}`);
    return 1;
  }
  const clock = values.clock;
  if (clock !== undefined && clock !== 'real' && clock !== 'virtual') {
    console.error(`--clock must be real or virtual, got ${clock}`);
    return 1;
  }
  // Unset, each take's own fps (or its scriptcam.config.ts) decides, then 60.
  const fps = values.fps ? Number(values.fps) : undefined;
  if (fps !== undefined && (!Number.isFinite(fps) || fps <= 0 || fps > 240)) {
    console.error(`--fps must be a number between 1 and 240, got ${values.fps}`);
    return 1;
  }
  const rel = (p: string) => path.relative(process.cwd(), p) || '.';

  try {
    if (command === 'hyperframes') {
      const width = values.width ? Number(values.width) : undefined;
      if (width !== undefined && !(width >= 100 && width <= 7680)) {
        console.error(`--width must be between 100 and 7680, got ${values.width}`);
        return 1;
      }
      const result = await exportHyperframes({
        takeDir: target,
        projectDir: positionals[2]!,
        ...(values.name ? { name: values.name } : {}),
        ...(width ? { width } : {}),
      });
      if (values.json) console.log(JSON.stringify({ ok: true, ...result }));
      else {
        console.log(`Wrote a ${result.durationS.toFixed(1)} s HyperFrames scene`);
        console.log(`  scene  ${rel(result.composition)}`);
        console.log(`  video  ${rel(result.video)}`);
        console.log(`Place it in index.html (and raise the root's data-duration to fit):\n\n  ${result.snippet}\n`);
      }
      return 0;
    }
    if ((command === 'ci' || command === 'reel') && values.jobs !== undefined && !(Number(values.jobs) >= 1 && Number.isInteger(Number(values.jobs)))) {
      console.error(`--jobs must be a whole number of 1 or more, got ${values.jobs}`);
      return 1;
    }
    if (command === 'ci') {
      const result = await ci({
        scripts: positionals.slice(1),
        outDir: values.out ?? 'out',
        ...(values.baseline ? { baseline: values.baseline } : {}),
        ...(fps ? { fps } : {}),
        ...(clock ? { clock } : {}),
        ...(values.jobs ? { jobs: Number(values.jobs) } : {}),
        gif: values.gif ?? false,
        strict: values.strict ?? false,
      });
      if (values.json) console.log(JSON.stringify({ ok: !result.failed, ...result, summary: undefined }));
      else console.log(result.summary);
      return result.failed ? 1 : 0;
    }
    if (command === 'reel') {
      const name = path.basename(target).replace(/(\.reel)?\.[cm]?[jt]s$/, '');
      const result = await recordReel({
        script: target,
        outDir: values.out ?? path.join('out', name),
        ...(fps ? { fps } : {}),
        gif: values.gif ?? false,
        headed: values.headed ?? false,
        reuse: values.reuse ?? false,
        walkthrough: values.walkthrough ?? false,
        ...(values.jobs ? { jobs: Number(values.jobs) } : {}),
      });
      if (values.json) console.log(JSON.stringify({ ok: true, ...result }));
      else {
        const parts = [`${result.clips.length} clips`, `${result.steps.length} steps`];
        if (result.reused.length) parts.push(`reused ${result.reused.join(', ')}`);
        console.log(`Joined ${(result.durationMs / 1000).toFixed(1)} s: ${parts.join(', ')}`);
        console.log(`  video  ${rel(result.video)}`);
        if (result.gif) console.log(`  gif    ${rel(result.gif)}`);
        if (result.captions) console.log(`  srt    ${rel(result.captions)}`);
        if (result.chapters) console.log(`  chaps  ${rel(result.chapters)}`);
        if (result.walkthrough) console.log(`  walk   ${rel(result.walkthrough)}`);
        console.log(`  steps  ${rel(result.sheet)}`);
        for (const issue of result.issues) console.warn(`  issue  ${issue.take}: ${issue.message}`);
      }
      return strict && result.issues.length > 0 ? 2 : 0;
    }
    if (command === 'walkthrough') {
      const outDir = path.resolve(target);
      // The take's or reel's look, for the accent colour and background, if the script is still there.
      const reelJson = await readFile(path.join(outDir, 'reel.json'), 'utf8').catch(() => undefined);
      const filmed = reelJson
        ? (JSON.parse(reelJson) as { script: string; test?: undefined })
        : (JSON.parse(await readFile(path.join(outDir, 'track.json'), 'utf8')) as Track);
      const script = path.resolve(outDir, filmed.script);
      const look = await (reelJson ? loadReel(script).then((r) => r.look) : loadTake(script, filmed.test ? { test: filmed.test } : {}).then((t) => t.config.look)).catch(() => undefined);
      const result = await writeWalkthrough({ outDir, ...(look ? { look } : {}) });
      if (values.json) console.log(JSON.stringify({ ok: true, ...result }));
      else console.log(`Wrote a walkthrough of ${result.screens} screens (${(result.bytes / 1024 / 1024).toFixed(1)} MB)\n  page   ${rel(result.file)}`);
      return 0;
    }
    if (command === 'recapture') {
      const replace: [string, string][] = [];
      for (const r of values.replace ?? []) {
        const i = r.indexOf('=');
        if (i <= 0) {
          console.error(`--replace must look like "old text=new text", got ${r}`);
          return 1;
        }
        replace.push([r.slice(0, i), r.slice(i + 1)]);
      }
      const style = values['redact-style'];
      if (style !== undefined && style !== 'blur' && style !== 'block') {
        console.error(`--redact-style must be blur or block, got ${style}`);
        return 1;
      }
      const result = await recapture({
        outDir: target,
        ...(replace.length ? { replace } : {}),
        ...(values.css ? { css: await readFile(values.css, 'utf8') } : {}),
        ...(values.redact?.length ? { redact: values.redact } : {}),
        ...(style ? { redactStyle: style } : {}),
        reset: values.reset ?? false,
      });
      if (!values.json) {
        console.log(
          values.reset
            ? 'Put back the frames as filmed'
            : `Filmed ${result.frames} frames again from the DOM (${result.shots} page states${result.patched ? `, ${result.patched} with canvases or videos kept from the filming` : ''}${result.kept ? `, ${result.kept} kept as filmed while a new page loaded` : ''})`,
        );
      }
    }
    if (command === 'render' || command === 'recapture') {
      const outDir = path.resolve(target);
      const track = JSON.parse(await readFile(path.join(outDir, 'track.json'), 'utf8')) as Track;
      // Use the take's look and frame rate, if the script is still where it was.
      const cfg = await loadTake(path.resolve(outDir, track.script), track.test ? { test: track.test } : {})
        .then((t) => t.config)
        .catch(() => undefined);
      const look = cfg?.look;
      const result = await render({ outDir, look, fps: fps ?? cfg?.fps ?? 60, gif: values.gif ?? false, walkthrough: values.walkthrough ?? false });
      if (values.json) console.log(JSON.stringify({ ok: true, ...result }));
      else {
        console.log(`Rendered ${(result.durationMs / 1000).toFixed(1)} s, ${result.frames} frames`);
        console.log(`  video  ${rel(result.video)}`);
        if (result.gif) console.log(`  gif    ${rel(result.gif)}`);
        if (result.captions) console.log(`  srt    ${rel(result.captions)}`);
        if (result.chapters) console.log(`  chaps  ${rel(result.chapters)}`);
        if (result.walkthrough) console.log(`  walk   ${rel(result.walkthrough)}`);
        printSteps(result.steps, result.video);
      }
      return exitFor(result.steps);
    }

    const base = path.basename(target).replace(/(\.take|\.spec|\.test)?\.[cm]?[jt]sx?$/, '');
    // Each test of a spec films into a folder of its own.
    const slug = values.grep?.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const name = slug ? `${base}-${slug}` : base;
    const result = await record({
      script: target,
      outDir: values.out ?? path.join('out', name),
      ...(fps ? { fps } : {}),
      ...(clock ? { clock } : {}),
      ...(values.grep !== undefined ? { test: values.grep } : {}),
      headed: values.headed ?? false,
      noVideo: values['no-video'] ?? false,
      raw: values.raw ?? false,
      dom: values.dom ?? false,
      gif: values.gif ?? false,
      walkthrough: values.walkthrough ?? false,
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
      if (result.captions) console.log(`  srt    ${rel(result.captions)}`);
      if (result.chapters) console.log(`  chaps  ${rel(result.chapters)}`);
      if (result.walkthrough) console.log(`  walk   ${rel(result.walkthrough)}`);
      console.log(`  track  ${rel(result.track)}`);
      printSteps(result.steps, result.video);
      if (result.warning) console.warn(`  note   ${result.warning}`);
    }
    return exitFor(result.steps);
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

/**
 * `record --watch`: films the take, then again each time it or the project's
 * scriptcam.config.ts changes. Changes during a take film once more after it.
 * Only those two files are watched: Node keeps modules a take imports, so a
 * helper changed beside it would still run as it was.
 */
async function watchTake(target: string, args: string[], json: boolean): Promise<number> {
  const script = path.resolve(target);
  const config = findConfig(path.dirname(script));
  // Folders are watched rather than files, so an editor that saves by replacing the file is still seen.
  const files = new Map<string, Set<string>>();
  for (const file of [script, config]) {
    if (!file) continue;
    const names = files.get(path.dirname(file)) ?? new Set<string>();
    names.add(path.basename(file));
    files.set(path.dirname(file), names);
  }
  const say = (line: string) => (json ? undefined : console.log(line));

  let running = false;
  let again = false;
  let timer: NodeJS.Timeout | undefined;
  const film = async (): Promise<void> => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    do {
      again = false;
      reloadModules();
      // A broken take is reported and watched on, so saving a fix films it.
      await main(args).catch((err: unknown) => console.error(err instanceof Error ? err.message : String(err)));
      say(`\nWatching ${path.relative(process.cwd(), script)}${config ? ` and ${path.relative(process.cwd(), config)}` : ''}. Press Ctrl+C to stop.`);
    } while (again);
    running = false;
  };
  const watchers: FSWatcher[] = [...files].map(([dir, names]) =>
    watch(dir, (_event, name) => {
      if (!name || !names.has(name)) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        say(`\n${name} changed: filming again`);
        void film();
      }, 300);
    }),
  );
  await film();
  await new Promise<void>((resolve) => process.once('SIGINT', resolve));
  clearTimeout(timer);
  for (const w of watchers) w.close();
  return 0;
}

/** Opens the system's browser, if there is one; the address is printed either way. */
function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {});
  child.unref();
}

process.exitCode = await main(process.argv.slice(2));
