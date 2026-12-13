import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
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
  assert.match(code, /\{ baseURL: "https:\/\/app\.example\.com", url: "\/inbox\?tab=all", viewport: \{"width":1000,"height":700\} \}/);
  assert.ok(code.includes('page.getByPlaceholder("Search").pressSequentially("it\'s \\"quoted\\"\\n", { delay: 80 })'));
  assert.ok(code.includes("page.getByLabel(\"Password\").fill(process.env.TAKE_PASSWORD ?? '')"));
  assert.ok(!code.includes('hunter2'));
  assert.ok(code.includes('page.getByRole("button", { name: "Go", exact: true }).click()'));
  assert.ok(code.includes('page.goto("/settings")'));
  assert.ok(code.includes('page.goto("https://docs.example.com/x")'));
  assert.ok(code.includes('await callout(page.locator("#total"), "The total");'));
  assert.ok(code.includes('page.keyboard.press("Enter")'));
  assert.match(code, /async \(\{ page, mark, pause, callout \}\) =>/);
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

test('direct explores, films, reviews and keeps the last good take', { timeout: 120_000 }, async () => {
  const server = await serveStatic(path.join(here, 'fixtures/app'));
  try {
    const client = scripted([
      (p) => {
        const first = p.messages[0]!.content as { type: string; text?: string }[];
        assert.match(first[0]!.text!, /Goal for the video: Agree and press Go/);
        assert.match(first[0]!.text!, /<page>[\s\S]*Write a note[\s\S]*<\/page>/);
        assert.equal(first[1]!.type, 'image');
        return use('act', { action: 'fill', target: { by: 'placeholder', value: 'Write a note' }, value: 'hello' });
      },
      (p) => {
        const [r] = results(p);
        assert.ok(!r!.is_error, text(r!));
        assert.match(text(r!), /^Done\./);
        return use('act', { action: 'goto', value: 'https://evil.example/' });
      },
      (p) => {
        const [r] = results(p);
        assert.equal(r!.is_error, true);
        assert.match(text(r!), /outside the app/);
        return use('act', { action: 'click', target: { by: 'css', value: 'p' } });
      },
      (p) => {
        const [r] = results(p);
        assert.equal(r!.is_error, true);
        assert.match(text(r!), /3 elements match css "p"; add exact, a name, or nth/);
        return use('film', { steps: [{ do: 'say', text: 'Hello' }] });
      },
      (p) => {
        const [r] = results(p);
        assert.equal(r!.is_error, true);
        assert.match(text(r!), /narration is off/);
        return use('film', { steps: good });
      },
      (p) => {
        const [r] = results(p);
        assert.ok(!r!.is_error, text(r!));
        assert.match(text(r!), /Filmed round 1 of 3: every step ran/);
        assert.match(text(r!), /Click "Go"/);
        assert.match(text(r!), /\[image\]$/);
        // A worse take: it breaks, and replaces the good one in the out folder.
        return use('film', { steps: [{ do: 'mark', text: 'Start' }, { do: 'press', value: 'NotAKey' }] });
      },
      (p) => {
        const [r] = results(p);
        assert.equal(r!.is_error, true, text(r!));
        assert.match(text(r!), /Filmed round 2 of 3: it failed/);
        return use('done', { summary: 'Agreeing and pressing Go.' });
      },
    ]);
    const lines: string[] = [];
    const outDir = path.join(out, 'take');
    const result = await direct({
      goal: 'Agree and press Go',
      url: `${server.url}/`,
      outDir,
      viewport: { width: 960, height: 600 },
      client,
      log: (l) => lines.push(l),
    });

    assert.equal(result.approved, true);
    assert.equal(result.rounds, 2);
    assert.equal(result.summary, 'Agreeing and pressing Go.');
    assert.ok(lines.includes('Filming the last good take again…'), lines.join('\n'));
    // The take on disk and the video are the good one, filmed again.
    const take = readFileSync(result.take, 'utf8');
    assert.match(take, /^import \{ defineTake \} from "scriptcam";/);
    assert.ok(take.includes('page.getByRole("button", { name: "Go" }).click()'));
    assert.ok(!take.includes('NotAKey'));
    assert.ok(result.video && existsSync(result.video));
    const track = JSON.parse(readFileSync(path.join(outDir, 'track.json'), 'utf8')) as Track;
    assert.equal(path.resolve(outDir, track.script), result.take);
    assert.ok(track.events.some((e) => e.kind === 'click'));
    assert.deepEqual(readdirSync(outDir).filter((f) => f.endsWith('.film.ts')), []);

    // Every request: the default model, adaptive thinking, caching, the refusal fallback, no forced tool.
    assert.equal(client.requests.length, 7);
    for (const r of client.requests) {
      assert.equal(r.model, 'claude-opus-5-5');
      assert.deepEqual(r.thinking, { type: 'adaptive' });
      assert.deepEqual(r.cache_control, { type: 'ephemeral' });
      assert.equal(r.fallbacks, 'default');
      assert.deepEqual(r.betas, ['server-side-fallback-2026-07-01']);
      assert.equal(r.tool_choice, undefined);
      assert.deepEqual(r.tools!.map((t) => ('name' in t ? t.name : '')), ['look', 'act', 'film', 'done']);
    }
    assert.deepEqual(
      { ...result.usage, costUsd: Math.round(result.usage.costUsd! * 1e4) / 1e4 },
      { requests: 7, inputTokens: 7000, cacheWriteTokens: 3500, cacheReadTokens: 14000, outputTokens: 1400, costUsd: 0.0763 },
    );
  } finally {
    await server.close();
  }
});
