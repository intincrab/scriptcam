import type { Take, TakeConfig, TakeFn } from './types.ts';

export type * from './types.ts';
export { record } from './record.ts';
export { defineConfig } from './config.ts';
export type { ScriptcamConfig } from './config.ts';
export { render } from './render.ts';
export type { RenderOptions, RenderResult } from './render.ts';
export { buildScene } from './scene.ts';
export { sceneFrame } from './scene-frame.ts';
export type { Scene, SceneFrame, SceneRow } from './scene-frame.ts';
export type { LookOptions } from './look.ts';
export type { VoiceOptions } from './narration.ts';
export type { DragOptions, DragTo } from './drag.ts';
export type { ScrollOptions } from './scroll.ts';
export type { SettleOptions } from './settle.ts';
export type { CameraOptions } from './camera.ts';
export type { IdleOptions } from './timeline.ts';
export type { RecordOptions, RecordResult } from './record.ts';
export { ci, compareSteps } from './ci.ts';
export { defineReel, recordReel } from './reel.ts';
export type { Reel, ReelConfig, ReelItem, ReelTake, ReelTitle, ReelSide, ReelFade, ReelOptions, ReelResult } from './reel.ts';
export { exportHyperframes } from './hyperframes.ts';
export { writeWalkthrough } from './walkthrough.ts';
export { codegen, takeFromCodegen } from './codegen.ts';
export type { CodegenOptions, CodegenResult } from './codegen.ts';
export { direct } from './direct.ts';
export type { DirectOptions, DirectResult, DirectUsage, DirectorClient, Effort } from './direct.ts';
export type { Target, FilmStep } from './direct-take.ts';
export { recapture } from './recapture.ts';
export type { RecaptureOptions, RecaptureResult } from './recapture.ts';
export type { DomCapture, DomEvent } from './dom.ts';
export { startEditor } from './editor.ts';
export type { Editor, EditorOptions } from './editor.ts';
export { applyEdits } from './edits.ts';
export type { Edits, LookEdits } from './edits.ts';
export type { WalkthroughOptions, WalkthroughResult } from './walkthrough.ts';
export type { HyperframesOptions, HyperframesResult } from './hyperframes.ts';
export type { CiOptions, CiResult, CiTake, Comparison, StepChange } from './ci.ts';
export type { Issue, Step, StepRecord, StepsReport } from './steps.ts';

/** Declares a take: the page setup plus the Playwright steps to film. */
export function defineTake(config: TakeConfig, run: TakeFn): Take;
export function defineTake(run: TakeFn): Take;
export function defineTake(a: TakeConfig | TakeFn, b?: TakeFn): Take {
  if (typeof a === 'function') return { config: {}, run: a };
  if (!b) throw new TypeError('defineTake(config, run): run is missing');
  return { config: a, run: b };
}
