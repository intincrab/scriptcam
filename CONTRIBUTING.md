# Contributing to scriptcam

Thanks for helping. Bug reports, small fixes and new examples are all welcome. For a larger change, open an issue first so we can agree on the shape of it before you write the code.

## Setting up

```bash
git clone git@github.com:intincrab/scriptcam.git && cd scriptcam
npm install && npx playwright install chromium
npx scriptcam doctor    # or: node src/cli.ts doctor
```

You need Node 22.18 or later and FFmpeg. The source is TypeScript that Node runs as it is, so there's no build step while you work:

```bash
node src/cli.ts record examples/tasks.take.ts
```

## Checks

```bash
npm run typecheck
node --test --test-concurrency=1 test/<area>.test.ts   # the tests for what you changed
npm test                                               # everything, before a pull request
```

Many tests film real pages in real time and check frame timing, so run test files one at a time on a laptop. CI runs the full suite on Linux and macOS with Node 22.18 and 24.

## Rules for changes

- **One change per commit.** Each commit should build and pass on its own, and its message should say what changed.
- **Add a test** for a fix or a feature. A fix should come with a test that failed before it.
- **Keep the outputs stable.** `track.json` and `scene.json` are read by other renderers. Add fields rather than renaming or removing them, and update the types in `src/types.ts` and the README's reference.
- **Never let private data reach a frame or a file.** Redaction, query-string stripping and typed values never being recorded are deliberate. Changes near them need a test.
- **`bench/` and `tests/locked/` are locked.** Only a maintainer changes them, with `wish-lock: approved` in the commit message.
- **Changing `scriptcam direct`?** Run its [benchmark](evals/direct/README.md) on the practice tasks before and after, and say what changed. Don't read the unseen tasks to improve it.
- **Write the README in plain words.** Say what something does for the person using it, and keep the examples runnable.

## Reporting a bug

Use the bug report form. The output of `npx scriptcam doctor` and of the failing command run with `--json` show most problems straight away. If you can, include the smallest take that shows the problem, or `steps/sheet.jpg`. Leave out anything private.

## Security

If you find a way that redacted or private data could reach a video, a still or a JSON file, don't open a public issue. Email exactlyajay.chauhan@gmail.com instead.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
