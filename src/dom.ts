import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

/** The page reports its DOM changes through this binding while filming with `dom`. */
export const DOM_BINDING = '__scriptcam_dom';

/** One rrweb event: a full snapshot of the page, a change to it, a scroll, an input… */
export interface DomEvent {
  type: number;
  /** The page's clock, epoch ms (the virtual clock's own time on the virtual clock). */
  timestamp: number;
  data: object;
}

/** dom.json: the page as rrweb recorded it, to film again with changes (`recapture`). */
export interface DomCapture {
  version: 1;
  /** The track's time 0 on the page's clock, epoch ms: frame `t` is `t0 + t`. */
  t0: number;
  events: DomEvent[];
}

const require = createRequire(import.meta.url);
let recordLib: Promise<string> | undefined;
let replayLib: Promise<{ js: string; css: string }> | undefined;

/**
 * The library code wrapped so it neither sees nor sets the page's `define`, `module`
 * or `exports` (an app using RequireJS would otherwise capture it), and returns it.
 */
function wrapUmd(code: string): string {
  return `(function () { var module = { exports: {} }; var exports = module.exports; var define; ${code}\n; return module.exports; })()`;
}

/**
 * An init script that records the top frame's DOM with rrweb and sends each event to
 * the DOM binding. Elements matching `block` (the take's redacted ones) are left out
 * of the recording entirely, and password fields are masked.
 */
export async function domRecorder(block: string[]): Promise<string> {
  recordLib ??= readFile(require.resolve('@rrweb/record').replace(/record\.cjs$/, 'record.umd.min.cjs'), 'utf8');
  const lib = await recordLib;
  const options = {
    blockSelector: block.length ? block.join(',') : undefined,
    maskInputOptions: { password: true },
    inlineStylesheet: true,
    inlineImages: true,
    collectFonts: true,
    // The cursor comes from the track; only the page's own changes matter here.
    sampling: { mousemove: false, mouseInteraction: false, scroll: 16 },
  };
  return `(() => {
  if (window !== window.top) return;
  const send = window[${JSON.stringify(DOM_BINDING)}];
  if (typeof send !== 'function') return;
  const lib = ${wrapUmd(lib)};
  const options = ${JSON.stringify(options)};
  lib.record({ ...options, emit: (event) => { try { send(event); } catch {} } });
})();`;
}

/** rrweb's player, wrapped like the recorder, and its stylesheet. */
export async function domReplayer(): Promise<{ js: string; css: string }> {
  replayLib ??= (async () => {
    const dist = require.resolve('@rrweb/replay').replace(/replay\.cjs$/, '');
    const [code, css] = await Promise.all([readFile(`${dist}replay.umd.min.cjs`, 'utf8'), readFile(`${dist}style.min.css`, 'utf8')]);
    return { js: `window.__scriptcamReplay = ${wrapUmd(code)};`, css };
  })();
  return replayLib;
}
