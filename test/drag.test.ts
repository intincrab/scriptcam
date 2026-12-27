import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { record } from '../src/record.ts';

const out = mkdtempSync(path.join(tmpdir(), 'scriptcam-drag-'));
after(() => rmSync(out, { recursive: true, force: true }));

const PAGE = `<!doctype html><style>div{position:absolute;width:120px;height:60px;background:#ccc}</style>
<div id="card" style="left:40px;top:40px">Card</div><div id="done" style="left:500px;top:40px">Done</div>
<div id="native" draggable="true" style="left:40px;top:200px">Native</div><div id="drop" style="left:500px;top:200px">Drop</div>
<p id="out" style="margin-top:320px"></p><button onclick="load()">Load</button>
<script>
const log = (t) => fetch('/log', { method: 'POST', body: t });
let moves = 0;
card.onpointerdown = (e) => { e.preventDefault(); moves = 0; onpointermove = () => moves++; onpointerup = (u) => { onpointermove = onpointerup = null; log('card ' + document.elementFromPoint(u.clientX, u.clientY).id + ' ' + moves + ' ' + Math.round(u.clientX)); }; };
native.ondragstart = (e) => e.dataTransfer.setData('text/plain', 'payload');
drop.ondragover = (e) => e.preventDefault();
drop.ondrop = (e) => log('native ' + e.dataTransfer.getData('text/plain'));
async function load() { document.getElementById('out').textContent = 'Loading'; await fetch('/slow'); document.getElementById('out').textContent = 'Loaded'; }
</script>`;

test('drag() moves in small steps, carries native drags, and settle() waits for loading', { timeout: 60_000 }, async () => {
  const log: string[] = [];
  const server = createServer((req, res) => {
    if (req.url === '/slow') setTimeout(() => res.end('ok'), 1200);
    else if (req.url === '/log') {
      let body = '';
      req.on('data', (d: Buffer) => (body += d.toString()));
      req.on('end', () => {
        log.push(body);
        res.end('ok');
      });
    } else res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const script = path.join(out, 'drag.take.ts');
    writeFileSync(
      script,
      `import { defineTake } from ${JSON.stringify(new URL('../src/index.ts', import.meta.url).href)};
export default defineTake({ url: 'http://127.0.0.1:${(server.address() as AddressInfo).port}/', viewport: { width: 800, height: 500 } }, async ({ page, drag, settle, pause }) => {
  await drag(page.locator('#card'), page.locator('#done'));
  await drag(page.locator('#card'), { dx: 200, dy: 0 });
  await drag(page.locator('#native'), page.locator('#drop'));
  await page.getByRole('button', { name: 'Load' }).click();
  await settle();
  if ((await page.locator('#out').textContent()) !== 'Loaded') throw new Error('settle() returned while it was loading');
  await pause(200);
});
`,
    );
    const result = await record({ script, outDir: path.join(out, 'take'), render: false });
    assert.ok(readFileSync(result.track, 'utf8').length > 0);
    assert.equal(log.length, 3, log.join('; '));
    const [, on, moves] = log[0]!.split(' ');
    assert.equal(on, 'done');
    // A jump would be one or two moves.
    assert.ok(Number(moves) > 15, `only ${moves} moves`);
    assert.equal(log[1]!.split(' ')[3], '300');
    assert.equal(log[2], 'native payload');
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
