# scriptcam

**VHS for web apps.** Write a Playwright script; get a polished video of your real app, with zooms, a smooth cursor and a framed window, plus a log of every click, keystroke, scroll and page change with the exact on-screen box of each element it touched. Join several scripts into one edited video with title cards, cuts and crossfades.

> Status: pre-release. Recording (tabs, iframes, several signed-in users, a virtual clock), the action log, the finished video, reels, step checks, the GitHub Action and the Remotion, HyperFrames and fframes adapters work.

```bash
node src/cli.ts record examples/tasks.take.ts --gif   # → out/tasks/video.mp4, video.gif, track.json, frames/
node src/cli.ts render out/tasks                      # re-render the same recording with a different look
node src/cli.ts reel launch.reel.ts                   # several takes → one video with title cards and fades
node src/cli.ts ci examples/*.take.ts --baseline out  # film every take, say what changed since the last run
node src/cli.ts login https://app.example.com --save auth.json   # sign in once, by hand, for takes behind a login
```

## What the finished video does

- **Zooms where the action is.** The camera knows the exact box of every element the script touched, so it frames the control instead of guessing from mouse movement. Actions close together share one shot, the camera pans between nearby shots and pulls back for scrolling and page changes, and every move eases on a critically damped spring, so nothing overshoots. Zooms too short to read are skipped.
- **Moves the cursor like a person.** Playwright teleports the pointer; scriptcam glides it along an eased, slightly curved path that arrives exactly when the click happens, with a press and a ripple.
- **Shows shortcuts.** Enter, ⌘K and similar keys appear as chips at the bottom.
- **Speeds up the waiting.** The middle of long pauses plays 6× faster; the moments before and after each action keep normal speed.
- **Frames it.** 1920×1080, a soft gradient or a picture, a rounded window with a shadow. Change any of it with `look`.
- **Cuts between tabs and windows.** A new tab or a second user's window comes on camera when the script acts in it, with a label pill saying whose window it is.
- **Joins takes into one video.** A reel puts takes, title cards and side-by-side clips in order, with cuts or crossfades, and can trim each take to its marks.
- **Renders fast.** Frames are drawn and encoded in parallel across your cores: a 28 s video takes about 4 s on a 10-core Mac.

## Check every step at a glance

Every take also writes `steps/`: for each step, the finished frame that shows its result and a full-resolution close-up of the element it touched, plus `sheet.jpg`, one image of every step with its number and a plain label (`Type 21 characters into "Add a task"`, `Choose "Dark" in "Theme"`, `Check "Email me a weekly digest"`). An AI agent that wrote the take can look at one picture instead of watching a video; so can a reviewer.

`steps.json` lists the steps and any **issues**:

- **App errors:** uncaught exceptions, `console.error`, failed requests and 4xx/5xx responses, each pinned to the step that was running (`During step 7 (Open /next.html): Uncaught error chart data was undefined`). Query strings are dropped, since they can hold tokens.
- **Blank pages** after a step.
- **Actions outside the window**, on elements cut off by its edge, or on elements with no size.

The CLI prints issues after each take; `--strict` makes them fail the run (exit code 2).

## In CI

`scriptcam ci` films several takes and compares each step with a baseline from an earlier run, matched by label so an added step doesn't shift the rest. A step counts as changed when its page clearly looks different: a 128×80 greyscale print of every step is kept in `steps.json`, and rendering is deterministic, so a rerun of the same code reads exactly 0. It writes `out/summary.md` and `out/ci.json` (`changed`, `failed`), and inside GitHub Actions adds the summary to the run page. Takes record side by side, `--jobs` at a time, each in its own browser. The default comes from cores and free memory, 3 on a 10-core Mac. Renders run one at a time, each on every core, so a take renders while the next ones are still recording. Six short takes run in 7.2 s instead of 17.9 s.

```bash
node src/cli.ts ci scriptcam/*.take.ts --out out --baseline last-run --strict
```

The GitHub Action wraps that; [`examples/github-workflow.yml`](examples/github-workflow.yml) is a complete workflow that comments on pull requests with what looks different from main, keeps main's steps as the baseline in the Actions cache, and uploads the videos only when the UI changed or something broke:

