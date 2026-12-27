// The small web apps the benchmark films: real pages with a server behind them, so
// the scorer can check what happened in the app and not only what the video shows.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type State = { [key: string]: Json };

export interface AppRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: { [key: string]: Json };
}

export interface AppResponse {
  status?: number;
  html?: string;
  json?: Json | object;
  /** Answer after this many ms, like a real server. */
  delay?: number;
  redirect?: string;
}

export interface EvalApp {
  name: string;
  /** The demo data, fresh each time. */
  seed(): State;
  /** Answers a request, changing `db` in place. Undefined is a 404. */
  handle(req: AppRequest, db: State): AppResponse | undefined;
}

/** One request that changed, or tried to change, something. */
export interface Write {
  t: number;
  method: string;
  path: string;
  body: { [key: string]: Json };
  status: number;
}

export interface Ledger {
  /** Every write of the whole run, across resets. */
  writes: Write[];
  resets: number;
  /** The data at the end of the last stretch between resets in which something was written. */
  final: State;
}

export interface RunningApp {
  url: string;
  ledger(): Ledger;
  close(): Promise<void>;
}

/**
 * Serves an app on 127.0.0.1. `POST /__reset` puts the demo data back. The ledger is
 * kept in this process and never served, so an agent can't read how it is scored.
 */
export async function serveApp(app: EvalApp): Promise<RunningApp> {
  let db = app.seed();
  let dirty = false;
  let last: State | undefined;
  const writes: Write[] = [];
  let resets = 0;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const method = req.method ?? 'GET';
      if (method === 'POST' && url.pathname === '/__reset') {
        if (dirty) last = structuredClone(db);
        db = app.seed();
        dirty = false;
        resets++;
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
        return;
      }
      if (url.pathname === '/favicon.ico') {
        res.writeHead(204).end();
        return;
      }
      let body: { [key: string]: Json } = {};
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        if (text) body = JSON.parse(text) as { [key: string]: Json };
      } catch {
        res.writeHead(400).end('Bad JSON');
        return;
      }
      const out = app.handle({ method, path: url.pathname, query: url.searchParams, body }, db) ?? { status: 404, html: '<h1>Page not found</h1>' };
      const status = out.redirect ? 302 : (out.status ?? 200);
      if (method !== 'GET' && method !== 'HEAD') {
        writes.push({ t: Date.now(), method, path: url.pathname, body, status });
        if (status < 400) dirty = true;
      }
      setTimeout(() => {
        if (out.redirect) res.writeHead(302, { location: out.redirect }).end();
        else if (out.html !== undefined) res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(out.html);
        else res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(out.json ?? null));
      }, out.delay ?? 0);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    ledger: () => ({ writes, resets, final: structuredClone(dirty || !last ? db : last) }),
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

export const esc = (s: Json | undefined) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A full page in the shared look. `script` runs at the end of the body, with `api()` and `toast()` ready. */
export function page(title: string, body: string, script = ''): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title><style>
*{box-sizing:border-box}body{margin:0;font:15px/1.5 "Helvetica Neue",Arial,sans-serif;color:#1c2430;background:#f6f7f9}
a{color:#1d4ed8;text-decoration:none}a:hover{text-decoration:underline}
header.top{display:flex;gap:24px;align-items:center;background:#fff;border-bottom:1px solid #dde1e7;padding:14px 28px}header.top b{font-size:17px}
main{max-width:1080px;margin:0 auto;padding:28px}h1{font-size:26px;margin:0 0 18px}h2{font-size:18px;margin:24px 0 10px}
button,.btn{font:inherit;border:1px solid #c5ccd6;background:#fff;border-radius:6px;padding:8px 14px;cursor:pointer;color:inherit}button:hover{background:#f0f2f5}
button.primary{background:#1d4ed8;border-color:#1d4ed8;color:#fff}button.danger{color:#b42318;border-color:#e5b5b0}button:disabled{opacity:.5;cursor:default}
input,select,textarea{font:inherit;border:1px solid #c5ccd6;border-radius:6px;padding:8px 10px;background:#fff;color:inherit}label{display:block;font-weight:600;margin:12px 0 4px}
.card{background:#fff;border:1px solid #dde1e7;border-radius:8px;padding:18px;margin-bottom:14px}.row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.grow{flex:1}.muted{color:#5b6675}.err{color:#b42318}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #dde1e7}th,td{text-align:left;padding:10px 14px;border-bottom:1px solid #e8ebef}th{font-size:13px;color:#5b6675}
.tag{display:inline-block;border-radius:4px;padding:1px 8px;font-size:13px;background:#e8ebef}
dialog{border:1px solid #dde1e7;border-radius:10px;padding:24px;width:460px}dialog::backdrop{background:#1c243066}
#toast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);background:#1c2430;color:#fff;border-radius:8px;padding:12px 20px;display:none}
</style></head><body>${body}<div id="toast" role="status"></div><script>
async function api(method,path,body){const r=await fetch(path,{method,headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined});const j=await r.json().catch(()=>null);if(!r.ok)throw new Error(j&&j.error||'Something went wrong');return j}
function toast(t,ms){const e=document.getElementById('toast');e.textContent=t;e.style.display='block';clearTimeout(e._t);e._t=setTimeout(()=>e.style.display='none',ms||3000)}
const $=s=>document.querySelector(s);const h=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
${script}</script></body></html>`;
}
