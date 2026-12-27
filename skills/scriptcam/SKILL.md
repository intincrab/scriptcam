---
name: scriptcam
description: Make product videos, GIFs and click-through walkthroughs of a web app with scriptcam, from a Playwright script. Use when someone asks to film, record or demo a flow in a web app ("make a video of the signup flow", "record a demo of the new settings page", "a GIF for the README", "a walkthrough for the docs", "a launch video"), to fix or re-cut a scriptcam video, or to add scriptcam to CI.
---

# scriptcam

scriptcam films a Playwright script and renders a finished product video: a camera that zooms to what each step touches, a smooth cursor, faster pauses, captions and chapters. A **take** is a `*.take.ts` file; `scriptcam record` films it and writes `out/<name>/`.

Docs: the package README (`node_modules/scriptcam/README.md`) or https://www.npmjs.com/package/scriptcam.

## Before you start

Check these once, and install what is missing:

```bash
npm install --save-dev scriptcam
npx playwright install chromium
npx scriptcam doctor      # checks Node 22.18+, Chromium and FFmpeg, and prints the fix for each
```

If the project has a `scriptcam.config.ts`, takes inherit its settings (base URL, sign-in, look, redactions); a take only sets what differs. If it has none, `npx scriptcam init <app url>` writes one and a first take.

If the project already has Playwright tests that walk through the flow, film one as it is before writing a take: `npx scriptcam record tests/x.spec.ts --grep "<test title>" --json`. Its `test.step()` titles become chapters. Write a take when the video needs `say()`, callouts or a different pace.

Find out from the person, or the codebase, before writing anything:

- **Where the app runs.** A dev server URL (start it if it isn't running), a deployed URL, or a folder of static files.
- **What the video should show,** in steps a viewer would follow. Keep a take to one flow, 10–40 seconds. Longer stories are several takes joined in a reel.
- **Whether it needs a signed-in user.** See "Signed-in apps" below.

## The loop

1. **Write the take** (or have the person record one by clicking: `npx scriptcam codegen <url> -o name.take.ts`, then tidy it).
2. **Film it with `--json`**: `npx scriptcam record name.take.ts --json`. It prints one JSON object: `ok`, the files written, and `steps` with any `issues`. When a step fails, `ok` is false and `screenshot` shows the page at that moment: read it before changing the script.
3. **Look at `out/<name>/steps/sheet.jpg`**: every step on one image, labelled. Open it as an image. Check each step did what you meant, on the element you meant, and that nothing private shows.
4. **Fix and film again.** Read `issues` too: app errors, blank pages and actions outside the window are real problems in the video.
5. **Polish** with narration, callouts, marks and the look. Small fixes (trim, a zoom, chapter names, caption words, the look) need no new filming: `npx scriptcam edit out/<name>` or `edits.json`, below.
6. **Hand over** `out/<name>/video.mp4`, with `--gif` for a GIF or `--walkthrough` for `walkthrough.html`.

Don't claim the video is good without looking at the step sheet.

`npx scriptcam direct "<goal>" --url <url>` runs this same loop on its own, for a person who wants a video without an agent session, or in a script. It uses the Claude API (`ANTHROPIC_API_KEY`, or `ant auth login` with `--engine api`) or else the person's Claude Code sign-in, and either costs them usage: offer it, don't run it unasked. Give it `--reset-data <POST URL or command>` when the app's data can be put back. Its take lands in `out/direct/direct.take.ts`, and you can tidy it like any other.

## Writing a take

```ts
import { defineTake } from 'scriptcam';

export default defineTake(
  { baseURL: 'http://localhost:3000', url: '/projects', look: { camera: { maxZoom: 1.6 } } },
  async ({ page, mark, pause, say, callout, scroll }) => {
    mark('Create a project');
    await say('Start a project from the dashboard.');
    await page.getByRole('button', { name: 'New project' }).click();
    const name = page.getByLabel('Project name');
    await name.click();
    await name.pressSequentially('Launch site', { delay: 80 });
    await page.getByRole('button', { name: 'Create' }).click();
    await page.getByRole('heading', { name: 'Launch site' }).waitFor();
    await pause(1200);

    mark('Invite the team');
    await callout(page.getByRole('button', { name: 'Invite' }), 'Add teammates here');
    await page.getByRole('button', { name: 'Invite' }).click();
    await pause(1500);
  },
);
```

Rules that make the video read well:

- **Type with `pressSequentially(text, { delay: 60–90 })`,** not `fill()`, which pastes the whole text in one frame.
- **Use role and label locators** (`getByRole`, `getByLabel`, `getByPlaceholder`). They survive restyling, and step labels read better.
- **`pause(ms)` after anything with a result to see** (a saved toast, a new row, a page change): 800–1500 ms. Long pauses are sped up in the video anyway.
- **Wait for results with locators** (`await locator.waitFor()`), never `page.waitForTimeout` for app state.
- **Scroll with `scroll(dy)`,** never a loop of `page.mouse.wheel`, which jumps on video.
- **`mark('Label')` before each part.** Marks become chapters, and reels trim to them.
- **`url` in the config** opens the first page before filming starts, so the video doesn't begin on a blank tab.
- **Viewport.** Default 1280×800, filmed at 2×. Don't go wider than 1440 or text gets small in a 1080p video.

| In the take | |
|---|---|
| `page`, `context` | Playwright's, unchanged: any Playwright code works |
| `mark(label)` | Names a moment: a chapter, and a point reels trim to |
| `pause(ms)` | Holds the camera still |
| `scroll(dy, { at, duration })` | Scrolls like a trackpad |
| `drag(from, to)` | Drags an element onto another, or by `{ dx, dy }`, in one smooth move |
| `settle()` | Waits until nothing is loading and the page has stopped changing; put it before the `pause()` on a result |
| `say(text, { wait })` | Speaks a line, with captions; the take waits until it's said unless `wait: false` |
| `callout(locator, text, { ms, wait })` | Rings an element with a note |
| `spotlight(locator, { text, ms, wait })` | Dims the page around an element |
| `window({ label, storageState, url })` | A second browser window, as another user |

| Config | |
|---|---|
| `url`, `baseURL`, `serve` | The first page; a running app's base URL; or a static folder to serve |
| `storageState` | A saved session, to start signed in |
| `redact`, `redactStyle` | CSS selectors to blur (or `'block'`) while filming |
| `voice` | `say()`'s voice: the computer's by default, `{ provider: 'openai', voice: 'alloy' }`, or `{ tts }` |
| `viewport`, `slowMo` (300), `tail` (1000), `clock` (`'virtual'` for a busy machine) | |
| `look` | `size`, `background` (two colours or an image), `camera` (`{ maxZoom }` or `false`), `speedUpIdle` (or `false`), `cursor`, `keys`, `captions`, `accent`, `padding`, `radius` |

## Signed-in apps

```bash
npx scriptcam login https://app.example.com --save auth.json
```

The person signs in by hand in the window that opens; you never type their password. Then set `storageState: './auth.json'` in the take. That file holds live session tokens: add it to `.gitignore`, never commit, paste or upload it, and suggest deleting it when the video is done. `scriptcam codegen <url> --storage auth.json` records signed in too.

## Private data

Before filming anything with real data, ask what mustn't be seen, and redact it:

```ts
defineTake({ url: '/people', redact: ['.email', '[data-testid=api-key]'], redactStyle: 'block' }, async ({ page }) => { /* … */ });
```

Blur (the default) keeps the look; `'block'` leaves nothing to read back, for keys and passwords. Check the step sheet afterwards. Prefer a seeded demo account with made-up data over real customer data. Typed text is never recorded, but it is on screen: don't type real secrets in a take. Generated takes read password fields from `process.env.TAKE_PASSWORD`.

`record --dom` saves the page itself in `dom.json`, including its text and what was typed (not redacted elements or password fields). Use it only when the text may need changing later, and treat the file like the app's data.

## Fixing a video without filming again

```bash
npx scriptcam edit out/<name>
```

A local page for the person to trim, turn a zoom off, rename chapters, retype callouts and narration, and change the look, rendering again in seconds. To do the same yourself, write `out/<name>/edits.json` and run `npx scriptcam render out/<name>`:

```json
{
  "version": 1,
  "recording": "<startedAt from track.json>",
  "trim": { "start": 1200, "end": 24000 },
  "noZoom": [5],
  "marks": [{ "t": 0, "label": "Create a project" }],
  "callouts": { "12": { "text": "New note" } },
  "say": { "3": { "text": "New words for the caption" } },
  "look": { "camera": { "maxZoom": 1.4 }, "speedUpIdle": false }
}
```

Times are milliseconds of the recording; numbers are indexes into `track.json`'s `events` (use `track.original.json` once it exists: that's the recording as filmed). A `say` edit made this way changes the captions only; the editor also speaks the new line. Filming again clears the edits. To change the look for good, edit the take's `look` and run `npx scriptcam render out/<name>`, which is far quicker than filming.