```yaml
- id: film
  uses: intincrab/scriptcam@main
  with:
    takes: scriptcam/*.take.ts   # globs, space-separated
    baseline: scriptcam-baseline # an earlier out folder; only steps.json is read
    strict: true
# outputs: changed, failed, out, summary
```

Takes in your repo `import { defineTake } from 'scriptcam'`; the Action makes that resolve. It installs Chromium and, if missing, FFmpeg.

## A take

```ts
import { defineTake } from 'scriptcam';

export default defineTake({ serve: './demo-app', url: '/' }, async ({ page, mark, pause }) => {
  mark('Add a task');
  await page.getByPlaceholder('Add a task').pressSequentially('Film the launch video', { delay: 90 });
  await page.getByRole('button', { name: 'Add' }).click();
  await pause(1000);
});
```

The steps are ordinary Playwright code. The recorder doesn't wrap Playwright's API. A script injected into the page watches for real input events, so any Playwright code is logged: `click`, `fill`, `check`, `selectOption`, keyboard and mouse calls, and code from an existing test.

Besides `page`, a script gets `mark(label)` to name a moment, `pause(ms)` to hold the camera still, and `scroll(dy, { at, duration, dx })` to scroll like a trackpad. Use `scroll` rather than a loop of `page.mouse.wheel`: `slowMo` delays every wheel call, so the loop shows on video as a jump every few hundred milliseconds. `scroll` eases over half a second or more and gets a frame every 16–33 ms.

For an app behind a sign-in, run `scriptcam login https://app.example.com --save auth.json`. Sign in by hand in the window it opens, then close it. Set `storageState: './auth.json'` in the take and it starts signed in. The file holds live session tokens, so keep it out of git.

The video films one tab at a time. A tab the take opens (a `target="_blank"` link, `window.open`, `context.newPage()`) comes on camera at once; a click, key or typing in another tab brings that tab back; closing the filmed tab returns to the one before it. `scroll` always scrolls the tab on camera, and the steps read "Open /help in a new tab" and "Go back to the tab with /tasks".

To show two people using the app, open another window with `window()`. Each window is a separate browser session with its own cookies and storage, so each can sign in as a different user (`storageState`). The video cuts to whichever window the take acts in, and a label pill above the window says whose it is. Name the first window with the take's `label`:

```ts
export default defineTake({ url: '/orders', label: 'Admin', storageState: './admin.json' }, async ({ page, window }) => {
  const customer = await window({ label: 'Customer', storageState: './customer.json', url: '/orders' });
  await customer.getByRole('button', { name: 'Place order' }).click(); // the video cuts to the customer
  await page.getByRole('button', { name: 'Approve' }).click(); // and back to the admin
});
```

The steps read "Open /orders in the Customer window" and "Switch to the Admin window". `window()` needs the real clock. `look.labels: false` hides the pills.

| Option | Default | |
|---|---|---|
| `viewport` | 1280×800 | CSS pixels |
| `deviceScaleFactor` | 2 | Frames are captured at this scale (2560×1600 by default) |
| `serve` | — | Serve a static folder (relative to the script) and use it as the base URL |
| `baseURL` | — | Base URL for a running app, when `serve` isn't used |
| `url` | — | Opened before the clock starts, so the video begins on a loaded page |
| `storageState` | — | A saved session to start signed in, such as `scriptcam login` writes (relative to the script) |
| `label` | "Window 1" | Name of the first window, shown when the take opens others with `window()` |
| `clock` | `'real'` | `'virtual'` steps the page's clock a frame at a time, so a busy machine can't drop frames |
| `slowMo` | 300 | Delay before every Playwright action, ms |
| `tail` | 1000 | Keep filming after the last step, ms |
| `quality` | 92 | JPEG quality of captured frames |
| `look` | — | The finished video: `size`, `background` (two colours, or an image file relative to the script), `padding`, `radius`, `shadow`, `camera` (or `false`), `speedUpIdle` (or `false`), `cursor`, `keys`, `labels` |

```ts
defineTake({ url: '/', look: { camera: { maxZoom: 1.5 }, background: ['#0f172a', '#334155'] } }, async ({ page }) => { /* … */ });
defineTake({ url: '/', look: { background: './backgrounds/varanasi-ghats.jpg' } }, async ({ page }) => { /* … */ });
```

