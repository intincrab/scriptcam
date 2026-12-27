// Scores finished runs again, after a task or the scorer was corrected. The first score
// stays in result.json; the new one goes beside it, in regrade.json.
// Usage: node evals/direct/regrade.ts <label> <split> [task-id...]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import type { Ledger } from './app.ts';
import { grade } from './grade.ts';
import type { RunResult } from './run.ts';
import type { Task } from './task.ts';

const [label, split, ...ids] = process.argv.slice(2);
if (!label || !split) throw new Error('Usage: node evals/direct/regrade.ts <label> <split> [task-id...]');
const { tasks } = (await import(path.join(import.meta.dirname, `tasks-${split}.ts`))) as { tasks: Task[] };
const root = path.join(homedir(), '.cache', 'demo-video-runs', label);
const queue = readdirSync(root)
  .map((d) => path.join(root, d))
  .filter((d) => existsSync(path.join(d, 'result.json')))
  .map((dir) => ({ dir, run: JSON.parse(readFileSync(path.join(dir, 'result.json'), 'utf8')) as RunResult }))
  .filter(({ run }) => !ids.length || ids.includes(run.task));

await Promise.all(
  Array.from({ length: 3 }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const { dir, run } = job;
      const task = tasks.find((t) => t.id === run.task)!;
      const video = [path.join(dir, 'work', 'video.mp4'), path.join(dir, 'out', 'video.mp4')].find((f) => existsSync(f));
      const g = await grade(task, video, JSON.parse(readFileSync(path.join(dir, 'ledger.json'), 'utf8')) as Ledger);
      await writeFile(path.join(dir, 'regrade.json'), JSON.stringify(g, null, 2));
      console.log(`${run.task} ${run.arm} #${run.trial}: ${run.grade.pass ? 'pass' : 'fail'} → ${g.pass ? 'pass' : `fail (${g.problems.join('; ')})`}`);
    }
  }),
);
