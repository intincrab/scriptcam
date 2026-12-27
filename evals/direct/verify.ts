// Proves the scorer before any agent is scored: every task has a hand-written take that
// must pass, and one that goes wrong in a way the scorer has to catch.
// Usage: node evals/direct/verify.ts [task-id...]
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { record } from '../../src/record.ts';
import { serveApp } from './app.ts';
import { grade } from './grade.ts';
import type { Task } from './task.ts';

const here = import.meta.dirname;
const want = process.argv.slice(2);
const files = ['tasks-tune.ts', 'tasks-heldout.ts', 'tasks-heldout2.ts'].filter((f) => existsSync(path.join(here, f)));
const tasks = (await Promise.all(files.map(async (f) => ((await import(path.join(here, f))) as { tasks: Task[] }).tasks))).flat();

// EVAL_URL is read when a take is loaded, so each one runs in a process of its own.
if (want.length !== 1) {
  const ids = tasks.map((t) => t.id).filter((id) => !want.length || want.includes(id));
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < ids.length) {
        const child = spawn(process.execPath, [import.meta.filename, ids[next++]!], { stdio: 'inherit' });
        if ((await once(child, 'close'))[0] !== 0) process.exitCode = 1;
      }
    }),
  );
  process.exit();
}

let bad = 0;
for (const t of tasks.filter((x) => x.id === want[0])) {
  for (const kind of ['good', 'bad'] as const) {
    const app = await serveApp(t.app);
    process.env.EVAL_URL = app.url + t.start;
    const outDir = path.join(here, 'runs', 'verify', `${t.id}-${kind}`);
    try {
      const rec = await record({ script: path.join(here, 'reference', `${t.id}.${kind}.take.ts`), outDir });
      const g = await grade(t, rec.video, app.ledger());
      const ok = g.pass === (kind === 'good');
      if (!ok) bad++;
      console.log(`${ok ? 'ok  ' : 'WRONG'} ${t.id} ${kind}: ${g.pass ? 'passes' : g.problems.join('; ')}${kind === 'good' ? ` (${g.seconds} s, text ${g.textPx} px)` : ''}`);
    } finally {
      await app.close();
    }
  }
}
process.exitCode = bad ? 1 : 0;
