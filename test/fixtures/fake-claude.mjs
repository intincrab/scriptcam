#!/usr/bin/env node
// Stands in for Claude Code in the engine's test: it reads the messages it is sent, uses
// the tools it is offered over MCP, and reports usage the way `claude -p` does.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
const { url, headers } = JSON.parse(readFileSync(flag('--mcp-config'), 'utf8')).mcpServers.scriptcam;
let id = 0;
const rpc = async (method, params, extra = {}) => {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers, ...extra }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  return res.ok ? (await res.json()).result : res.status;
};
const out = (o) => console.log(JSON.stringify(o));
const say = (text) => out({ type: 'assistant', message: { content: [{ type: 'text', text }] } });

let turn = 0;
for await (const line of createInterface({ input: process.stdin })) {
  const { message } = JSON.parse(line);
  turn++;
  if (turn === 1) {
    await rpc('initialize', { protocolVersion: '2025-06-18' });
    const { tools } = await rpc('tools/list');
    const denied = await rpc('tools/list', {}, { Authorization: 'Bearer wrong' });
    say(`own tools: ${JSON.stringify(flag('--tools'))}, tools: ${tools.map((t) => t.name).join(' ')}, blocks: ${message.content.map((b) => b.type).join(' ')}, wrong token: ${denied}`);
  } else {
    // Two calls at once must still run one after the other.
    const both = await Promise.all([rpc('tools/call', { name: 'slow', arguments: { n: 1 } }), rpc('tools/call', { name: 'slow', arguments: { n: 2 } })]);
    say(`${message.content}: ${both.map((r) => r.content.map((c) => c.text ?? c.mimeType).join('+')).join(', ')}`);
  }
  out({ type: 'result', subtype: 'success', is_error: false, num_turns: 2, total_cost_usd: 0.01 * turn, modelUsage: { m: { inputTokens: 10 * turn, outputTokens: 5 * turn, cacheReadInputTokens: 0, cacheCreationInputTokens: 3 } } });
}