CLI flags: `--out <dir>`, `--fps <n>` (default 60), `--gif`, `--raw` (also write the unedited screen), `--headed`, `--no-video`, `--strict` (issues fail the run), `--baseline <dir>` (ci), `--jobs <n>` (ci, reel), `--reuse` (reel), `--clock real|virtual`, `--json` (one JSON object for agents, with the steps and issues; a failed step also returns a screenshot path).

## Reels: several takes in one video

A reel joins takes into one edited video, with cuts, crossfades, title cards and takes side by side. Keep each take short and about one thing; the reel puts them in order:

```ts
// launch.reel.ts
import { defineReel } from 'scriptcam';

export default defineReel({
  look: { background: './halftone.jpg' }, // every clip and title card; a take's own look fills in the rest
  clips: [
    { title: 'Grouping, in 20 seconds', sub: 'Bug tracker', ms: 1800 },
    { fade: 400 },                                        // a crossfade into the next clip; without one, a cut
    { take: './group.take.ts', from: 'Group by', to: 'Done' }, // trim to two mark()s, or to ms of the take's video
    './collapse.take.ts',
    { fade: 300 },
    { side: [{ take: './admin.take.ts', label: 'Admin' }, { take: './customer.take.ts', label: 'Customer' }] },
  ],
});
```

```bash
node src/cli.ts reel launch.reel.ts             # films the takes side by side, then joins them
node src/cli.ts reel launch.reel.ts --reuse     # edit the reel, join again without filming (about a second)
```

To show one flow in parts, film it once with a `mark()` before each part and list the same take several times, each trimmed between two marks, with a title card between. It is filmed once, which also keeps state that lives only in the browser session (a filter, a grouping) from one part to the next:

```ts
const take = './grouping.take.ts'; // calls mark('assignee'), mark('status'), mark('collapse'), mark('end')
export default defineReel({
  fade: 350, // every join crossfades
  clips: [
    { title: 'Grouping in the bug tracker', sub: 'Issues', ms: 1800 },
    { title: '1  Group by Assignee', ms: 1100 },
    { take, from: 'assignee', to: 'status' },
    { title: '2  Status inside each person', ms: 1300 },
    { take, from: 'status', to: 'collapse' },
    { title: '3  Collapse to see the counts', ms: 1100 },
    { take, from: 'collapse', to: 'end' },
  ],
});
```

Title cards use the reel's background; a picture is darkened behind the text so it reads. A clip's `label` puts a pill above its window.

It writes `out/launch/video.mp4`, and `reel.json` with each clip's start and end and every step on the reel's clock. `sheet.jpg` shows every step of every take. Each take keeps its own folder with frames, `track.json`, `scene.json` and steps. A side-by-side clip plays its takes at once, each from its own start, and lasts as long as the longest; a take that ends first holds its last frame. They were filmed apart, so for two people acting on each other's work use `window()` in one take instead. `fade` on the reel crossfades every join, and a fade never takes more than half of either clip.

## `track.json`

This is the raw record of the take; renderers read `scene.json` (below), which is planned from it. All times are milliseconds from the first frame, and all boxes are CSS pixels relative to the viewport.

```jsonc
{
  "version": 1,
  "viewport": { "width": 1280, "height": 800 },
  "deviceScaleFactor": 2,
  "frameSize": { "width": 2560, "height": 1600 },
  "durationMs": 36464,
  "frames": [{ "file": "frames/000000.jpg", "t": 0 }],          // only when the page repainted
  "events": [
    { "kind": "click", "t": 1076, "x": 512, "y": 205, "button": 0,
      "target": { "tag": "input", "label": "Add a task", "selector": "#new-task",
                  "box": { "x": 305, "y": 186, "width": 603, "height": 39 } } },
    { "kind": "type", "t": 1494, "end": 3341, "chars": 21, "target": { /* … */ } },
    { "kind": "key", "t": 7625, "key": "Enter" },
    { "kind": "change", "t": 9559, "state": "checked", "target": { /* … */ } },
    { "kind": "scroll", "t": 14780, "end": 16112, "from": { "x": 0, "y": 0 }, "to": { "x": 0, "y": 324 } },
    { "kind": "navigate", "t": 27590, "url": "http://127.0.0.1:52950/settings.html" },
    { "kind": "mark", "t": 27563, "label": "Change a setting" }
  ],
  "cursor": [{ "t": 1076, "x": 512, "y": 205 }],
  "problems": [{ "t": 3180, "kind": "http", "message": "404 Not Found", "url": "/missing.json", "status": 404 }],
  "render": {                                                    // written by render
    "file": "video.mp4", "size": { "width": 1920, "height": 1080 }, "fps": 60, "durationMs": 32150,
    "window": { "x": 218, "y": 76, "width": 1485, "height": 928 },
    "camera": [{ "t": 398, "x": 640, "y": 297, "zoom": 1.35, "reason": "focus" }],   // recording time
    "timeline": [{ "src0": 17173, "src1": 19886, "out0": 17173, "out1": 17625 }]     // recording → video time
  }
}
```

