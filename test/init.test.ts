import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { init } from '../src/init.ts';
import { loadTake } from '../src/record.ts';

const folder = () => mkdtempSync(path.join(tmpdir(), 'scriptcam-init-'));

test('init writes a config and a take that loads, with the URL split into base and path', async () => {
  const dir = folder();
  writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  mkdirSync(path.join(dir, '.git'));
  const result = await init({ dir, url: 'http://localhost:3000/app?tab=1' });
  assert.deepEqual(result.written, ['scriptcam.config.ts', path.join('takes', 'hello.take.ts')]);
  assert.equal(result.gitignore, '.gitignore');
  assert.match(readFileSync(path.join(dir, '.gitignore'), 'utf8'), /^out\/$/m);
  assert.ok(result.install, 'scriptcam is not in package.json yet');
  assert.match(readFileSync(path.join(dir, 'scriptcam.config.ts'), 'utf8'), /baseURL: 'http:\/\/localhost:3000'/);

  // The files import 'scriptcam': point that at the source, as an install would.
  mkdirSync(path.join(dir, 'node_modules', 'scriptcam'), { recursive: true });
  writeFileSync(path.join(dir, 'node_modules', 'scriptcam', 'package.json'), JSON.stringify({ name: 'scriptcam', type: 'module', exports: './index.js' }));
  const source = pathToFileURL(path.resolve(import.meta.dirname, '../src/index.ts')).href;
  writeFileSync(path.join(dir, 'node_modules', 'scriptcam', 'index.js'), `export * from ${JSON.stringify(source)};\n`);
  const take = await loadTake(path.join(dir, result.take));
  assert.equal(take.config.url, '/app?tab=1');
  assert.equal(take.config.baseURL, 'http://localhost:3000');
  assert.equal(typeof take.run, 'function');
});

test('init keeps files that are already there, and adds out/ to .gitignore only once', async () => {
  const dir = folder();
  writeFileSync(path.join(dir, 'scriptcam.config.mjs'), 'export default {};');
  writeFileSync(path.join(dir, '.gitignore'), 'node_modules\nout/\n');
  writeFileSync(path.join(dir, 'package.json'), '{"devDependencies":{"scriptcam":"^0.5.0"}}');
  writeFileSync(path.join(dir, 'playwright.config.ts'), 'export default {};');
  const first = await init({ dir });
  assert.deepEqual(first.written, [path.join('takes', 'hello.take.ts')]);
  assert.deepEqual(first.skipped, ['scriptcam.config.mjs']);
  assert.equal(first.gitignore, undefined);
  assert.equal(first.install, undefined);
  assert.equal(first.playwrightConfig, 'playwright.config.ts');
  const again = await init({ dir });
  assert.deepEqual(again.written, []);
  assert.equal(readFileSync(path.join(dir, '.gitignore'), 'utf8'), 'node_modules\nout/\n');
});

test('init refuses a URL that is not a web page', async () => {
  await assert.rejects(init({ dir: folder(), url: 'localhost:3000' }), /isn't a web page|isn't a URL/);
  await assert.rejects(init({ dir: folder(), url: 'not a url' }), /isn't a URL/);
});
