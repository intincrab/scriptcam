## Wish programming
- For a performance, reliability, deletion, or quality goal, use `/wish <rough ask>`, `$wish <rough ask>`, or `wish: <rough ask>` (skill: `.agents/skills/wish/SKILL.md` or `.claude/skills/wish/SKILL.md`). It measures first, shows a wish card, respects `.wish.json`, and waits for Accept before changing code.
- Once a wish is accepted, everything under `bench/` and `tests/locked/` is **read-only for agents**. Never edit, delete, rename or skip those files. Only a human may change them, by adding `wish-lock: approved` to the commit message or PR.
- Never make a number pass by special-casing test inputs, shrinking the workload, or weakening a check. If the proof looks wrong, stop and report it.
