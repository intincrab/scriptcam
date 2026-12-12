# scriptcam

**VHS for web apps.** Write a Playwright script; get a video of your real app plus a log of every click, keystroke, scroll and page change, with the exact on-screen box of each element it touched.

> Status: week 1 of v0.1. Recording and the action log work. The camera (auto-zoom, smoothed cursor, padding and background) comes next. Today's `raw.mp4` is the unedited screen.

```bash
node src/cli.ts record examples/tasks.take.ts      # → out/tasks/raw.mp4, out/tasks/track.json, out/tasks/frames/
```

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

| Option | Default | |
|---|---|---|
| `viewport` | 1280×800 | CSS pixels |
| `deviceScaleFactor` | 2 | Frames are captured at this scale (2560×1600 by default) |
| `serve` | — | Serve a static folder (relative to the script) and use it as the base URL |
| `baseURL` | — | Base URL for a running app, when `serve` isn't used |
| `url` | — | Opened before the clock starts, so the video begins on a loaded page |
| `slowMo` | 300 | Delay before every Playwright action, ms |
| `tail` | 1000 | Keep filming after the last step, ms |
| `quality` | 92 | JPEG quality of captured frames |

CLI flags: `--out <dir>`, `--fps <n>` (default 60), `--headed`, `--no-video`, `--json` (one JSON object for agents; a failed step also returns a screenshot path).

## `track.json`

This is the contract other renderers (Remotion, HyperFrames, fframes) will read. All times are milliseconds from the first frame, and all boxes are CSS pixels relative to the viewport.

```jsonc
{
  "version": 1,
  "viewport": { "width": 1280, "height": 800 },
  "deviceScaleFactor": 2,
  "frameSize": { "width": 2560, "height": 1600 },
  "durationMs": 36464,
  "frames": [{ "file": "frames/000000.jpg", "t": 0 }],          // only when the page repainted
  "video": { "file": "raw.mp4", "fps": 60 },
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
  "cursor": [{ "t": 1076, "x": 512, "y": 205 }]
}
```

Typed text is never recorded, only how many characters were typed. A click on an icon inside a button is reported as the button.

## How it works

- **Frames:** Chrome's screencast sends a frame only when the page repaints, stamped with the time it was drawn. `--force-device-scale-factor` makes headless Chrome send them at full device resolution; without it they arrive at 1×.
- **Actions:** an init script listens in the capture phase for `pointerdown`, `pointermove`, `input`, `keydown`, `change` and `scroll`. It reports the actionable element's box through a Playwright binding, using the page's high-resolution clock, which agrees with Chrome's frame clock to within ~10 ms.
- **Video:** frames are held until the next one arrived and piped to FFmpeg at a constant frame rate, so the MP4 is as long as the recording to within one frame.

Requires Node ≥ 22.18 (scripts are TypeScript, run without a build step) and `ffmpeg` on PATH for the MP4.

## Not yet

Iframes are skipped (their boxes would be in the wrong coordinates). Only the first tab is recorded. Capture is real-time, not virtual-time, so a busy machine can drop frames. Running an existing `*.spec.ts` directly is planned for week 3.

## Development

```bash
npm install && npx playwright install chromium
npm test            # unit tests + a recording test that checks boxes and timing against Playwright's own measurements
npm run typecheck
```