### Changing the app's text, colours or redactions

When the video should say something else (a product name, a customer, an email), hide something more, or use other colours, and the take was filmed with `--dom`, don't film again:

```bash
npx scriptcam recapture out/<name> --replace "Acme=Northwind" --css brand.css --redact ".total" --redact-style block
npx scriptcam recapture out/<name> --reset   # back to the frames as filmed
```

It rebuilds each frame from `dom.json`, so the app needn't be running, then renders. Every recapture starts from the filmed frames, so pass all the changes each time. Canvases, videos and other sites' iframes keep their filmed pixels, and step labels keep the filmed text. Without `dom.json`, add `--dom` and film again. Read the new step sheet afterwards.

## More than one take

**A reel** joins takes, title cards and side-by-side clips into one video:

```ts
// launch.reel.ts
import { defineReel } from 'scriptcam';

export default defineReel({
  fade: 350,
  clips: [
    { title: 'Projects, in 30 seconds', sub: 'Acme', ms: 1800 },
    './create.take.ts',
    { take: './invite.take.ts', from: 'Invite the team', to: 'Done' },
  ],
});
```

`npx scriptcam reel launch.reel.ts`; after changing only the reel, `--reuse` joins again in about a second without filming.

**In CI**, `npx scriptcam ci scriptcam/*.take.ts --baseline <earlier out> --strict` films every take, compares each step with the baseline, and writes `summary.md`. The README's "In CI" section has a GitHub Actions workflow.

## When something goes wrong

| Symptom | Fix |
|---|---|
| A step times out | The locator matched nothing or several things. Read `screenshot` from the JSON, then fix the locator. Don't add sleeps. |
| `ffmpeg` not found | Rendering and `say()` need it: install FFmpeg, or `npm install --save-dev ffmpeg-static`. `npx scriptcam doctor` confirms. |
| Executable doesn't exist (Chromium) | `npx playwright install chromium` |
| The video starts on a blank or loading page | Set `url` in the config, and `pause()` once the page settles. |
| Jumpy scrolling | Use `scroll(dy)`. |
| The camera zooms on something unimportant | `noZoom` that action in `edits.json`, or lower `look.camera.maxZoom`. |
| Frames stutter on a busy machine | `clock: 'virtual'`. Not with `window()`. |
| Text pasted in one frame | Use `pressSequentially` instead of `fill`. |
| An issue says "action outside the window" | The element was off screen or cut off: scroll to it first, or use a bigger viewport. |
