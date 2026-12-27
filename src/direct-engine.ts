import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type {
  BetaImageBlockParam,
  BetaMessage,
  BetaMessageParam,
  BetaMessageStreamParams,
  BetaTextBlockParam,
  BetaTool,
  BetaToolResultBlockParam,
  BetaToolUseBlock,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { VERSION } from './version.ts';

export type Block = BetaTextBlockParam | BetaImageBlockParam;
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface DirectUsage {
  requests: number;
  inputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  /** About what the requests cost in US dollars, at list prices; absent for a model scriptcam has no price for. */
  costUsd?: number;
}

export interface ToolReply {
  content: Block[];
  isError: boolean;
}

/** What an engine drives: the harness side of a run, with no idea of who calls the model. */
export interface Session {
  model: string;
  effort: Effort;
  system: string;
  tools: BetaTool[];
  /** The opening message. */
  first: Block[];
  /** Model turns the run may take. */
  maxTurns: number;
  /** Where to stop spending, US dollars. The API engine leaves it to `finished`. */
  maxCostUsd: number;
  usage: DirectUsage;
  log: (line: string) => void;
  runTool(name: string, input: unknown): Promise<ToolReply>;
  /** True once the run is over. */
  finished(): boolean;
  /** What to say when the model stops without finishing, or undefined to let it stop. */
  nudge(): string | undefined;
}

/** Runs a session to its end: sends the model what the session says, and hands its tool calls back. */
export type Engine = (session: Session) => Promise<void>;

/**
 * What the API engine needs: one streamed request at a time. The SDK's
 * `client.beta.messages` fits; tests pass a scripted stand-in.
 */
export interface DirectorClient {
  stream(params: BetaMessageStreamParams): { finalMessage(): Promise<BetaMessage> };
}

/** Models that take the server-side refusal fallback. */
const FALLBACK_MODELS = new Set(['claude-opus-5-6', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-6', 'claude-sonnet-5-5']);

/** Talks to the Claude API itself, one request per turn. */
export function apiEngine(client: DirectorClient): Engine {
  return async (s) => {
    const messages: BetaMessageParam[] = [{ role: 'user', content: s.first }];
    for (let turn = 0; turn < s.maxTurns && !s.finished(); turn++) {
      const msg = await client
        .stream({
          model: s.model,
          max_tokens: 32_000,
          system: s.system,
          tools: s.tools,
          messages,
          thinking: { type: 'adaptive' },
          output_config: { effort: s.effort },
          // Caches the conversation so far: each turn re-sends it.
          cache_control: { type: 'ephemeral' },
          ...(FALLBACK_MODELS.has(s.model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        })
        .finalMessage();
      const u = msg.usage;
      s.usage.requests++;
      s.usage.inputTokens += u.input_tokens;
      s.usage.cacheWriteTokens += u.cache_creation_input_tokens ?? 0;
      s.usage.cacheReadTokens += u.cache_read_input_tokens ?? 0;
      s.usage.outputTokens += u.output_tokens;
      if (msg.stop_reason === 'refusal') {
        throw new Error(`Claude declined to go on${msg.stop_details?.explanation ? `: ${msg.stop_details.explanation}` : ''}`);
      }
      if (msg.stop_reason === 'max_tokens') throw new Error('the reply ran past its length limit; try a narrower goal');
      messages.push({ role: 'assistant', content: msg.content });
      for (const block of msg.content) if (block.type === 'text' && block.text.trim()) s.log(`Claude: ${block.text.trim()}`);
      const calls = msg.content.filter((b): b is BetaToolUseBlock => b.type === 'tool_use');
      if (calls.length === 0) {
        if (msg.stop_reason === 'pause_turn') continue;
        const nudge = s.nudge();
        if (!nudge) break;
        messages.push({ role: 'user', content: nudge });
        continue;
      }
      const results: BetaToolResultBlockParam[] = [];
      // One at a time: they act on the same page.
      for (const call of calls) {
        const r = await s.runTool(call.name, call.input);
        results.push({ type: 'tool_result', tool_use_id: call.id, content: r.content, ...(r.isError ? { is_error: true } : {}) });
      }
      messages.push({ role: 'user', content: results });
    }
  };
}

const MCP_NAME = 'scriptcam';

interface RpcRequest {
  id?: string | number;
  method: string;
  params?: { protocolVersion?: string; name?: string; arguments?: unknown };
}

/** Offers the session's tools over MCP on 127.0.0.1, to whoever holds the token. */
async function serveTools(s: Session): Promise<{ url: string; token: string; close(): Promise<void> }> {
  const token = randomBytes(24).toString('hex');
  // Calls may arrive side by side, but they act on the same page.
  let queue: Promise<unknown> = Promise.resolve();
  const answer = async (rpc: RpcRequest): Promise<object | undefined> => {
    switch (rpc.method) {
      case 'initialize':
        return { protocolVersion: rpc.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: MCP_NAME, version: VERSION } };
      case 'ping':
        return {};
      case 'tools/list':
        return { tools: s.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema })) };
      case 'tools/call': {
        const call = queue.then(() => s.runTool(rpc.params?.name ?? '', rpc.params?.arguments ?? {}));
        queue = call.catch(() => {});
        const r = await call;
        return {
          content: r.content.map((b) => (b.type === 'text' ? { type: 'text', text: b.text } : { type: 'image', ...(b.source.type === 'base64' ? { data: b.source.data, mimeType: b.source.media_type } : {}) })),
          ...(r.isError ? { isError: true } : {}),
        };
      }
      default:
        return undefined;
    }
  };
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    if (req.headers.authorization !== `Bearer ${token}`) return void res.writeHead(401).end();
    if (req.method !== 'POST') return void res.writeHead(405).end();
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const rpc = JSON.parse(Buffer.concat(chunks).toString('utf8')) as RpcRequest;
    // A notification has no id and gets no answer.
    if (rpc.id === undefined) return void res.writeHead(202).end();
    const reply = (body: object) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, ...body }));
    try {
      const result = await answer(rpc);
      reply(result ? { result } : { error: { code: -32601, message: `no method ${rpc.method}` } });
    } catch (err) {
      reply({ error: { code: -32603, message: err instanceof Error ? err.message : String(err) } });
    }
  };
  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    });
  });
  server.requestTimeout = 0;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    token,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

