import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { record } from '../src/record.ts';
import { recordReel } from '../src/reel.ts';

// `scriptcam record x.take.ts` and `scriptcam reel x.reel.ts` both default to out/x.
// Neither may write over the other's video.

const here = path.dirname(fileURLToPath(import.meta.url));
const dirs: string[] = [];
const folder = (file: string): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'scriptcam-out-'));
  dirs.push(dir);
  writeFileSync(path.join(dir, file), '{}');
  writeFileSync(path.join(dir, 'video.mp4'), 'the earlier video');
  return dir;
};
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

test("a reel refuses a folder holding a take's recording, and leaves it alone", async () => {
  const dir = folder('track.json');
  await assert.rejects(
    recordReel({ script: path.join(here, 'fixtures/demo.reel.ts'), outDir: dir }),
    /holds a take's recording \(track\.json\)/,
  );
  assert.ok(existsSync(path.join(dir, 'track.json')));
  assert.ok(existsSync(path.join(dir, 'video.mp4')));
});

test("a take refuses a folder holding a reel's video, and leaves it alone", async () => {
  const dir = folder('reel.json');
  await assert.rejects(record({ script: path.join(here, 'fixtures/basic.take.ts'), outDir: dir }), /holds a reel's video \(reel\.json\)/);
  assert.ok(existsSync(path.join(dir, 'reel.json')));
  assert.ok(existsSync(path.join(dir, 'video.mp4')));
});