Typed text is never recorded, only how many characters were typed. A select's chosen option text is recorded, since it is part of the app. A click on an icon inside a button is reported as the button. `problems` lists the app's errors while filming (`exception`, `console`, `network`, `http`), with URLs cut to their path.

## `scene.json`: the video, frame by frame

`render` also writes `scene.json`, everything needed to draw the finished video with no camera, timing or cursor code of your own. It is what the Remotion, HyperFrames and fframes integrations read, and what any other renderer can use. One row per output frame:

```jsonc
{
  "fps": 60, "frames": 1928, "durationMs": 32133,
  "viewport": { "width": 1280, "height": 800 }, "deviceScaleFactor": 2,
  "window": { "x": 218, "y": 76, "width": 1485, "height": 928 },   // where the built-in look puts the page
  "sources": ["frames/000000.jpg", "…"],
  "rows": [
    [0, 0, 0, 1280, 800, 793.6, 576, 1],        // [source, cropX, cropY, cropW, cropH, cursorX, cursorY, press]
    [41, 247.3, 117.1, 785.2, 490.8, 640, 297, 0.82]
  ],
  "ripples": [{ "t": 4120, "end": 4620, "x": 1062, "y": 166 }],
  "chips": [{ "t": 7651, "end": 8751, "text": "↵ Enter" }],
  "steps": [{ "n": 1, "label": "Type 21 characters into \"Add a task\"", "t": 1350, "outT": 3700 }],
  "labels": [{ "t": 0, "end": 4200, "text": "Admin" }],          // which window is on camera; only with window()
  "cursorPath": "M0 0L0 17L4.2 13.2…", "cursorScale": { "base": 1.25, "max": 1.5 }
}
```

Crops and cursor are page CSS px; draw `sources[source]` cropped to the crop rectangle (times `deviceScaleFactor` in image pixels) into wherever the page goes. `sceneFrame(scene, k)` from `scriptcam/scene`, a module with no Node dependencies, resolves frame k with its ripples and chip:

```ts
import { sceneFrame } from 'scriptcam/scene';
const { source, crop, cursor, ripples, chip } = sceneFrame(scene, k);
```

## Gallery