interface StreamLine {
  type: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  errors?: string[];
  num_turns?: number;
  total_cost_usd?: number;
  modelUsage?: Record<string, { inputTokens: number; outputTokens: number; cacheReadInputTokens: number; cacheCreationInputTokens: number }>;
  message?: { content?: { type: string; text?: string }[] };
}

/**
 * Runs the session through the Claude Code installed on this computer, signed in as it
 * is, so no API key is needed. Claude Code calls the model; it gets the session's tools
 * and none of its own, and none of the person's settings, skills or MCP servers.
 */
export function claudeCodeEngine(command = 'claude'): Engine {
  return async (s) => {
    const tools = await serveTools(s);
    const dir = await mkdtemp(path.join(tmpdir(), 'scriptcam-direct-'));
    try {
      const config = path.join(dir, 'mcp.json');
      await writeFile(config, JSON.stringify({ mcpServers: { [MCP_NAME]: { type: 'http', url: tools.url, headers: { Authorization: `Bearer ${tools.token}` } } } }), { mode: 0o600 });
      const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', s.model, '--effort', s.effort];
      args.push('--system-prompt', s.system, '--tools', '', '--strict-mcp-config', '--mcp-config', config, '--allowedTools', `mcp__${MCP_NAME}`);
      args.push('--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--max-turns', String(s.maxTurns), '--max-budget-usd', String(s.maxCostUsd));
      const child = spawn(command, args, {
        cwd: dir,
        stdio: ['pipe', 'pipe', 'pipe'],
        // Filming takes minutes, and every tool should be there from the start.
        env: { ...process.env, MCP_TOOL_TIMEOUT: '900000', ENABLE_TOOL_SEARCH: 'false' },
      });
      let stderr = '';
      child.stderr.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-2000)));
      child.stdin.on('error', () => {});
      const closed = once(child, 'close') as Promise<[number | null]>;
      closed.catch(() => {});
      const send = (content: Block[] | string) => child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`);
      send(s.first);
      let failure: string | undefined;
      let ended = false;
      for await (const line of createInterface({ input: child.stdout })) {
        let m: StreamLine;
        try {
          m = JSON.parse(line) as StreamLine;
        } catch {
          continue;
        }
        if (m.type === 'assistant') {
          for (const b of m.message?.content ?? []) if (b.type === 'text' && b.text?.trim()) s.log(`Claude: ${b.text.trim()}`);
        }
        if (m.type !== 'result') continue;
        // Cost and usage by model count from the start of the conversation.
        const all = Object.values(m.modelUsage ?? {});
        const sum = (f: (u: (typeof all)[number]) => number) => all.reduce((n, u) => n + f(u), 0);
        s.usage.requests += m.num_turns ?? 0;
        s.usage.inputTokens = sum((u) => u.inputTokens);
        s.usage.outputTokens = sum((u) => u.outputTokens);
        s.usage.cacheReadTokens = sum((u) => u.cacheReadInputTokens);
        s.usage.cacheWriteTokens = sum((u) => u.cacheCreationInputTokens);
        if (m.total_cost_usd !== undefined) s.usage.costUsd = m.total_cost_usd;
        if (m.is_error && !s.finished()) failure = m.errors?.join('; ') || m.result || m.subtype || 'Claude Code stopped with an error';
        const nudge = failure || s.finished() ? undefined : s.nudge();
        if (nudge) send(nudge);
        else {
          ended = true;
          child.stdin.end();
        }
      }
      const [code] = await closed;
      if (failure) throw new Error(failure);
      if (!ended) throw new Error(`Claude Code stopped early (exit code ${code})${stderr.trim() ? `: ${stderr.trim()}` : ''}`);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`can't run ${command}: install Claude Code, or use --engine api`);
      throw err;
    } finally {
      await tools.close();
      await rm(dir, { recursive: true, force: true });
    }
  };
}
