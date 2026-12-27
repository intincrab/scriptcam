import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { claudeCodeEngine, type DirectUsage, type Session } from '../src/direct-engine.ts';

const fake = path.join(import.meta.dirname, 'fixtures/fake-claude.mjs');

function session(over: Partial<Session> = {}): { s: Session; lines: string[]; order: string[]; usage: DirectUsage } {
  const lines: string[] = [];
  const order: string[] = [];
  const usage: DirectUsage = { requests: 0, inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0 };
  let nudged = false;
  const s: Session = {
    model: 'm',
    effort: 'low',
    system: 'Be brief.',
    tools: [{ name: 'slow', description: 'Waits.', input_schema: { type: 'object' } }],
    first: [{ type: 'text', text: 'Hello' }, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } }],
    maxTurns: 5,
    maxCostUsd: 1,
    usage,
    log: (l) => lines.push(l),
    runTool: async (name, input) => {
      const { n } = input as { n: number };
      order.push(`start ${n}`);
      await new Promise((r) => setTimeout(r, 30));
      order.push(`end ${n}`);
      return { content: [{ type: 'text', text: `${name} ${n}` }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }], isError: false };
    },
    finished: () => order.length === 4,
    nudge: () => (nudged ? undefined : ((nudged = true), 'Go on')),
    ...over,
  };
  return { s, lines, order, usage };
}

test('the Claude Code engine offers only the session tools, one call at a time, and counts usage once', async () => {
  const { s, lines, order, usage } = session();
  await claudeCodeEngine(fake)(s);
  assert.deepEqual(lines, ['Claude: own tools: "", tools: slow, blocks: text image, wrong token: 401', 'Claude: Go on: slow 1+image/png, slow 2+image/png']);
  assert.deepEqual(order, ['start 1', 'end 1', 'start 2', 'end 2']);
  assert.deepEqual(usage, { requests: 4, inputTokens: 20, cacheWriteTokens: 3, cacheReadTokens: 0, outputTokens: 10, costUsd: 0.02 });
});

test('a missing Claude Code says what to do', async () => {
  await assert.rejects(claudeCodeEngine('no-such-claude')(session().s), /can't run no-such-claude: install Claude Code, or use --engine api/);
});
