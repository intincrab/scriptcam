import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { findConfig, loadConfig, mergeConfig, reloadModules } from '../src/config.ts';
import { loadTake } from '../src/record.ts';

const project = () => {
  const root = mkdtempSync(path.join(tmpdir(), 'scriptcam-config-'));
  writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  mkdirSync(path.join(root, 'scriptcam', 'more'), { recursive: true });
  return root;
};
const take = (dir: string, config: string) => {
  const file = path.join(dir, 'x.take.ts');
  writeFileSync(file, `export default { config: ${config}, run: async () => {} };\n`);
  return file;
};

test('the nearest config at or above the take is found, up to the project root', () => {
  const root = project();
  assert.equal(findConfig(path.join(root, 'scriptcam', 'more')), undefined);
  writeFileSync(path.join(root, 'scriptcam.config.ts'), 'export default {};');
  assert.equal(findConfig(path.join(root, 'scriptcam', 'more')), path.join(root, 'scriptcam.config.ts'));
  writeFileSync(path.join(root, 'scriptcam', 'scriptcam.config.mjs'), 'export default {};');
  assert.equal(findConfig(path.join(root, 'scriptcam', 'more')), path.join(root, 'scriptcam', 'scriptcam.config.mjs'));
});

test('the search stops at a package.json, so a parent folder\'s config is not used', () => {
  const outer = project();
  writeFileSync(path.join(outer, 'scriptcam.config.ts'), 'export default {};');
  const inner = path.join(outer, 'packages', 'app');
  mkdirSync(inner, { recursive: true });
  writeFileSync(path.join(inner, 'package.json'), '{}');
  assert.equal(findConfig(inner), undefined);
});

test('paths in the config are resolved from its own folder', async () => {
  const root = project();
  const file = path.join(root, 'scriptcam.config.ts');
  writeFileSync(file, "export default { storageState: 'auth.json', serve: 'site', look: { background: 'bg.png' }, fps: 30 };");
  const c = await loadConfig(file);
  assert.equal(c.storageState, path.join(root, 'auth.json'));
  assert.equal(c.serve, path.join(root, 'site'));
  assert.equal(c.look?.background, path.join(root, 'bg.png'));
  assert.equal(c.fps, 30);
});

test('a bad config says what is wrong', async () => {
  const root = project();
  const file = path.join(root, 'scriptcam.config.ts');
  writeFileSync(file, "export default { fps: 1000 };");
  await assert.rejects(loadConfig(file), /fps must be a number between 1 and 240/);
  writeFileSync(path.join(root, 'a.config.ts'), "export default { url: '/x' };");
  await assert.rejects(loadConfig(path.join(root, 'a.config.ts')), /url belongs in each take/);
  writeFileSync(path.join(root, 'b.config.ts'), 'export default 3;');
  await assert.rejects(loadConfig(path.join(root, 'b.config.ts')), /must `export default defineConfig/);
});

test("a take's settings win, redactions join, and look and voice merge key by key", () => {
  const merged = mergeConfig(
    { viewport: { width: 1440, height: 900 }, slowMo: 200, redact: ['.email', '.key'], look: { background: '#000', zoom: 1.5 }, voice: { voice: 'Samantha' } },
    { slowMo: 500, redact: ['.key', '.phone'], look: { zoom: 2 } },
  );
  assert.deepEqual(merged.viewport, { width: 1440, height: 900 });
  assert.equal(merged.slowMo, 500);
  assert.deepEqual(merged.redact, ['.email', '.key', '.phone'], 'a take never drops a shared redaction');
  assert.deepEqual(merged.look, { background: '#000', zoom: 2 });
  assert.deepEqual(merged.voice, { voice: 'Samantha' });
});

test('a take with its own base URL is not served the shared folder', () => {
  assert.equal(mergeConfig({ serve: '/site' }, { baseURL: 'http://localhost:3000' }).serve, undefined);
  assert.equal(mergeConfig({ serve: '/site' }, {}).serve, '/site');
});

test('loadTake applies the project config, and can skip it', async () => {
  const root = project();
  writeFileSync(path.join(root, 'scriptcam.config.ts'), "export default { slowMo: 111, redact: ['.secret'] };");
  const file = take(path.join(root, 'scriptcam'), "{ redact: ['.mine'] }");
  const t = await loadTake(file);
  assert.equal(t.config.slowMo, 111);
  assert.deepEqual(t.config.redact, ['.secret', '.mine']);
  assert.equal(typeof t.run, 'function');
  const own = await loadTake(file, { shared: false });
  assert.deepEqual(own.config, { redact: ['.mine'] });
});

test('after reloadModules, a changed take is read again', async () => {
  const root = project();
  const file = take(root, '{ slowMo: 1 }');
  assert.equal((await loadTake(file)).config.slowMo, 1);
  take(root, '{ slowMo: 2 }');
  assert.equal((await loadTake(file)).config.slowMo, 1, 'imports are cached until asked to reload');
  reloadModules();
  assert.equal((await loadTake(file)).config.slowMo, 2);
});
