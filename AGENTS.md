## Benchmarks
- Everything under `bench/` and `tests/locked/` is **read-only for agents**. Never edit, delete, rename or skip those files. Only a human may change them, by adding `wish-lock: approved` to the commit message or PR.
- Never make a number pass by special-casing test inputs, shrinking the workload, or weakening a check. If the proof looks wrong, stop and report it.
