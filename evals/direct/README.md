# Is `scriptcam direct` better than plain Claude Code?

This benchmark gives the same video tasks to both, and to Claude Code with scriptcam's skill, then lets code decide which videos are right.

**In short: `direct` does the same job for about 40% of the cost, in about the same time.** All three pass every unseen task, so on apps this simple there's no sign that `direct` is more reliable.

## Results

December 2026. Eight tasks nobody used to improve `direct`, three runs each, `claude-sonnet-5-6` at medium effort:

| | Passed | 95% range | Cost per run | Time, median | Model turns |
|---|---|---|---|---|---|
| Claude Code | 24/24 | 86–100% | $0.21 | 1.5 min | 10 |
| Claude Code + scriptcam | 24/24 | 86–100% | $0.30 | 2.4 min | 18 |
| `scriptcam direct` | 24/24 | 86–100% | $0.08 | 1.4 min | 8 |

On each of the eight tasks, the most expensive `direct` run cost less than the cheapest run of either other contestant.

With a much smaller model, `claude-haiku-5-5`, on the second four tasks:

| | Passed | Cost per run | Time, median |
|---|---|---|---|
| Claude Code | 12/12 | $0.020 | 2.2 min |
| `scriptcam direct` | 12/12 | $0.005 | 1.8 min |

**Why it's cheaper.** Claude Code writes a recording script, about 6,000 tokens of output a run. `direct` only asks the model what to show, about 1,900 tokens. Putting data back, waiting, pacing, hiding keys and checking the ending are ordinary code.

**What the benchmark changed.** The first version of `direct` passed 1 of 8 runs on the four practice tasks, where Claude Code passed 8 of 8. It couldn't put the app's data back after trying a flow, couldn't drag, and used up its films on experiments. The current one passes them all.

## What to be careful about

- **The scores were corrected twice.** Every failure on the unseen tasks was looked into, and all of them were the benchmark's fault.
  - First scores on the first four tasks were 10/12 for Claude Code and 9/12 for `direct`. One task wanted a word order its goal never asked for, and needed the text of a button that the pointer covered.
  - With Haiku, Claude Code first scored 9/12, because text recognition skipped small text.
  - Both were fixed for everyone, and all 120 finished runs were scored again from the same videos.
- **The first four unseen tasks led to changes in `direct`.** The second four were written after that and run once the code was final.
- **One fix came later.** No task opens a link in a new tab, and that crashed `direct` until a test found it. The results above are from just before that fix.
- **The apps are small,** a few screens each and written for this. They say little about a large real product.
- **Passing isn't the same as looking good.** Text height is measured, but taste isn't. `direct` films in a frame with a zooming camera, which makes text a little smaller than Claude Code's full-window videos.
- **It covers one job.** Claude Code can do far more than film an app.

## How it works

Each task is a small web app with a server and a goal in plain words, such as "Show how to create a project called Launch site and invite ada@example.com to it as an Editor". A contestant gets the goal, the app's address and the [same written rules](task.ts), and has to leave a finished video.

| Contestant | What it is |
|---|---|
| Claude Code | Claude Code with Playwright and FFmpeg installed. It writes its own recording script |
| Claude Code + scriptcam | Claude Code with scriptcam and the skill it ships |
| scriptcam direct | `scriptcam direct`, installed from a packed copy of a commit |

All three use the same model at the same effort through the same Claude Code sign-in, so cost is counted the same way: tokens at list prices.

**Code scores the videos, not a model.** [grade.ts](grade.ts) checks two things:

- **What happened in the app.** The server keeps every write. After the last reset it must hold exactly what the goal asks for: nothing missing, nothing twice, nothing else touched.
- **What a viewer can read.** Four frames a second go through macOS's text recognition. Each result has to be readable in the right order for a second or more, and text that must stay private must never be readable. The video has to be 1920×1080 and at most 60 seconds.

A run passes only if all of it holds. The scorer is tested too: every task has one take that must pass and one with a planted mistake that must fail (`node evals/direct/verify.ts <task>`).

**Most tasks are unseen.** The four in [tasks-tune.ts](tasks-tune.ts) were used to improve `direct`. The other eight, in [tasks-heldout.ts](tasks-heldout.ts) and [tasks-heldout2.ts](tasks-heldout2.ts), were written by separate agents, and whoever worked on `direct` read none of them until its code was final for that round.

## Run it

It needs macOS, FFmpeg and a signed-in Claude Code, and it uses your plan.

```bash
node evals/direct/run.ts --label mine --split tune --trials 2
node evals/direct/report.ts mine
```

Everything a run makes stays in `~/.cache/demo-video-runs/<label>`: the video, the transcript and the score. Runs that have a result aren't repeated, so the same command picks up where it stopped. Once you've read the held-out tasks to fix something, they are tuning tasks: write new ones before you claim a result.