[`examples/gallery`](examples/gallery) films four public open-source apps (Excalidraw, Squoosh, Hoppscotch and Plausible's live demo) with scripts of under 45 lines each.

## Remotion, HyperFrames, fframes

scriptcam's own video is one way to finish a take. The adapters put the same footage, with the same camera, cursor and ripples, inside a video framework, so you can add titles, captions and transitions around real product footage:

- **Remotion:** [`@scriptcam/remotion`](adapters/remotion) has `<ScriptcamClip scene={scene} />`, and `useScriptcamStep` for captions. Example: [`examples/remotion`](examples/remotion).
- **HyperFrames:** `scriptcam hyperframes out/tasks my-video/` writes the take into a HyperFrames project as a scene (`compositions/tasks.html`, a paused GSAP timeline) and its video (`assets/tasks.mp4`), and prints the host element to place. Example: [`examples/hyperframes`](examples/hyperframes).
- **fframes:** [`examples/fframes`](examples/fframes) reads `scene.json` and the take's frames in Rust and draws each frame as SVG. No adapter needed: the scene reader is about 130 lines.

## How it works

- **Frames:** Chrome's screencast sends a frame only when the page repaints, stamped with the time it was drawn. `--force-device-scale-factor` makes headless Chrome send them at full device resolution; without it they arrive at 1×.
- **Virtual clock:** with `clock: 'virtual'` in the take (or `--clock virtual` for `record` and `ci`), the context runs on Playwright's fake clock: `Date`, `performance.now`, timers and `requestAnimationFrame` stand still except when a step runs them on by one frame (33 ms). Each step then seeks the page's CSS animations, transitions and Web Animations by the same amount, waits for Chrome to paint, and takes a screenshot. So every frame is drawn for its own moment and frames are always 33 ms apart, however slow the machine. On a CPU-throttled test page, the real clock left gaps of up to 50 ms; the virtual clock had none. `pause`, the tail and `scroll` count video time. Steps never run ahead of the wall clock: a machine that can't keep up makes the page's clock fall behind instead, so waits Node itself makes (slowMo, real timeouts) pass faster on video. The demo took 24.0 s of video instead of 28.6 s. A JavaScript animation moves with the fake clock's 16 ms `requestAnimationFrame`, so now and then it moves one extra 60 Hz frame in a 30 fps frame. Cross-origin iframes keep their own animation clock.
- **Actions:** an init script listens in the capture phase for `pointerdown`, `pointermove`, `input`, `keydown`, `change` and `scroll`. It reports the actionable element's box through a Playwright binding, using the page's high-resolution clock, which agrees with Chrome's frame clock to within ~10 ms. It runs in iframes too, nested or not: Node moves what they report onto the page by the iframe's position, border and padding, and a scroll of a framed document shows as that iframe scrolling.
- **Video:** the camera, timing and cursor are planned into `scene.json` first, then each output frame is drawn from its row with Skia (`@napi-rs/canvas`): background and shadow once, then the camera's crop of the latest captured frame, the cursor and overlays, piped as raw pixels to FFmpeg (x264 `veryfast`). The video is cut into parts, each drawn and encoded by its own worker thread, then joined without re-encoding. The default is about one worker per 2.5 cores, and no more than free memory allows at about 250 MB each. On a 10-core M-series Mac, the 28-second demo renders in about 4 seconds, 2.3× faster than one thread. GIFs use a two-pass palette.

Requires Node ≥ 22.18 (scripts are TypeScript, run without a build step) and `ffmpeg` on PATH for video.

## Recent changes

- **Reels** (`scriptcam reel`): takes, title cards and side-by-side clips in one video, with cuts or crossfades and trims to marks. `--reuse` joins again from earlier recordings in about a second.
- **Several users in one take** with `window()`: separate sign-ins, cuts between windows, label pills, steps that name each window.
- **2.3× faster rendering:** parallel parts across worker threads and x264 `veryfast`. A per-frame memory leak (8 MB a frame) is fixed.
- **`ci` records takes side by side** (`--jobs`): six short takes in 7.2 s instead of 17.9 s.
- **`npm run bench`**, a benchmark of rendering, reels, startup and `ci` load against a saved baseline.
- **`scriptcam login`** and the `storageState` option, for apps behind a sign-in.
- **Tabs, iframes and a virtual clock**, from the earlier "Not yet" list.
- Text drawn on the video (key chips, labels, title cards, sheets) now uses Helvetica Neue or Arial instead of an arbitrary fallback font.

## Not yet

- Running an existing `*.spec.ts` directly.
- `window()` on the virtual clock.
- Transitions other than a crossfade, and sound.
- Filming two windows live side by side: a side-by-side clip plays takes that were filmed apart.

## Development

```bash
npm install && npx playwright install chromium
npm test            # unit tests for the camera, cursor, timing, steps and comparison, plus recordings of real pages: boxes, timing,
                    # app errors, tabs, iframes, windows, the virtual clock, parallel render and reels
npm run typecheck
```

## Benchmark

`npm run bench` times five scenarios, each in its own process: rendering the 28 s demo take at 1080p60 (`render`), a 3-minute take (`render-long`), joining the demo into a 56 s reel with a title card, fades, trims and a side-by-side clip (`reel`), a 3 s take recorded end to end to measure startup (`startup`), and `ci` with six short takes (`ci-load`). It prints time and peak memory, and how each compares with `bench/results/baseline.json`. `--save-baseline` keeps a run as that baseline, `--runs 3` takes the fastest of three, and `--only render,startup` picks scenarios. The demo take is recorded once into `bench/.cache` (`--fresh` records it again). Peak memory covers scriptcam's own process, not Chrome or ffmpeg.
