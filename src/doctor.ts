import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { findConfig, loadConfig } from './config.ts';
import { FFMPEG_HINT, findFfmpeg } from './proc.ts';

export interface Check {
  name: string;
  ok: boolean;
  /** What was found, such as a version or a path. */
  detail: string;
  /** How to fix it, when it isn't ok. */
  fix?: string;
  /** Only some commands need it: a failure is a warning, not an error. */
  optional?: boolean;
}

export interface DoctorResult {
  ok: boolean;
  checks: Check[];
}

const MIN_NODE = [22, 18] as const;

/** Checks what scriptcam needs: Node, Chromium, FFmpeg with x264, and the optional pieces. */
export async function doctor(opts: { cwd?: string } = {}): Promise<DoctorResult> {
  const cwd = path.resolve(opts.cwd ?? process.cwd());
  const checks: Check[] = [];

  const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
  const nodeOk = major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
  checks.push({
    name: 'Node.js',
    ok: nodeOk,
    detail: process.versions.node,
    ...(nodeOk ? {} : { fix: `scriptcam needs Node ${MIN_NODE.join('.')} or later, to run .take.ts files directly` }),
  });

  let chromePath: string | undefined;
  try {
    const { chromium } = await import('playwright');
    chromePath = chromium.executablePath();
  } catch {
    chromePath = undefined;
  }
  const chromeOk = Boolean(chromePath && existsSync(chromePath));
  checks.push({
    name: 'Chromium',
    ok: chromeOk,
    detail: chromeOk ? chromePath! : 'not installed',
    ...(chromeOk ? {} : { fix: 'npx playwright install chromium (add --with-deps on Linux)' }),
  });

  const ffmpeg = await findFfmpeg();
  if (!ffmpeg) {
    checks.push({ name: 'FFmpeg', ok: false, detail: 'not found', fix: FFMPEG_HINT });
  } else {
    const from = { env: '$SCRIPTCAM_FFMPEG', path: 'PATH', 'ffmpeg-static': 'the ffmpeg-static package' }[ffmpeg.from];
    const version = /ffmpeg version (\S+)/.exec(await output(ffmpeg.bin, ['-hide_banner', '-version']))?.[1] ?? 'unknown version';
    checks.push({ name: 'FFmpeg', ok: true, detail: `${version}, from ${from} (${ffmpeg.bin})` });
    const x264 = /\blibx264\b/.test(await output(ffmpeg.bin, ['-hide_banner', '-encoders']));
    checks.push({
      name: 'H.264 encoder',
      ok: x264,
      detail: x264 ? 'libx264' : 'missing from this FFmpeg',
      ...(x264 ? {} : { fix: 'use an FFmpeg built with libx264, such as the one from Homebrew, apt or ffmpeg-static' }),
    });
  }

  const sdk = await import('@anthropic-ai/sdk').then(
    () => true,
    () => false,
  );
  checks.push({
    name: 'Claude SDK',
    ok: sdk,
    optional: true,
    detail: sdk ? 'installed, for scriptcam direct with an API key' : 'not installed; scriptcam direct needs it with an API key, not with Claude Code',
    ...(sdk ? {} : { fix: 'npm install --save-dev @anthropic-ai/sdk' }),
  });

  const configFile = findConfig(cwd);
  if (configFile) {
    const rel = path.relative(cwd, configFile) || path.basename(configFile);
    try {
      await loadConfig(configFile);
      checks.push({ name: 'Config', ok: true, detail: rel });
    } catch (err) {
      checks.push({ name: 'Config', ok: false, detail: rel, fix: err instanceof Error ? err.message : String(err) });
    }
  } else {
    checks.push({ name: 'Config', ok: true, optional: true, detail: 'no scriptcam.config.ts; each take sets its own' });
  }

  return { ok: checks.every((c) => c.ok || c.optional), checks };
}

/** A check as one line, with the fix under it. */
export function formatCheck(c: Check): string {
  const mark = c.ok ? '✓' : c.optional ? '–' : '✗';
  return `  ${mark} ${c.name.padEnd(14)} ${c.detail}${c.fix && !c.ok ? `\n    ${' '.repeat(14)} fix: ${c.fix}` : ''}`;
}

/** stdout and stderr of a command; empty when it can't run. */
function output(bin: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    child.stdout.on('data', (d: Buffer) => (text += d.toString()));
    child.stderr.on('data', (d: Buffer) => (text += d.toString()));
    child.on('error', () => resolve(''));
    child.on('close', () => resolve(text));
  });
}
