import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { BetaContentBlock, BetaMessage, BetaMessageStreamParams, BetaToolResultBlockParam } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { checkSteps, checkTarget, compileTake } from '../src/direct-take.ts';
import { direct, type DirectorClient } from '../src/direct.ts';
import { serveStatic } from '../src/serve.ts';
import type { Track } from '../src/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), 'scriptcam-direct-'));
after(() => rmSync(out, { recursive: true, force: true }));

test('compileTake writes safe Playwright calls with readable pacing', () => {
  const { code, actions, passwords } = compileTake({
    url: 'https://app.example.com/inbox?tab=all',
    goal: 'Show the inbox\n// and more',
    viewport: { width: 1000, height: 700 },
    steps: [
      { do: 'mark', text: 'Inbox' },
      { do: 'fill', target: { by: 'placeholder', value: 'Search' }, value: 'it\'s "quoted"\n' },
      { do: 'fill', target: { by: 'label', value: 'Password' }, value: 'hunter2' },
      { do: 'click', target: { by: 'role', value: 'button', name: 'Go', exact: true } },
      { do: 'goto', value: '/settings' },
      { do: 'goto', value: 'https://docs.example.com/x' },
      { do: 'callout', target: { by: 'css', value: '#total' }, text: 'The total' },
      { do: 'press', value: 'Enter' },
    ],
  });
  assert.equal(actions, 6);
  assert.equal(passwords, 1);
  assert.match(code, /^import \{ defineTake \} from "scriptcam";/);
  assert.match(code, /\/\/ Written by `scriptcam direct` for: Show the inbox \/\/ and more\n/);
  assert.match(code, /\{ baseURL: "https:\/\/app\.example\.com", url: "\/inbox\?tab=all", look: \{"speedUpIdle":[^)]*, viewport: \{"width":1000,"height":700\} \}/);
  assert.ok(code.includes('page.getByPlaceholder("Search").pressSequentially("it\'s \\"quoted\\"\\n", { delay: 80 })'));
  assert.ok(code.includes("page.getByLabel(\"Password\").fill(process.env.TAKE_PASSWORD ?? '')"));
  assert.ok(!code.includes('hunter2'));
  assert.ok(code.includes('page.getByRole("button", { name: "Go", exact: true }).click()'));
  assert.ok(code.includes('page.goto("/settings")'));
  assert.ok(code.includes('page.goto("https://docs.example.com/x")'));
  assert.ok(code.includes('await callout(page.locator("#total"), "The total");'));
  assert.ok(code.includes('page.keyboard.press("Enter")'));
  assert.match(code, /async \(\{ page, mark, pause, settle, callout \}\) =>/);
  // Every action settles before its result is held.
  assert.equal(code.match(/await settle\(\);\n +await pause\(/g)?.length, 6);
});

test('steps and targets from the model are checked before anything runs', () => {
  assert.throws(() => checkTarget({ by: 'role', value: 'button); process.exit(1' }), /ARIA role/);
  assert.throws(() => checkTarget({ by: 'label', value: 'x', name: 'y' }), /only goes with by "role"/);
  assert.throws(() => checkTarget({ by: 'xpath', value: '//a' }), /by must be one of/);
  assert.throws(() => checkSteps([{ do: 'say', text: 'Hi' }], false), /narration is off/);
  assert.deepEqual(checkSteps([{ do: 'say', text: 'Hi' }], true), [{ do: 'say', text: 'Hi' }]);
  assert.throws(() => checkSteps([{ do: 'click' }], false), /needs a target/);
  assert.throws(() => checkSteps([{ do: 'click', target: { by: 'text', value: 'a' }, code: 'x' }], false), /unknown field code/);
  assert.throws(() => checkSteps([], false), /non-empty/);
  assert.throws(() => checkSteps([{ do: 'upload', target: { by: 'label', value: 'File' }, value: '../../.ssh/id_rsa' }], false), /not a path/);
  assert.throws(() => checkSteps([{ do: 'drag', target: { by: 'text', value: 'a' } }], false), /needs "to", or amount/);
});

test('compileTake repeats what the rehearsal learned', () => {
  const button = { by: 'role', value: 'button', name: 'Report' } as const;
  const { code } = compileTake({
    url: 'https://app.example.com/',
    goal: 'g',
    hide: ['#key'],
    steps: [
      { do: 'fill', target: { by: 'label', value: 'Name' }, value: 'New' },
      { do: 'fill', target: { by: 'label', value: 'Due' }, value: '2026-03-01' },
      { do: 'click', target: button },
      { do: 'click', target: { by: 'text', value: 'Publish', frame: '#editor' }, dialog: 'accept' },
      { do: 'close_tab' },
      { do: 'drag', target: { by: 'text', value: 'Card' }, to: { by: 'role', value: 'region', name: 'Done' } },
      { do: 'upload', target: { by: 'label', value: 'File' }, value: 'people.csv', text: 'name\nAda' },
    ],
    facts: [{ replaces: true, reads: 0 }, { whole: true }, { opensTab: true, nth: 1, reads: 80 }, {}, {}, {}, {}],
  });
  assert.match(code, /look: \{"speedUpIdle":\{"minIdle":3400,"keepAfter":2600\}\}/);
  assert.match(code, /redact: \["#key"\], redactStyle: "block"/);
  assert.match(code, /getByLabel\("Name"\)\.selectText\(\);\n +await page\.getByLabel\("Name"\)\.pressSequentially\("New"/);
  assert.match(code, /getByLabel\("Due"\)\.fill\("2026-03-01"\)/);
  assert.match(code, /const \[tab2\] = await Promise\.all\(\[context\.waitForEvent\('page'\), page\.getByRole\("button", \{ name: "Report" \}\)\.nth\(1\)\.click\(\)\]\);/);
  assert.match(code, /tab2\.once\('dialog', \(d\) => void d\.accept\(\)\);\n +await tab2\.frameLocator\("#editor"\)\.getByText\("Publish"\)\.click\(\)/);
  assert.match(code, /await tab2\.close\(\);[\s\S]*await drag\(page\.getByText\("Card"\), page\.getByRole\("region", \{ name: "Done" \}\)\)/);
  assert.match(code, /setInputFiles\(\{ name: "people\.csv", mimeType: "text\/csv", buffer: Buffer\.from\("name\\nAda"\) \}\)/);
});

type Turn = (params: BetaMessageStreamParams) => BetaContentBlock[];

/** A stand-in for the Claude API that plays a fixed conversation and records each request. */
function scripted(turns: Turn[]): DirectorClient & { requests: BetaMessageStreamParams[] } {
  const requests: BetaMessageStreamParams[] = [];
  return {
    requests,
    stream(params) {
      // The messages array grows after this call; keep it as it was sent.
      requests.push(structuredClone(params));
      const turn = turns[requests.length - 1];
      if (!turn) throw new Error(`no scripted turn ${requests.length}`);
      const content = turn(params);
      const msg = {
        id: `msg_${requests.length}`,
        type: 'message',
        role: 'assistant',
        model: params.model,
        content,
        stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
        stop_details: null,
        stop_sequence: null,
        usage: { input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 500, cache_read_input_tokens: 2000 },
      } as unknown as BetaMessage;
      return { finalMessage: async () => msg };
    },
  };
}

let calls = 0;
const use = (name: string, input: Record<string, unknown>) => [{ type: 'tool_use', id: `toolu_${++calls}`, name, input } as unknown as BetaContentBlock];

/** The tool results the model got back last turn. */
function results(params: BetaMessageStreamParams): BetaToolResultBlockParam[] {
  const last = params.messages.at(-1)!;
  assert.equal(last.role, 'user');
  return (last.content as BetaToolResultBlockParam[]).filter((b) => b.type === 'tool_result');
}

const text = (r: BetaToolResultBlockParam) =>
  typeof r.content === 'string' ? r.content : (r.content ?? []).map((b) => (b.type === 'text' ? b.text : `[${b.type}]`)).join('\n');

const good = [
  { do: 'mark', text: 'Start' },
  { do: 'fill', target: { by: 'placeholder', value: 'Write a note' }, value: 'hello' },
  { do: 'check', target: { by: 'label', value: 'I agree' } },
  { do: 'callout', target: { by: 'role', value: 'button', name: 'Go' }, text: 'Starts it' },
  { do: 'click', target: { by: 'role', value: 'button', name: 'Go' } },
];

const proof = ['I agree'];

test('direct tries, films, reviews and keeps the last good take', { timeout: 120_000 }, async () => {
  const server = await serveStatic(path.join(here, 'fixtures/app'));
  try {
    const client = scripted([
      (p) => {
        const first = p.messages[0]!.content as { type: string; text?: string }[];
        assert.match(first[0]!.text!, /Goal for the video: Agree and press Go/);
        assert.match(first[0]!.text!, /<page>[\s\S]*Write a note[\s\S]*<\/page>/);
        return use('try', { steps: [{ do: 'fill', target: { by: 'placeholder', value: 'Write a note' }, value: 'hello' }, { do: 'goto', value: 'https://evil.example/' }, { do: 'press', value: 'Tab' }] });
      },
      (p) => {
        const [r] = results(p);
        assert.equal(r!.is_error, true);
        assert.match(text(r!), /^1\. fill placeholder "Write a note" "hello": ok\nStopped\. Step 2 \(goto "https:\/\/evil\.example\/"\): .*outside the app/);
        assert.match(text(r!), /Write a note": hello/);
        return use('try', { steps: [{ do: 'click', target: { by: 'css', value: 'p' } }] });
      },
      (p) => {
        const [r] = results(p);
        assert.equal(r!.is_error, true);
        assert.match(text(r!), /3 elements match css "p": nth 0 .*Add exact, a name, or nth/);
        return use('film', { steps: [{ do: 'say', text: 'Hello' }], proof });
      },
      (p) => {
        assert.match(text(results(p)[0]!), /narration is off/);
        return use('film', { steps: [...good, { do: 'click', target: { by: 'text', value: 'Nowhere' } }], proof });
      },
      (p) => {
        assert.match(text(results(p)[0]!), /The rehearsal stopped, so nothing was filmed\. Step 6 \(click text "Nowhere"\): nothing matches/);
        return use('film', { steps: good, proof: ['All sent'] });
      },
      (p) => {
        assert.match(text(results(p)[0]!), /nothing was filmed: "All sent" is not on the page/);
        return use('film', { steps: good, proof });
      },
      (p) => {
        const [r] = results(p);
        assert.ok(!r!.is_error, text(r!));
        // The rehearsals above didn't use up a film.
        assert.match(text(r!), /Filmed \(1 of 3\): every step ran and the proof is on the last screen/);
        assert.match(text(r!), /Click "Go"/);
        assert.match(text(r!), /\[image\]$/);
        return use('done', { summary: 'Agreeing and pressing Go.' });
      },
    ]);
    const outDir = path.join(out, 'take');
    const result = await direct({ goal: 'Agree and press Go', url: `${server.url}/`, outDir, viewport: { width: 960, height: 600 }, client });

    assert.equal(result.approved, true);
    assert.equal(result.stopped, undefined);
    assert.equal(result.rounds, 1);
    assert.equal(result.summary, 'Agreeing and pressing Go.');
    const take = readFileSync(result.take, 'utf8');
    assert.match(take, /^import \{ defineTake \} from "scriptcam";/);
    assert.ok(take.includes('page.getByRole("button", { name: "Go" }).click()'));
    assert.ok(result.video && existsSync(result.video));
    const track = JSON.parse(readFileSync(path.join(outDir, 'track.json'), 'utf8')) as Track;
    assert.equal(path.resolve(outDir, track.script), result.take);
    assert.ok(track.events.some((e) => e.kind === 'click'));
    assert.deepEqual(readdirSync(outDir).filter((f) => f.endsWith('.film.ts')), []);

    // The trace holds every call and what came back.
    const trace = readFileSync(result.trace, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { kind: string; name?: string; error?: boolean });
    assert.deepEqual(trace.map((e) => e.name ?? e.kind), ['start', 'try', 'try', 'film', 'film', 'film', 'film', 'done', 'end']);
    assert.deepEqual(trace.filter((e) => e.kind === 'tool').map((e) => e.error), [true, true, true, true, true, false, false]);

    // Every request: the default model, adaptive thinking, caching, the refusal fallback, no forced tool.
    assert.equal(client.requests.length, 7);
    for (const r of client.requests) {
      assert.equal(r.model, 'claude-opus-5-6');
      assert.deepEqual(r.thinking, { type: 'adaptive' });
      assert.deepEqual(r.cache_control, { type: 'ephemeral' });
      assert.equal(r.fallbacks, 'default');
      assert.deepEqual(r.betas, ['server-side-fallback-2026-07-01']);
      assert.equal(r.tool_choice, undefined);
      assert.deepEqual(r.tools!.map((t) => ('name' in t ? t.name : '')), ['try', 'film', 'done']);
    }
    assert.deepEqual(
      { ...result.usage, costUsd: Math.round(result.usage.costUsd! * 1e4) / 1e4 },
      { requests: 7, inputTokens: 7000, cacheWriteTokens: 3500, cacheReadTokens: 14000, outputTokens: 1400, costUsd: 0.0763 },
    );
  } finally {
    await server.close();
  }
});

/** An app with a server: a list that grows, a key, a button that asks first, one that deletes, a link away. */
async function notesApp(): Promise<{ url: string; notes: string[]; resets: () => number; deletes: () => number; close(): Promise<void> }> {
  const notes: string[] = ['First'];
  let resets = 0;
  let deletes = 0;
  const server = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/reset') {
      resets++;
      notes.splice(0, notes.length, 'First');
    } else if (req.method === 'POST' && req.url === '/add') notes.push('Second');
    else if (req.method === 'POST' && req.url === '/delete') deletes++;
    else {
      res.writeHead(200, { 'content-type': 'text/html' }).end(`<title>Notes</title><h1>Notes</h1><ul>${notes.map((n) => `<li>${n}</li>`).join('')}</ul>
<p>Token <code id="tok">zq_live_51HxT9bQ2mKfW7Lr0PvC</code></p>
<button onclick="if(confirm('Add it?'))setTimeout(()=>fetch('/add',{method:'POST'}).then(()=>location.reload()),300)">Add note</button>
<div contenteditable role="textbox" aria-label="Memo">Hi <b>Ada</b></div><button onclick="fetch('/delete',{method:'POST'})">Delete everything</button><a href="https://evil.example/">Partner</a>`);
      return;
    }
    res.writeHead(200).end('{}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    notes,
    resets: () => resets,
    deletes: () => deletes,
    close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
}

const button = (name: string) => ({ by: 'role', value: 'button', name });

test('direct puts the data back, hides keys, asks before deleting and stays on the app', { timeout: 120_000 }, async () => {
  const app = await notesApp();
  try {
    const client = scripted([
      (p) => {
        assert.ok(!JSON.stringify(p.messages).includes('51HxT9bQ2mKfW7Lr0PvC'), 'the model never sees the key');
        return use('try', { steps: [{ do: 'click', target: button('Add note') }] });
      },
      (p) => {
        assert.match(text(results(p)[0]!), /the browser asked confirm "Add it\?" and got Cancel; add "dialog":"accept"/);
        assert.match(text(results(p)[0]!), /A key or token is on this page \(#tok\)/);
        return use('try', { steps: [{ do: 'click', target: button('Add note'), dialog: 'accept' }, { do: 'click', target: button('Delete everything') }] });
      },
      (p) => {
        assert.match(text(results(p)[0]!), /1\. click button "Add note": the browser asked confirm "Add it\?" and got OK\nStopped\. .*"Delete everything" looks hard to take back/);
        return use('try', { steps: [{ do: 'type', target: { by: 'role', value: 'textbox', name: 'Memo' }, value: ', call' }, { do: 'type', value: ' me' }, { do: 'click', target: { by: 'role', value: 'link', name: 'Partner' } }] });
      },
      (p) => {
        assert.match(text(results(p)[0]!), /https:\/\/evil\.example is outside the app/);
        assert.match(text(results(p)[0]!), /The editor "Memo" holds: "Hi Ada, call me"/);
        return use('film', { steps: [{ do: 'type', target: { by: 'role', value: 'textbox', name: 'Memo' }, value: ' now' }, { do: 'click', target: button('Add note'), dialog: 'accept' }], proof: ['Second'] });
      },
      (p) => {
        assert.match(text(results(p)[0]!), /Filmed \(1 of 3\): every step ran and the proof is on the last screen/);
        return use('done', { summary: 'Adds a note.' });
      },
    ]);
    const result = await direct({ goal: 'Add a note', url: app.url, outDir: path.join(out, 'notes'), viewport: { width: 960, height: 600 }, client, reset: `${app.url}reset` });
    assert.equal(result.approved, true);
    // Once in the try, once in the rehearsal and once in the film, but only the film's is left.
    assert.deepEqual(app.notes, ['First', 'Second']);
    assert.equal(app.resets(), 3);
    assert.equal(app.deletes(), 0);
    assert.match(readFileSync(result.take, 'utf8'), /redact: \["#tok"\]/);
    assert.match(readFileSync(result.take, 'utf8'), /"Memo" \}\)\.evaluate\(\(el\) => .*\n +await page\.keyboard\.type\(" now", \{ delay: 80 \}\)/);
    assert.ok(!readFileSync(result.trace, 'utf8').includes('51HxT9bQ2mKfW7Lr0PvC'));
  } finally {
    await app.close();
  }
});

test('without a reset, direct says the data was changed, and a run over its budget stops', { timeout: 120_000 }, async () => {
  const app = await notesApp();
  try {
    const add = { do: 'click', target: button('Add note'), dialog: 'accept' };
    const client = scripted([
      () => use('try', { steps: [add] }),
      () => use('film', { steps: [add], proof: ['Second'] }),
      (p) => {
        assert.match(text(results(p)[0]!), /Trying the flow changed the app's data \(POST \/add\) and there is no --reset-data/);
        return use('try', {});
      },
    ]);
    const result = await direct({ goal: 'Add a note', url: app.url, outDir: path.join(out, 'budget'), viewport: { width: 960, height: 600 }, client, maxCostUsd: 0.03 });
    assert.equal(client.requests.length, 3);
    assert.equal(result.approved, false);
    assert.match(result.stopped!, /cost limit of \$0\.03/);
    assert.ok(result.video && existsSync(result.video));
  } finally {
    await app.close();
  }
});

test('direct tries and films uploads, dates, menus, drags, iframes and new tabs', { timeout: 120_000 }, async () => {
  const pages: Record<string, string> = {
    '/': `<title>Kit</title><style>.b{display:inline-block;width:120px;height:50px;background:#ddd;margin:8px}</style>
<label>File <input type="file" onchange="this.files[0].text().then(t=>out.textContent='Got '+this.files[0].name+': '+t)"></label><p id="out"></p>
<label>Due <input type="date" onchange="due.textContent='Due '+this.value"></label><p id="due"></p>
<label>Size <select onchange="chosen.textContent='Size '+this.value"><option>Small</option><option>Large</option></select></label><p id="chosen"></p>
<div class="b" id="card">Card</div><div class="b" id="bin">Shelf</div><p id="moved"></p>
<iframe id="pay" src="/frame" title="Extras" width="300" height="70"></iframe>
<a href="/report" target="_blank">Report</a> <a href="https://evil.example/" target="_blank">Elsewhere</a>
<script>card.onpointerdown=(e)=>{e.preventDefault();onpointerup=(u)=>{onpointerup=null;if(document.elementFromPoint(u.clientX,u.clientY)===bin)moved.textContent='Card shelved'}}</script>`,
    '/frame': `<button onclick="this.textContent='Extra added'">Add extra</button>`,
    '/report': `<title>Report</title><h1>Report ready</h1>`,
  };
  const server = createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(pages[req.url!] ?? ''));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const inTab = [
      { do: 'upload', target: { by: 'label', value: 'File' }, value: 'people.csv', text: 'Ada' },
      { do: 'fill', target: { by: 'label', value: 'Due' }, value: '2027-03-01' },
      { do: 'select', target: { by: 'label', value: 'Size' }, value: 'Large' },
      { do: 'drag', target: { by: 'text', value: 'Card', exact: true }, to: { by: 'text', value: 'Shelf' } },
      { do: 'click', target: { by: 'role', value: 'button', name: 'Add extra', frame: '#pay' } },
    ];
    const open = { do: 'click', target: { by: 'role', value: 'link', name: 'Report' } };
    const client = scripted([
      () => use('try', { steps: inTab }),
      (p) => {
        const t = text(results(p)[0]!);
        for (const s of ['Got people.csv: Ada', 'Due 2027-03-01', 'Size Large', 'Card shelved', 'Extra added', '"frame": "#pay"']) assert.ok(t.includes(s), `${s} is missing from:\n${t}`);
        return use('try', { steps: [{ do: 'click', target: { by: 'role', value: 'link', name: 'Elsewhere' } }] });
      },
      (p) => {
        const t = text(results(p)[0]!);
        assert.match(t, /https:\/\/evil\.example is outside the app/);
        assert.match(t, /Title: Kit/);
        assert.doesNotMatch(t, /This is tab 2/);
        return use('film', { steps: [...inTab, open], proof: ['Report ready'] });
      },
      (p) => {
        assert.match(text(results(p)[0]!), /Filmed \(1 of 3\): every step ran and the proof is on the last screen/);
        return use('done', { summary: 'Everything.' });
      },
    ]);
    const result = await direct({ goal: 'Fill in the kit', url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, outDir: path.join(out, 'kit'), client });
    assert.equal(result.approved, true);
    assert.match(readFileSync(result.take, 'utf8'), /const \[tab2\] = await Promise\.all/);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
