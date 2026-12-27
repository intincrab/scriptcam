import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { installSpecHooks } from './spec.ts';
import type { TakeConfig } from './types.ts';

/**
 * Settings shared by every take in a project, from `scriptcam.config.ts`: the look,
 * viewport, sign-in, redactions and so on. A take's own settings win; `redact` lists
 * are joined, and `look` and `voice` are merged key by key.
 */
export type ScriptcamConfig = Omit<TakeConfig, 'url' | 'label'>;

/** Declares the shared settings in `scriptcam.config.ts`. */
export function defineConfig(config: ScriptcamConfig): ScriptcamConfig {
  return config;
}

export const CONFIG_NAMES = ['scriptcam.config.ts', 'scriptcam.config.mts', 'scriptcam.config.js', 'scriptcam.config.mjs'];

/**
 * The nearest config file at or above `dir`. The search stops at the project's root,
 * the first folder holding a package.json or .git, so one in a parent project or the
 * home folder is never picked up by accident.
 */
export function findConfig(dir: string): string | undefined {
  let at = path.resolve(dir);
  for (;;) {
    for (const name of CONFIG_NAMES) {
      const file = path.join(at, name);
      if (existsSync(file)) return file;
    }
    if (existsSync(path.join(at, 'package.json')) || existsSync(path.join(at, '.git'))) return undefined;
    const up = path.dirname(at);
    if (up === at) return undefined;
    at = up;
  }
}

let generation = 0;

/** Makes the next imports of takes and configs read their files again, for `record --watch`. */
export function reloadModules(): void {
  generation++;
}

/** An import URL for a take or config file: a fresh one after `reloadModules`. */
export function moduleUrl(file: string): string {
  const url = pathToFileURL(path.resolve(file));
  if (generation) url.search = `?v=${generation}`;
  return url.href;
}

/** Loads a config file. Paths in it (storageState, serve, an image background) are made absolute from its folder. */
export async function loadConfig(file: string): Promise<ScriptcamConfig> {
  installSpecHooks();
  const mod: { default?: unknown } = await import(moduleUrl(file));
  const cfg = mod.default;
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
    throw new Error(`${file} must \`export default defineConfig({ ... })\``);
  }
  const c = { ...(cfg as ScriptcamConfig) };
  for (const key of ['url', 'label'] as const) {
    if (key in c) throw new Error(`${path.basename(file)}: ${key} belongs in each take, not the shared config`);
  }
  if (c.fps !== undefined && !(typeof c.fps === 'number' && c.fps > 0 && c.fps <= 240)) {
    throw new Error(`${path.basename(file)}: fps must be a number between 1 and 240, got ${String(c.fps)}`);
  }
  const dir = path.dirname(file);
  if (typeof c.storageState === 'string') c.storageState = path.resolve(dir, c.storageState);
  if (typeof c.serve === 'string') c.serve = path.resolve(dir, c.serve);
  if (c.look && typeof c.look.background === 'string') c.look = { ...c.look, background: path.resolve(dir, c.look.background) };
  return c;
}

/** The take's settings over the shared ones. */
export function mergeConfig(shared: ScriptcamConfig, take: TakeConfig): TakeConfig {
  const merged: TakeConfig = { ...shared, ...take };
  if (shared.look || take.look) merged.look = { ...shared.look, ...take.look };
  if (shared.voice || take.voice) merged.voice = { ...shared.voice, ...take.voice };
  if (shared.redact || take.redact) merged.redact = [...new Set([...(shared.redact ?? []), ...(take.redact ?? [])])];
  // A take that sets a base URL of its own isn't served the shared folder.
  if (take.baseURL && !take.serve) delete merged.serve;
  return merged;
}
