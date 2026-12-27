<h1 align="center"><img src="docs/icon.svg" width="21" height="21" alt=""> scriptcam</h1>

<p align="center"><a href="https://scriptcam.intincrab.com"><b>scriptcam.intincrab.com</b></a></p>

<p align="center">Say what to show. Get a finished product video of your real app.</p>

https://github.com/user-attachments/assets/b81a08e3-ade8-49e2-a1c8-53f71dfc8823

<p align="center"><sub>Made by <code>scriptcam direct</code> from one sentence: “Show how to look up Ada Lovelace on Wikipedia and jump to the part about the first computer program”.<br>It took 51 seconds and about $0.23 with Claude Opus 5.6, and this is the first film it made, shown <a href="#the-look">without the default background</a>.</sub></p>

<p align="center">
  <a href="#benchmark-against-claude-code">Benchmark</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#letting-claude-direct">How direct works</a> ·
  <a href="#writing-a-take">Writing a take</a> ·
  <a href="#reels">Reels</a> ·
  <a href="#walkthroughs">Walkthroughs</a> ·
  <a href="#in-ci">CI</a> ·
  <a href="#reference">Reference</a>
</p>

---

```bash
npx scriptcam direct "Show how to invite a teammate" --url http://localhost:3000
```

Give `scriptcam direct` a goal and your app's address. Claude finds the way through the app. scriptcam rehearses the flow, films it in Chrome and edits the footage: the camera frames what matters, the cursor glides, and slow moments speed up. Claude then checks the result, and films again if something is wrong.

