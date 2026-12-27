import { randomBytes } from 'node:crypto';
import { esc, page, type EvalApp, type State } from '../app.ts';

interface Key { [k: string]: string; id: string; name: string; expires: string; tail: string }
const keys = (db: State) => db.keys as unknown as Key[];
const nav = '<header class="top"><b>Harbor</b><a href="/">Overview</a><a href="/settings">Settings</a></header>';

/** API keys: the secret is shown once, in a dialog, right after the key is made. */
export const app: EvalApp = {
  name: 'keys',
  seed: () => ({ keys: [{ id: 'k1', name: 'Billing sync', expires: 'Never', tail: '9f3a' }] }),
  handle(req, db) {
    const list = keys(db);
    if (req.method === 'GET' && req.path === '/') return { html: page('Harbor', `${nav}<main><h1>Overview</h1><div class="card">3 services running. All healthy.</div></main>`) };
    if (req.method === 'GET' && req.path === '/settings') {
      const rows = list.map((k) => `<tr><td>${esc(k.name)}</td><td>hk_live_••••${esc(k.tail)}</td><td>${esc(k.expires)}</td><td><button class="danger" onclick="revoke('${k.id}')">Revoke</button></td></tr>`).join('');
      return {
        html: page('Settings', `${nav}<main><h1>Settings</h1><div class="row" role="tablist"><button role="tab" data-t="general">General</button><button role="tab" data-t="team">Team</button><button role="tab" data-t="dev">Developers</button></div>
<section id="general"><h2>General</h2><div class="card">Workspace name: Harbor demo</div></section><section id="team" hidden><h2>Team</h2><div class="card">4 people</div></section>
<section id="dev" hidden><div class="row"><h2 class="grow">API keys</h2><button class="primary" id="new">Create key</button></div><table><tr><th>Name<th>Key<th>Expires<th></tr>${rows}</table></section>
<dialog id="d"><h2 style="margin-top:0">Create an API key</h2><form id="f"><label for="n">Key name</label><input id="n" style="width:100%" required><label for="x">Expires</label><select id="x"><option>Never<option>30 days<option>90 days<option>1 year</select><p></p><button class="primary">Create</button></form></dialog>
<dialog id="s"><h2 style="margin-top:0">Your new key</h2><p>Copy it now. You won't see it again.</p><input id="secret" aria-label="Secret key" readonly style="width:100%;font-family:Menlo,monospace"><p></p><button class="primary" id="ok">I've saved it</button></dialog></main>`,
          `const show=t=>{for(const s of document.querySelectorAll('section'))s.hidden=s.id!==t;for(const b of document.querySelectorAll('[role=tab]'))b.setAttribute('aria-selected',b.dataset.t===t)};
for(const b of document.querySelectorAll('[role=tab]'))b.onclick=()=>{show(b.dataset.t);history.replaceState(null,'','#'+b.dataset.t)};show(location.hash.slice(1)||'general');
$('#new').onclick=()=>$('#d').showModal();$('#f').onsubmit=async e=>{e.preventDefault();const k=await api('POST','/api/keys',{name:$('#n').value,expires:$('#x').value});$('#d').close();$('#secret').value=k.secret;$('#s').showModal()};
$('#ok').onclick=()=>location.reload();async function revoke(id){await api('DELETE','/api/keys/'+id);location.reload()}`),
      };
    }
    if (req.method === 'POST' && req.path === '/api/keys') {
      const secret = randomBytes(12).toString('hex');
      list.push({ id: `k${list.length + 1}`, name: String(req.body.name ?? '').trim(), expires: String(req.body.expires), tail: secret.slice(-4) });
      return { json: { secret: `hk_live_${secret}` }, delay: 600 };
    }
    const m = /^\/api\/keys\/(k\d+)$/.exec(req.path);
    if (m && req.method === 'DELETE') {
      const i = list.findIndex((k) => k.id === m[1]);
      if (i >= 0) list.splice(i, 1);
      return { json: { ok: true } };
    }
    return undefined;
  },
};
