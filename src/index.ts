import type { Take, TakeConfig, TakeFn } from './types.ts';

export type * from './types.ts';
export { record } from './record.ts';
export { render } from './render.ts';
export type { RenderOptions, RenderResult } from './render.ts';
export type { LookOptions } from './look.ts';
export type { CameraOptions } from './camera.ts';
export type { IdleOptions } from './timeline.ts';
export type { RecordOptions, RecordResult } from './record.ts';

/** Declares a take: the page setup plus the Playwright steps to film. */
export function defineTake(config: TakeConfig, run: TakeFn): Take;
export function defineTake(run: TakeFn): Take;
export function defineTake(a: TakeConfig | TakeFn, b?: TakeFn): Take {
  if (typeof a === 'function') return { config: {}, run: a };
  if (!b) throw new TypeError('defineTake(config, run): run is missing');
  return { config: a, run: b };
}