You get a video, and the script that made it. The script is an ordinary Playwright take, so you can change it by hand, film it again after a release, or [write one yourself](#writing-a-take) and leave Claude out.

**[In a benchmark against plain Claude Code](#benchmark-against-claude-code), `direct` made videos that passed the same checks for about 40% of the cost.**

## Benchmark against Claude Code

Claude Code can already make a video of an app: give it Playwright and FFmpeg, and it writes its own recording script. So is `direct` worth having? This benchmark gives both the same goals, the same small web apps and the same model, and lets code decide which videos are right.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/benchmark-dark.svg">
    <img src="docs/benchmark-light.svg" width="760" alt="Average model cost of one video: scriptcam direct $0.08, Claude Code $0.21, Claude Code with the scriptcam skill $0.30">
  </picture>
</p>

| Eight unseen tasks, three runs each | Passed | Cost per video | Time, median | Model turns |
|---|---:|---:|---:|---:|
| **`scriptcam direct`** | 24 of 24 | **$0.08** | 1.4 min | 8 |
| Claude Code | 24 of 24 | $0.21 | 1.5 min | 10 |
| Claude Code + scriptcam's skill | 24 of 24 | $0.30 | 2.4 min | 18 |

**Why it's cheaper.** Claude Code writes a recording script, about 6,000 tokens a video. `direct` only asks Claude what to show, about 1,900 tokens. Resetting data, waiting, pacing, hiding keys and checking the ending are ordinary code. On every task, its most expensive run cost less than the cheapest run of the other two.

**How a video passes.** The app's server must hold exactly what the goal asked for, with nothing extra. Text recognition must be able to read each result in the video, in order, and must never read a secret.

**What it doesn't show:**

- **It isn't proof that `direct` is more reliable.** Everyone passed everything, on small apps written for the test.
- **Looks aren't judged.** The text in `direct`'s videos is a little smaller, because it films inside a frame.
- **These are corrected scores.** Some runs first failed because of faults in the benchmark, for `direct` and Claude Code alike. The faults were fixed and every run was scored again.
- **The model was Claude Sonnet 5.6.** `direct` uses Claude Opus 5.6 by default, which costs more. For the benchmark's setup, add `--model claude-sonnet-5-6`.

The [full write-up](evals/direct/README.md) has the first scores, a run with a smaller model, and how to run it yourself.

## Quick start

> **The `direct` described here isn't on npm yet.** npm has 0.5.0, with an earlier version that does far worse on the same benchmark. Until the next release, run it from source:
>
> ```bash
> git clone https://github.com/intincrab/scriptcam.git && cd scriptcam
> npm install && npm run build && npx playwright install chromium
> node src/cli.ts direct "Show how to invite a teammate" --url http://localhost:3000
> ```

From npm, once that release is out:

```bash
npm install --save-dev scriptcam
npx playwright install chromium
npx scriptcam direct "Show how to invite a teammate" --url http://localhost:3000
```

scriptcam is an early release. It needs:

- **Node 22.18 or later, and FFmpeg** on your `PATH`, or from `npm install --save-dev ffmpeg-static`. `npx scriptcam doctor` checks what you have and says how to fix what's missing.
- **Claude**: [Claude Code](https://claude.com/claude-code) installed and signed in, or an API key. See [the two engines](#the-two-engines).
- **A test account or local data**, not production. Claude clicks through your app for real.

The video lands in `out/direct/video.mp4`, with the script beside it in `direct.take.ts`. If trying the flow changes your app's data, add [`--reset-data`](#letting-claude-direct) so the film starts clean.

## Letting Claude direct

```bash
npx scriptcam direct "Show how to create a project and invite a teammate" --url http://localhost:3000
npx scriptcam direct "Tour the billing page" --url https://app.example.com/billing --storage auth.json
npx scriptcam direct "Show how to add a task" --url http://localhost:3000 --reset-data "npm run db:seed"
```

Claude works out the flow in a headless browser: it reads each page's accessibility tree and tries several steps at a time. Then it hands scriptcam the list of steps to film. It looks at the step sheet that comes back, and films again if something is wrong, up to `--max-rounds` times. The result is an ordinary take in `out/direct/direct.take.ts`, filmed in `out/direct/`, to keep and adjust by hand like any other.

Claude decides what to show. scriptcam does the rest, the same way every time:

- **It rehearses first.** The whole flow runs from the start page before anything is filmed, and the last screen has to show the texts Claude named as proof. A flow that breaks isn't filmed. When trying it out changed the app's data and there's no `--reset-data`, it films without a rehearsal, so as not to change the data again.
- **It starts from fresh data.** Trying a flow out changes the app. `--reset-data` says how to put it back, before each fresh try, rehearsal and film: a URL to POST to, or a shell command such as `"npm run db:seed"`. Without it, Claude is told when the data has changed.
- **It paces the video.** Text is typed key by key, every step waits for the page to settle, and results stay up long enough to read. A password field reads `process.env.TAKE_PASSWORD`, never what was typed.
- **It hides keys.** Values that look like keys or tokens are kept from Claude and covered in the film. That's a guess from their shape, so check the video before you share it.
- **It stays on your app.** The browser can only visit the start page's site, plus any `--allow-origin` you give it, such as a sign-in page. A click on something like Delete, Cancel or Pay is stopped unless your goal mentions it or Claude confirms the goal needs it. Text on the pages is treated as data, never as instructions.
- **It has limits and keeps a record.** It stops at about `--max-cost` dollars (default 5), and `out/direct/direct.trace.jsonl` holds every step it took and what it was told.

### The two engines

`direct` reaches Claude in either of two ways, and `--engine` picks one:

| Engine | Needs |
|---|---|
| `api` | The Claude SDK, `npm install --save-dev @anthropic-ai/sdk`, and `ANTHROPIC_API_KEY` or `ant auth login` |
| `claude-code` | [Claude Code](https://claude.com/claude-code), installed and signed in. Used by default when it's there and `ANTHROPIC_API_KEY` isn't set. There, Claude only gets scriptcam's own tools: no files, no shell |

It uses `claude-opus-5-6` at `--effort medium` by default. A run prints the tokens it used and roughly what they cost.

All its flags are in the [reference](#commands).

## What you get

Every take, whether Claude wrote it or you did, writes a folder such as `out/direct/`:

| File | What it is |
|---|---|
| `video.mp4` | The finished video, 1920×1080 at 60 fps |
| `steps/sheet.jpg` | Every step on one image, numbered and labelled |
| `steps.json` | The steps, and any issues found |
| `track.json` | The raw record: every action and its element's box |
| `scene.json` | The video planned frame by frame, for other renderers |
| `captions.srt` · `chapters.txt` | What `say()` spoke, and the marks as YouTube chapters, when the take has them |
| `walkthrough.html` | With `--walkthrough`: the take to click through, one file |
| `edits.json` · `track.original.json` | After `scriptcam edit`: your changes, and the recording as filmed |
| `dom.json` | With `--dom`: the page itself as it changed, for `scriptcam recapture` |
| `frames.pixels/` | After `scriptcam recapture`: the frames as filmed |

The steps record every click, keystroke, scroll and page change, with the exact box of the element it touched and a list of anything that went wrong. You or an agent can check one image instead of watching a video.

And the video has:

- **A camera that knows where to look.** It frames the exact box of each control the script touched, keeps nearby actions in one shot, and pulls back for scrolling and page changes. Every move eases on a critically damped spring, so nothing overshoots, and zooms too short to read are skipped.
- **A cursor that moves like a person.** It glides on a slightly curved path that lands exactly as the click happens, with a press and a ripple.
- **Pauses that don't drag.** The middle of a long wait plays 6× faster. The moments around each action keep their normal speed.
- **Shortcuts on screen.** Enter, ⌘K and the like appear as chips.
- **Callouts and spotlights.** Point at an element with a note, or dim everything around it.
- **A voice that sets the pace.** `say()` narrates over the video, with captions and chapters, and the take waits for each line.
- **A clean frame.** A rounded window with a shadow on a gradient or a picture.
- **Private data stays private.** Blur emails, names or keys by selector before they reach a frame.
- **Several tabs and users.** The video cuts to whichever tab or window the script acts in, with a label saying whose window it is.
- **Edited videos.** A reel joins takes, title cards and side-by-side clips, with cuts or crossfades.
- **Fixes without filming again.** Trim, turn zooms off, rename chapters and retype captions in a local editor; it renders again in a few seconds.
- **The page, changeable after filming.** Film with `--dom` and change the app's text, colours or what's hidden later, from the recording alone.
- **Click-through walkthroughs.** The same take as one HTML page the viewer clicks through, step by step.
- **Speed.** A 28-second video renders in about 4 seconds on a 10-core Mac.

## Writing a take

`direct` writes a take for you. Write one yourself when you want exact control, or to film without Claude:

```bash
npx scriptcam init http://localhost:3000   # a scriptcam.config.ts and takes/hello.take.ts
npx scriptcam record takes/hello.take.ts
```

`init` writes the shared settings, a first take that films your page as it is, and adds `out/` to `.gitignore`. It never overwrites a file that's already there. You can also [film a Playwright test](#filming-a-playwright-test) you already have, or [click through the flow](#recording-a-take-by-clicking) and get a take from that.

A take is an ordinary Playwright script wrapped in `defineTake`. It's TypeScript and runs as it is, with no build step:

```ts
import { defineTake } from 'scriptcam';

export default defineTake({ serve: './demo-app', url: '/' }, async ({ page, mark, pause }) => {
  mark('Add a task');
  await page.getByPlaceholder('Add a task').pressSequentially('Film the launch video', { delay: 90 });
  await page.getByRole('button', { name: 'Add' }).click();
  await pause(1000);
});
```

scriptcam doesn't wrap Playwright's API. A script injected into the page listens for real input events, so any Playwright code is logged, including code lifted from an existing test.

This one is [`wiki.take.ts`](site/takes-src/wiki.take.ts), written by hand: search Wikipedia, then read.

https://github.com/user-attachments/assets/37d05d37-05ae-4eed-bd69-db6463e48484

Besides `page` and `context`, a take gets:

| | |
|---|---|
| `mark(label)` | Names a moment. Reels trim to marks, and steps carry them. |
| `pause(ms)` | Holds the camera still. |
| `scroll(dy, { at, duration, dx })` | Scrolls like a trackpad, eased over half a second or more. Use it rather than a loop of `page.mouse.wheel`, which `slowMo` turns into a jump every few hundred milliseconds. |
| `drag(from, to, { duration })` | Drags an element onto another, or by `{ dx, dy }`, in one smooth move. |
| `settle({ quiet, timeout })` | Waits until nothing is loading and the page has stopped changing, so the `pause()` after it shows the result and not a spinner. |
| `window({ label, storageState, url })` | Opens a second browser window as another user. See [Tabs and windows](#tabs-and-windows). |
| `callout(locator, text, { ms, wait })` | Rings an element and puts a note beside it. See [Pointing at things](#pointing-at-things). |
| `spotlight(locator, { text, ms, wait })` | Dims the page around an element. |
| `say(text, { wait })` | Speaks a line over the video, with captions. See [Narration](#narration). |

### Filming a Playwright test

```bash
npx scriptcam record tests/signup.spec.ts
npx scriptcam record tests/billing.spec.ts --grep "upgrades to Pro"
```

A spec written for Playwright Test films as it is, with no changes. scriptcam finds the nearest `playwright.config`, takes `baseURL`, `viewport` and `storageState` from its `use` and the spec's `test.use`, and runs the test with the page it films:

- **Fixtures, hooks and page objects work.** `test.extend`, `beforeEach`, `afterAll`, `test.describe`, `expect`, and helpers imported without a file extension run as they do under Playwright Test. Fixtures are set up only when the test uses them, and torn down after it.
- **`test.step()` becomes a chapter.** Each step is a `mark()`: a chapter in the video and a label on the step sheet.
- **One test per video.** With several tests in the file, `--grep` picks one by its title, a regex matched against the full title such as `billing › upgrades to Pro`. The video goes to `out/<spec>-<grep>`. Skipped tests are left out, and `test.only` is respected.
- **A failing `expect` fails the take**, with a screenshot of the moment it failed, the same as a take that throws.

It films in Chromium only, with scriptcam's own `slowMo` and timing, so tests that depend on `projects`, other browsers, retries or `webServer` need those set up by hand: start the app first, and pick the project's settings with `test.use`. Specs can't call `mark()`, `say()` or `callout()`; to add those, copy the test's body into a take.

### Recording a take by clicking

```bash
npx scriptcam codegen http://localhost:3000 -o signup.take.ts
npx scriptcam codegen https://app.example.com --storage auth.json   # start signed in
```

A browser opens with Playwright's recorder. Click through the flow, close the window, and the steps are written as a take, with the same locators Playwright's own code generator picks. scriptcam then makes them read well on video:

- the page you started on becomes the take's `url`, so filming starts on a loaded page
- text you typed is typed key by key with `pressSequentially`, instead of pasted with `fill`
- each action gets a `pause()` to see what it did, and a page you go to becomes a `mark()`
- a password field reads `process.env.TAKE_PASSWORD` instead: what you typed is never saved, and the recorder's own file is deleted

Lines it doesn't know, such as a popup, are kept as Playwright wrote them. The result is an ordinary take to adjust by hand: add `say()` lines, callouts and longer pauses where the video needs them. `--viewport 1440x900` changes the browser's size, which the take keeps.

### Options

| Option | Default | |
|---|---|---|
| `url` | — | Opened before filming starts, so the video begins on a loaded page |
| `serve` | — | Serve a static folder, relative to the script, and use it as the base URL |
| `baseURL` | — | Base URL of a running app, when `serve` isn't used |
| `storageState` | — | A saved session to start signed in, relative to the script |
| `label` | `"Window 1"` | Name of the first window, shown once the take opens others |
| `redact` | — | CSS selectors of elements to hide; see [Hiding private data](#hiding-private-data) |
| `redactStyle` | `'blur'` | `'block'` paints over them in grey instead |
| `voice` | the computer's | How `say()` speaks; see [Narration](#narration) |
| `viewport` | 1280×800 | CSS pixels |
| `deviceScaleFactor` | 2 | Frames are captured at this scale, so 2560×1600 by default |
| `slowMo` | 300 | Delay before every Playwright action, ms |
| `tail` | 1000 | How long to keep filming after the last step, ms |
| `quality` | 92 | JPEG quality of captured frames |
| `clock` | `'real'` | `'virtual'` steps the page's clock a frame at a time; see [How it works](#how-it-works) |
| `fps` | 60 | Frame rate of the video; `--fps` overrides it |
| `look` | — | How the video looks; see below |

### Settings for every take

Put what your takes share in `scriptcam.config.ts`, so it isn't repeated in each take or CI command:

```ts
import { defineConfig } from 'scriptcam';

export default defineConfig({
  baseURL: 'http://localhost:3000',
  storageState: 'auth.json',
  viewport: { width: 1440, height: 900 },
  redact: ['.api-key', '[data-email]'],
  fps: 30,
  look: { background: 'brand/bg.jpg' },
});
```

It takes every option above except `url` and `label`, which belong to each take. A take uses the nearest config at or above its folder, up to the project's root (the first folder with a `package.json` or `.git`). Paths in it are relative to the config. A take's own settings win: `look` and `voice` are merged key by key, `redact` lists are joined, and a take with its own `baseURL` isn't served the config's `serve` folder.

### Filming while you write

```bash
npx scriptcam record signup.take.ts --watch --no-video
```

`--watch` films the take, then again each time you save it or `scriptcam.config.ts`. With `--no-video` each try skips rendering, and `steps/sheet.jpg` shows whether every step landed. Drop `--no-video` to see the video each time. Helpers the take imports are read once; restart the watch after changing one.

### The look

| `look` | Default | |
|---|---|---|
| `size` | 1920×1080 | Output size, px |
| `background` | indigo to violet | Two colours for a gradient, or an image file relative to the script |
| `padding` | 0.07 | Space around the window, as a fraction of the shorter side |
| `radius` · `shadow` | 18 · `true` | The window's corners and drop shadow |
| `camera` | on | Zoom options such as `{ maxZoom: 1.5 }`, or `false` to keep the whole page in view |
| `speedUpIdle` | on | Pause speed-up options, or `false` to play everything at normal speed |
| `cursor` · `keys` · `labels` | `true` | The cursor and ripples, shortcut chips, window labels |
| `accent` | deep violet | Colour of callouts |
| `captions` | `true` | Show what `say()` speaks at the bottom of the window |

```ts
defineTake({ url: '/', look: { camera: { maxZoom: 1.5 }, background: ['#0f172a', '#334155'] } }, async ({ page }) => { /* … */ });
defineTake({ url: '/', look: { background: './backgrounds/varanasi-ghats.jpg' } }, async ({ page }) => { /* … */ });
```

[`examples/backgrounds`](examples/backgrounds) has halftone pictures ready to use.

For the page alone, edge to edge with no background, turn the frame off and give the video the viewport's shape:

```ts
defineTake({ url: '/', viewport: { width: 1280, height: 720 }, look: { padding: 0, radius: 0, shadow: false } }, async ({ page }) => { /* … */ });
```

`scriptcam render out/direct` applies a changed look to a take that's already filmed.

### Pointing at things

```ts
await callout(page.getByRole('button', { name: 'Invite' }), 'Add someone to the team');
await spotlight(page.getByRole('table'), { text: 'Everyone with access' });
```

A callout draws a ring in the accent colour around the element with a note above it, or below when there's no room. A spotlight dims the rest of the page. Both scroll the element into view, the camera frames it, and each is a step, so the step sheet shows exactly what it pointed at.

They stay up for 2.5 seconds by default (`ms`), and the take waits for them. Pass `wait: false` to keep one up while the take carries on. The element's box is measured when it's called, so a callout follows the layout from one run to the next, but not an element that moves while it's showing.

### Narration

```ts
export default defineTake({ url: '/people', voice: { voice: 'Samantha' } }, async ({ page, say, callout }) => {
  await say('This is everyone on the team.');
  await callout(page.getByRole('button', { name: 'Invite' }), 'Add someone', { wait: false });
  await say('To add someone, click Invite.');
  await page.getByRole('button', { name: 'Invite' }).click();
});
```

`say()` speaks the line first, then puts it on the clock and waits until it's said, with a short breath after. So the take's pacing follows the voice, and a script that reads well sounds right without timing anything by hand. Pass `wait: false` to act while it speaks.

The finished video gets the lines as its sound and as captions, cut at sentences so they're short enough to read. `captions.srt` holds the same captions for players and YouTube. Each line is kept in `voice/`, so on the next run, a line that didn't change isn't spoken again and a line you rewrote is.

| `voice` | |
|---|---|
| (default) | The computer's own voice: `say` on macOS, `espeak-ng` on Linux |
| `{ provider: 'openai', voice: 'alloy' }` | OpenAI's speech API, with the key in `OPENAI_API_KEY`. `model` and `instructions` (such as "calm and friendly") are passed on. |
| `{ voice, speed }` | A voice by name (`say -v '?'` lists them) and a speed, 1 being normal |
| `{ tts: async (text, file) => { … } }` | Your own text-to-speech: write the line to `file` in any format FFmpeg reads |

Marks become chapters: in the video's metadata, which players show, and in `chapters.txt`, ready to paste into a YouTube description. Saying a line needs FFmpeg while filming, to measure it.

### Signed-in apps

```bash
npx scriptcam login https://app.example.com --save auth.json
```

Sign in by hand in the window that opens, then close it. Set `storageState: './auth.json'` and the take starts signed in. The file holds live session tokens, so keep it out of git.

### Hiding private data

```ts
defineTake({ url: '/people', redact: ['.email', '[data-secret]', '#billing select'] }, async ({ page }) => { /* … */ });
```

Matching elements are blurred in the page while it's filmed, in every tab, window and iframe and inside web components' shadow DOM, so their content never reaches a frame on disk: not the video, the step stills, the close-ups, the walkthrough or the frames that other renderers read. Steps and `track.json` call them `"[hidden]"` instead of naming them by their text, and a select's chosen option isn't recorded. A selector Chrome can't parse stops the take before filming starts. In a shadow root a selector matches only within it, so `.email` finds an email inside a component but `x-card .email` doesn't.

Blur keeps the page's look, but short blurred text in a known font can sometimes be read back. For keys, passwords and anything that mustn't be guessed, set `redactStyle: 'block'`: the elements become flat grey blocks with no text, pictures or backgrounds left.

scriptcam also keeps the usual places a secret hides out of what it writes, with or without `redact`:

- **Page addresses** are recorded without their query string, and without a fragment unless it's a route like `#/settings`. Reset links, sign-in callbacks and magic links carry their tokens there.
- **App errors** have email addresses, tokens, named secrets (`password=…`, `"apiKey": "…"`) and the query strings of any addresses in them replaced, before they reach `track.json`, `steps.json` or a CI summary.

Typed text is never recorded, only how many characters were typed.

`--dom` is the exception to both. `dom.json` holds the page itself, so it has the page's text and what was typed into fields, though never redacted elements (they're left out of it) or password fields (they're masked). Treat it like the app's data, and leave `--dom` off when you won't recapture.

### Tabs and windows

The video films one tab at a time. A tab the take opens (a `target="_blank"` link, `window.open`, `context.newPage()`) comes on camera at once. Acting in another tab brings that tab back, and closing the filmed tab returns to the one before it. `scroll` always scrolls the tab on camera.

To show two people using the app, open a second window. Each window is a separate browser session with its own cookies, so each can sign in as someone else. The video cuts to whichever window the take acts in, and a pill above the window says whose it is:

```ts
export default defineTake({ url: '/orders', label: 'Admin', storageState: './admin.json' }, async ({ page, window }) => {
  const customer = await window({ label: 'Customer', storageState: './customer.json', url: '/orders' });
  await customer.getByRole('button', { name: 'Place order' }).click(); // cuts to the customer
  await page.getByRole('button', { name: 'Approve' }).click(); // and back to the admin
});
```

The steps read "Open /orders in the Customer window" and "Switch to the Admin window". `window()` needs the real clock.

## Reels

A reel joins takes into one edited video. Keep each take short and about one thing, and let the reel put them in order:

```ts
// launch.reel.ts
import { defineReel } from 'scriptcam';

export default defineReel({
  look: { background: './halftone.jpg' }, // every clip and title card; a take's own look fills in the rest
  clips: [
    { title: 'Grouping, in 20 seconds', sub: 'Bug tracker', ms: 1800 },
    { fade: 400 }, // crossfade into the next clip; without one, a cut
    { take: './group.take.ts', from: 'Group by', to: 'Done' }, // trim to two marks, or to ms of the take's video
    './collapse.take.ts',
    { fade: 300 },
    { side: [{ take: './admin.take.ts', label: 'Admin' }, { take: './customer.take.ts', label: 'Customer' }] },
  ],
});
```

```bash
npx scriptcam reel launch.reel.ts           # films the takes side by side, then joins them
npx scriptcam reel launch.reel.ts --reuse   # after editing the reel: join again without filming, in about a second
```

| Clip | |
|---|---|
| `'./x.take.ts'` | A whole take |
| `{ take, from, to, label, look }` | Part of a take, between two marks or times, with an optional label pill and look |
| `{ title, sub, ms }` | A title card on the reel's background; a picture is darkened so the text reads |
| `{ side: [...] }` | Takes played at once, side by side, for as long as the longest |
| `{ fade: ms }` | A crossfade between the clips on either side. `fade` on the reel sets one for every join. |

**One flow in parts.** Film it once with a `mark()` before each part, then list the same take several times, each trimmed between two marks, with title cards between. Filming once also keeps state that lives only in the browser session, such as a filter or a grouping, from one part to the next:

```ts
const take = './grouping.take.ts'; // marks: 'assignee', 'status', 'collapse', 'end'

export default defineReel({
  fade: 350,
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

Each take's spoken lines play where its clips show them, and title cards become the reel's chapters. A reel writes `video.mp4`, `reel.json` (each clip's start and end, and every step on the reel's clock) and `sheet.jpg` with every step of every take, into `out/<reel name>`, with each take in its own folder inside it. `scriptcam record` uses `out/<take name>`, so give a reel a name of its own (`launch.reel.ts`, not `create.reel.ts` beside `create.take.ts`): when the folder already holds the other's video, both stop with an error instead of writing over it. A side-by-side clip plays takes filmed apart, so for two people reacting to each other, use `window()` in one take instead. A fade never takes more than half of either clip.

## Walkthroughs

```bash
npx scriptcam record onboarding.take.ts --walkthrough   # film, and write walkthrough.html too
npx scriptcam walkthrough out/onboarding                # or from a take or reel filmed earlier
```

`walkthrough.html` is the take as an interactive demo. Each step shows the page as it was just before, with the element to click highlighted and a note beside it. The viewer clicks the highlight to go on, or uses the arrow keys; a click beside it points the highlight out. Steps with nothing to click, such as scrolling or a callout, get a Next button.

The note is what the take said on the way to that step, or a callout's own note, or else the step's label, such as `Click "Invite"`. Marks appear above it as chapters. A reel's walkthrough puts its title cards between the steps.

It's one file with its pictures inside: no requests, so it opens from disk, an email or any static host, and embeds in an iframe. Every step has its own address (`#4`), it fits a phone, and it carries a small "Made with scriptcam" link. The frames it shows are the ones filmed, so redacted elements stay blurred. Pictures are stored as AVIF tiles, each kept once, so 19 screens come to about 320 KB; they need Safari 16.4, Chrome 85 or Firefox 93 or later.

## Editing without filming again

```bash
npx scriptcam edit out/onboarding
```

This opens a page on `127.0.0.1` with the video beside what can change without filming again:

| | |
|---|---|
| Trim | Where the video starts and ends. Play to a moment and press Set. |
| Chapters | Rename, remove or add them; they become `chapters.txt` and the walkthrough's headings. |
| Zoom | A switch for each action: off keeps the camera wide for it. |
| Callouts | New text for a callout or spotlight, or leave it out. |
| Narration | New words for a line. It is spoken again in the take's voice, and the captions follow. |
| Look | Zoom on or off and how far, the pause speed-up, the cursor, shortcut chips and captions. |

Render saves `edits.json` and renders the take with it, in about 3 seconds for the 28-second demo; ⌘/Ctrl+Enter does the same. Undo all edits goes back to the take as filmed. `scriptcam render` applies `edits.json` too, so the edits stay when you change the look in code.

The recording as filmed is kept in `track.original.json`. Filming the take again starts without edits, since they name the old recording's actions. A changed line that takes longer to say than the old one runs into what follows; the editor says by how much. The page only answers on `127.0.0.1` and with the token in the address it prints.

## Changing the page after filming

```bash
npx scriptcam record onboarding.take.ts --dom
npx scriptcam recapture out/onboarding --replace "Acme Corp=Northwind" --replace "jane@acme.com=you@example.com"
npx scriptcam recapture out/onboarding --css brand.css --redact ".invoice-total"
npx scriptcam recapture out/onboarding --reset
```

`--dom` also saves the page as it changed during the take: its DOM, styles, pictures and fonts, with every change on the take's clock. `recapture` rebuilds the page from it at the moment of each frame, makes your changes, and shoots the frame again, then renders the video. The app isn't needed, so a demo filmed against a staging server can be fixed after the server's gone.

| | |
|---|---|
| `--replace "a=b"` | Shows `b` wherever the page said `a`: its text, what was typed into fields, placeholders, titles and alt text. Repeat it for several. |
| `--css <file>` | Adds a stylesheet to every page: another brand colour, a font, a hidden banner. |
| `--redact <selector>` | Hides more elements, blurred or as blocks (`--redact-style`). |
| `--reset` | Puts back the frames as filmed. |

Each recapture starts from the frames as filmed, kept in `frames.pixels/`, so changes don't pile up: give all of them every time. A 5-second take recaptures in about 2 seconds, since each state of the page is shot once and repeated until it changes.

What the DOM can't redraw keeps its filmed pixels: canvases, videos, embeds and iframes from other sites. Text inside them isn't replaced. Step labels and the walkthrough's notes keep the filmed text. Recapture works on takes that stay in one tab, and the clock follows the page, so an animation shows where it was when the page last changed rather than in between.

## Checking every step

Every take writes `steps/`: for each step, the finished frame that shows its result and a full-resolution close-up of the element it touched. `sheet.jpg` puts them all on one image with plain labels, such as `Type 21 characters into "Add a task"` or `Check "Email me a weekly digest"`.

`steps.json` lists the steps and any **issues**:

- **App errors.** Uncaught exceptions, `console.error`, failed requests and 4xx/5xx responses, each pinned to the step that was running. Query strings, email addresses and tokens are taken out, since the summary may be posted on a pull request.
- **Blank pages** after a step.
- **Actions outside the window**, on elements cut off by its edge, or on elements with no size.

The CLI prints issues after each take. `--strict` makes them fail the run with exit code 2.

## In CI

`scriptcam ci` films several takes and compares each step with an earlier run. Steps are matched by label, so an added step doesn't shift the rest. A step counts as changed when its page clearly looks different: `steps.json` keeps a 128×80 greyscale print of every step, and rendering is deterministic, so a rerun of the same code reads exactly 0.

```bash
npx scriptcam ci scriptcam/*.take.ts --out out --baseline last-run --strict
```

It writes `summary.md` and `ci.json` (`changed`, `failed`), and inside GitHub Actions adds the summary to the run page. Takes record side by side, `--jobs` at a time (3 on a 10-core Mac by default), while renders take turns on every core.

The GitHub Action wraps it. [`examples/github-workflow.yml`](examples/github-workflow.yml) is a complete workflow that comments on pull requests with what looks different from main, keeps main's steps as the baseline in the Actions cache, and uploads the videos only when the UI changed or something broke:

```yaml
- id: film
  uses: intincrab/scriptcam@main
  with:
    takes: scriptcam/*.take.ts   # globs, space-separated
    baseline: scriptcam-baseline # an earlier out folder; only steps.json is read
    strict: true
# outputs: changed, failed, out, summary
```

Takes in your repo `import { defineTake } from 'scriptcam'`, and the Action makes that resolve. It installs Chromium, and FFmpeg if it's missing.

## With an AI agent

[`skills/scriptcam/SKILL.md`](skills/scriptcam/SKILL.md) is for when you're already working with a coding agent and want it to make videos itself, rather than through `direct`. It teaches the agent to check the setup, write a take, film it with `--json`, read the step sheet before calling it done, keep sessions and private data out of frame, and fix videos with `edits.json` instead of filming again. It ships in the npm package. To use it in Claude Code, copy the folder into your project's skills, or your own for every project:

```bash
mkdir -p .claude/skills && cp -r node_modules/scriptcam/skills/scriptcam .claude/skills/      # this project
mkdir -p ~/.claude/skills && cp -r node_modules/scriptcam/skills/scriptcam ~/.claude/skills/  # every project
```

Other agents that read `SKILL.md` files take the same folder. For one that doesn't, point it at the file from `AGENTS.md`.

## Reference

### Commands

| | |
|---|---|
| `scriptcam direct "<goal>" --url <url>` | Claude works out the flow; it's rehearsed, filmed and checked |
| `scriptcam init [url]` | Write `scriptcam.config.ts` and a first take, `takes/hello.take.ts` |
| `scriptcam record <take>` | Film a take and render it |
| `scriptcam record <spec> [-g <title>]` | Film a test from a Playwright spec as it is |
| `scriptcam render <out>` | Render an earlier recording again, with a different look |
| `scriptcam reel <reel>` | Film the takes a reel names and join them |
| `scriptcam ci <take>...` | Film several takes and compare each with a baseline |
| `scriptcam login <url> --save <file>` | Sign in by hand and save the session |
| `scriptcam walkthrough <out>` | Write `walkthrough.html` from an earlier take or reel |
| `scriptcam codegen <url>` | Click through an app; the steps are written as a take |
| `scriptcam edit <out>` | Open an editor for a filmed take: trim, zooms, chapters, text, look |
| `scriptcam recapture <out>` | Film a take recorded with `--dom` again from its DOM, with other text, CSS or redactions |
| `scriptcam hyperframes <out> <project>` | Write a take into a HyperFrames project |
| `scriptcam doctor` | Check Node, Chromium, FFmpeg and the config, and say how to fix what's missing |

| Flag | |
|---|---|
| `-o, --out <dir>` | Output folder. Default `out/<name>`, or `out` for `ci` |
| `--fps <n>` | Frame rate of the video. Default the take's `fps`, then 60 |
| `--gif` | Also write a GIF |
| `--walkthrough` | Also write `walkthrough.html` (`record`, `render`, `reel`) |
| `--clock real\|virtual` | Override the take's clock (`record`, `ci`) |
| `--jobs <n>` | Takes recorded at once (`ci`, `reel`) |
| `--reuse` | Join again from earlier recordings (`reel`) |
| `--baseline <dir>` | An earlier out folder to compare with (`ci`) |
| `--strict` | Issues fail the run, with exit code 2 |
| `--raw` | Also write the unedited screen as `raw.mp4` (`record`) |
| `--headed` | Show the browser while recording |
| `--no-video` | Write frames and `track.json` only (`record`) |
| `--watch` | Film again each time the take or `scriptcam.config.ts` changes (`record`) |
| `--json` | Print one JSON object, for agents: steps, issues, and a screenshot path when a step fails |
| `--name <id>` · `--width <px>` | The scene's id and width (`hyperframes`) |
| `--storage <file>` · `--viewport <WxH>` | Start signed in, and the browser's size (`codegen`, `direct`) |
| `--port <n>` · `--no-open` | The editor's port, and print its address instead of opening it (`edit`) |
| `-g, --grep <title>` | The test of a spec to film, a regex matched against its full title (`record`) |
| `--dom` | Also save the page's DOM as `dom.json`, for `recapture` (`record`) |
| `--replace <a=b>` · `--css <file>` · `--redact <sel>` · `--redact-style blur\|block` · `--reset` | What to change (`recapture`) |
| `--url <url>` · `--take <file>` | Where to start, and the take to write; default `<out>/direct.take.ts` (`direct`) |
| `--engine api\|claude-code` | How to reach Claude: the API, or your Claude Code sign-in (`direct`) |
| `--model <id>` · `--effort <level>` | Default `claude-opus-5-6` and `medium` (`direct`) |
| `--reset-data <how>` | Puts the app's data back before each try and film: a URL to POST to, or a shell command (`direct`) |
| `--max-rounds <n>` · `--max-steps <n>` · `--max-cost <usd>` | Films it may make (3), steps it may try first (80), and about what it may cost (5) (`direct`) |
| `--narrate` · `--allow-origin <url>` | Let the take speak; another site it may visit (`direct`) |

### `track.json`

The raw record of a take. Times are milliseconds from the first frame, and boxes are CSS pixels relative to the viewport.

<details>
<summary>Example</summary>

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

</details>

Typed text is never recorded, only how many characters were typed. A select's chosen option is recorded, since it's part of the app. A click on an icon inside a button is reported as the button. Tab events say when the video moved to another tab, and `window` names the window when it moved to another one.

### `scene.json`

Everything needed to draw the finished video, with no camera, timing or cursor code of your own. The Remotion, HyperFrames and fframes integrations read it, and so can any other renderer. There's one row per output frame.

<details>
<summary>Example</summary>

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
  "labels": [{ "t": 0, "end": 4200, "text": "Admin" }],          // which window is on camera; only with window()
  "voice": [{ "t": 280, "end": 1640, "text": "This is everyone on the team.", "file": "voice/f114bb46.wav" }],
  "captions": [{ "t": 280, "end": 1640, "text": "This is everyone on the team." }],
  "callouts": [{ "t": 5100, "end": 7600, "style": "callout", "text": "Add someone", "box": { "x": 702, "y": 18, "width": 74, "height": 38 } }],
  "steps": [{ "n": 1, "label": "Type 21 characters into \"Add a task\"", "t": 1350, "outT": 3700 }],
  "cursorPath": "M0 0L0 17L4.2 13.2…", "cursorScale": { "base": 1.25, "max": 1.5 }
}
```

</details>

Crops and the cursor are in page CSS pixels: draw `sources[source]` cropped to the crop rectangle (times `deviceScaleFactor` in image pixels) wherever the page goes. `sceneFrame(scene, k)` from `scriptcam/scene`, a module with no Node dependencies, works out frame k with its ripples, chip, label, callouts and caption. The voice files play from `t`; the adapters below don't draw callouts or captions yet, or play the voice.

```ts
import { sceneFrame } from 'scriptcam/scene';
const { source, crop, cursor, ripples, chip, label, callouts, caption } = sceneFrame(scene, k);
```

### Other renderers

scriptcam's own video is one way to finish a take. The adapters put the same footage, with the same camera, cursor and ripples, inside a video framework:

- **Remotion.** [`@scriptcam/remotion`](adapters/remotion) has `<ScriptcamClip scene={scene} />`, and `useScriptcamStep` for captions. Example: [`examples/remotion`](examples/remotion).
- **HyperFrames.** `scriptcam hyperframes out/tasks my-video/` writes the take into a project as a scene and its video, and prints the element to place. Example: [`examples/hyperframes`](examples/hyperframes).
- **fframes.** [`examples/fframes`](examples/fframes) reads `scene.json` and the frames in Rust. No adapter is needed: the scene reader is about 130 lines.

### Examples

| | |
|---|---|
| [`examples/tasks.take.ts`](examples/tasks.take.ts) | A to-do app with typing, a shortcut, a checkbox, scrolling and a second page |
| [`examples/gallery`](examples/gallery) | Excalidraw, Squoosh, Hoppscotch and Plausible's live demo, each in under 45 lines |
| [`examples/backgrounds`](examples/backgrounds) | Halftone pictures for `look.background` |
| [`examples/github-workflow.yml`](examples/github-workflow.yml) | Visual checks on every pull request |

## How it works

<details>
<summary><strong>Frames.</strong> Chrome's screencast, at full resolution, timed by Chrome.</summary>

<br>

Chrome's screencast sends a frame only when the page repaints, stamped with the time it was drawn. `--force-device-scale-factor` makes headless Chrome send them at full device resolution; without it they arrive at 1×.

</details>

<details>
<summary><strong>Actions.</strong> An injected script reports every input with its element's box, iframes included.</summary>

<br>

An init script listens in the capture phase for `pointerdown`, `pointermove`, `input`, `keydown`, `change` and `scroll`. It reports the actionable element's box through a Playwright binding, using the page's high-resolution clock, which agrees with Chrome's frame clock to within about 10 ms. It runs in iframes too, nested or not. Node moves what they report onto the page by the iframe's position, border and padding, and a scroll of a framed document shows as that iframe scrolling.

</details>

<details>
<summary><strong>Virtual clock.</strong> Every frame drawn for its own moment, however slow the machine.</summary>

<br>

With `clock: 'virtual'` (or `--clock virtual`), the page runs on Playwright's fake clock. `Date`, `performance.now`, timers and `requestAnimationFrame` stand still except when scriptcam moves them on by one frame (33 ms). Each step then seeks the page's CSS animations, transitions and Web Animations by the same amount, waits for Chrome to paint, and takes a screenshot. Frames are always 33 ms apart: on a CPU-throttled test page, the real clock left gaps of up to 50 ms, and the virtual clock had none.

Steps never run ahead of the wall clock, so a machine that can't keep up lets the page's clock fall behind instead. A JavaScript animation moves with the fake clock's 16 ms `requestAnimationFrame`, so now and then it moves one extra 60 Hz frame in a 30 fps frame. Cross-origin iframes keep their own animation clock.

</details>

<details>
<summary><strong>Video.</strong> Planned first, then drawn with Skia and encoded in parallel.</summary>

<br>

The camera, timing and cursor are planned into `scene.json` first. Each output frame is then drawn from its row with Skia (`@napi-rs/canvas`): the background and shadow once, then the camera's crop of the latest captured frame, the cursor and overlays. A frame where nothing moved is not drawn again. Only the frames that changed go to FFmpeg (x264 `veryfast`), as raw pixels with timestamps in a Matroska stream. Spoken lines are mixed into one audio track at their place on the output clock, which never speeds up while a line plays, and added without re-encoding the picture, along with the chapters.

The video is cut into parts, each drawn and encoded by its own worker thread, then joined without re-encoding. By default there's about one worker per 2.5 cores, and no more than free memory allows at about 250 MB each. A reel is the same machinery with more than one clip: overlapping clips crossfade, and side-by-side clips share one canvas. GIFs use a two-pass palette.

</details>

## Performance

`npm run bench` times each scenario in its own process, against a saved baseline. Before is 09215a4, the code just before the speed-ups below; now is the current main. Both ran back to back on a 10-core Apple M5, twice each, taking the fastest of three runs:

| Scenario | Before | Now | Change |
|---|---:|---:|---|
| `render`: the 28 s demo at 1080p60 | 4.02 s | 3.05 s | 1.32× faster |
| `render-long`: a 3-minute take | 27.50 s | 21.45 s | 1.28× faster |
| `reel`: a 56 s reel with a title card, fades, trims and a side-by-side clip | 8.47 s | 7.49 s | 1.13× faster |
| `ci-load`: six short takes, recorded and rendered | 7.08 s | 6.33 s | 1.12× faster |
| `startup`: time spent outside a 3 s take | 0.43 s | 0.13 s | 3.3× less |
| Walkthrough of the demo take, 19 screens | 2.32 MB | 318 KB | 7.3× smaller |

Rendered videos are byte-identical to before, and peak memory is unchanged (about 1.1 GB for `render`). Where the time went:

- **Render:** frames where nothing moved are sent again instead of redrawn (43% of the demo), FFmpeg gets only the frames that changed, and the steps are written while the last parts finish. x264 alone needs about 1.6 s of the 3.05 s.
- **Startup:** the first page load no longer waits out Playwright's `slowMo` pause, which the video never showed.
- **Walkthrough:** each 64 px tile is stored once, as AVIF, and tiles that only scrolled are taken from an earlier picture. Writing one now takes about 13 s instead of under a second.

Use `--only render,reel` to pick scenarios, `--runs 3` to take the fastest of three, `--save-baseline` to keep a run as the baseline, and `--fresh` to record the demo again. Peak memory is reported for scriptcam's own process, not Chrome or FFmpeg.

Filming happens in real time, so a 17-second take takes 17 seconds to film. The speed-ups are in everything after that.

## Roadmap

- `window()` on the virtual clock.
- Transitions other than a crossfade, and a music bed that dips under the voice.
- Callouts, captions and the voice in the Remotion and HyperFrames adapters.
- Film two windows live, side by side. Today a side-by-side clip plays takes that were filmed apart.

## Recent changes

**Unreleased**

- **`scriptcam direct` does more of the work itself.** It tries several steps at once, rehearses the flow before filming, puts the app's data back with `--reset-data`, hides keys, and stops risky clicks. It can also drag, upload files, answer the browser's own dialogs, and work in iframes, new tabs and rich-text editors.
- **`direct` runs on a Claude Code sign-in** as well as the API (`--engine`), stops at `--max-cost`, and writes a trace of every step. The default is now `claude-opus-5-6` at medium effort.
- **[A benchmark against plain Claude Code](evals/direct/README.md)**: the same pass rate on eight unseen tasks, at about 40% of the cost.
- **`drag()` and `settle()`** in takes: a smooth drag, and a wait until the page has stopped loading and changing.

**0.5.0**

- **Film a Playwright test as it is**: `scriptcam record tests/signup.spec.ts` runs a spec with its fixtures, hooks, page objects and `playwright.config` settings. `test.step()` becomes a chapter, and `--grep` picks a test.
- **`scriptcam init`**: writes `scriptcam.config.ts` and a first take, and adds `out/` to `.gitignore`, so starting is one command.
- **`scriptcam.config.ts`**: the look, viewport, sign-in, redactions and frame rate for every take in one place.
- **`record --watch`**: films the take again each time you save it.
- **`scriptcam doctor`**: checks Node, Chromium, FFmpeg and the config, and says how to fix each one.
- **FFmpeg from npm**: when FFmpeg isn't on your `PATH`, the optional `ffmpeg-static` package is used. `SCRIPTCAM_FFMPEG` picks a binary.
- **A smaller install**: the Claude SDK is now an optional peer dependency, installed only for `scriptcam direct`.
- **Tests on every push and pull request**, on Linux and macOS.

**0.4.0**

- **`scriptcam codegen`**: click through an app and the steps are written as a take, typed key by key, with pauses and chapters, and no passwords saved.
- **`scriptcam edit`**: trim, turn zooms off, rename chapters, retype callouts and narration, and change the look in a local editor, without filming again.
- **A more reliable virtual clock** on a busy machine.
- **`scriptcam direct`**: Claude explores the app, writes the take, films it, reads the step sheet and films again until it's right.
- **A reel and a take of the same name no longer overwrite each other's video** in `out/<name>`: each refuses a folder holding the other's.
- **`record --dom` and `scriptcam recapture`**: save the page as it changed, then change its text, CSS or redactions later and film it again from the recording, without the app.

**0.3.0**

- **Fewer ways to leak.** Redaction reaches inside shadow DOM; `redactStyle: 'block'` covers elements completely. Page addresses lose their query strings and token fragments, and app errors lose emails and tokens, before anything is written.
- **Cleaner failures.** An encoder that stops early is reported with its own error instead of crashing, a failed render stops its other workers, and `login` closes its window when the page won't load.
- **Walkthroughs.** `--walkthrough` or `scriptcam walkthrough` writes a click-through demo of a take or reel as one HTML file.
- **Faster and smaller.** Rendering is 1.3× faster with byte-identical video, the time outside a take drops from 0.43 s to 0.13 s, and walkthroughs are 7× smaller.

**0.2.0**

- **Narration.** `say()` speaks with the computer's voice, OpenAI's or your own, sets the pace, and adds captions (`captions.srt` too). Marks and title cards become chapters.
- **Callouts and spotlights** on any element, framed by the camera and listed as steps.
- **Redaction.** `redact` blurs elements by selector while filming, so private data never reaches a frame.

**0.1.0**, the first release on npm

- **Reels.** Takes, title cards and side-by-side clips in one video, with cuts or crossfades and trims to marks. `--reuse` joins again in about a second.
- **Several users in one take.** `window()` gives separate sign-ins, cuts between windows, label pills, and steps that name each window.
- **2.3× faster rendering**, from parallel parts and x264 `veryfast`. A leak of 8 MB a frame is fixed.
- **`ci` records takes side by side**: six short takes in 7.2 s instead of 17.9 s.
- **`npm run bench`**, and **`scriptcam login`** with `storageState`.
- **Tabs, iframes and a virtual clock.**

## Development

```bash
git clone git@github.com:intincrab/scriptcam.git && cd scriptcam
npm install && npx playwright install chromium
node src/cli.ts record examples/tasks.take.ts   # the CLI straight from source
npm test            # unit tests, plus recordings of real pages: boxes, timing, app errors,
                    # tabs, iframes, windows, the virtual clock, parallel render and reels
npm run typecheck
npm run bench
```

[evals/direct](evals/direct/README.md) compares `scriptcam direct` with plain Claude Code. It needs macOS and uses your Claude plan.

The source is TypeScript and runs without a build step on Node 22.18 or later. `npm run build` writes `dist/` for the package.

## License

[MIT](LICENSE)
