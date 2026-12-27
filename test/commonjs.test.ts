import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/config.ts';
import { loadTake } from '../src/record.ts';
import { loadReel } from '../src/reel.ts';

// `npm init` writes "type": "commonjs", which makes Node read .ts and .js files as CommonJS.
function project(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'scriptcam-commonjs-'));
  for (const [name, text] of Object.entries({ 'package.json': '{"type":"commonjs"}', ...files })) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

test('a take, its helpers and the config load in a "type": "commonjs" project', async () => {
  const dir = project({
    'scriptcam.config.ts': "import { fps } from './settings.js';\nexport default { fps };\n",
    'settings.js': '// Not a module:\n// export default 1\nexports.fps = 24;\n',
    'takes/hello.take.ts': "import { url } from './where';\nenum Size { Wide = 1000 }\nexport default { config: { url, viewport: { width: Size.Wide, height: 700 } }, run: async () => {} };\n",
    'takes/where.ts': "export const url: string = '/hello';\n",
  });
  const take = await loadTake(path.join(dir, 'takes/hello.take.ts'));
  assert.equal(take.config.url, '/hello');
  assert.equal(take.config.viewport?.width, 1000);
  assert.equal(take.config.fps, 24);
});

test('a spec, a config on its own and a reel load in a "type": "commonjs" project', async () => {
  const dir = project({
    'tests/a.spec.ts': "import { test } from '@playwright/test';\ntest('signs up', async ({ page }) => { await page.goto('/'); });\n",
    'playwright.config.ts': "export default { use: { baseURL: 'http://127.0.0.1:9' } };\n",
  });
  const take = await loadTake(path.join(dir, 'tests/a.spec.ts'));
  assert.equal(take.title, 'signs up');
  assert.equal(take.config.baseURL, 'http://127.0.0.1:9');
  const other = project({ 'scriptcam.config.js': 'export default { fps: 30 };\n', 'launch.reel.ts': "export default { reel: { clips: ['./a.take.ts'] } };\n" });
  assert.equal((await loadConfig(path.join(other, 'scriptcam.config.js'))).fps, 30);
  assert.equal((await loadReel(path.join(other, 'launch.reel.ts'))).clips.length, 1);
});

test('TypeScript that only strips can\'t run loads in a "type": "module" project too', async () => {
  const dir = project({ 'package.json': '{"type":"module"}', 'a.take.ts': "enum Size { Wide = 1000 }\nexport default { config: { url: '/', viewport: { width: Size.Wide, height: 700 } }, run: async () => {} };\n" });
  assert.equal((await loadTake(path.join(dir, 'a.take.ts'))).config.viewport?.width, 1000);
});
