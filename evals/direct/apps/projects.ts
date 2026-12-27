import { esc, page, type EvalApp, type State } from '../app.ts';

interface Member { [k: string]: string; email: string; role: string; status: string }
interface Project { [k: string]: string | Member[]; id: string; name: string; template: string; members: Member[] }
const projects = (db: State) => db.projects as unknown as Project[];
const nav = '<header class="top"><b>Pinboard</b><a href="/">Projects</a><a href="/people">People</a></header>';

/** Projects with a share dialog. The role starts at Viewer, and a name can be used once. */
export const app: EvalApp = {
  name: 'projects',
  seed: () => ({
    projects: [
      { id: 'brand', name: 'Brand refresh', template: 'Blank', members: [{ email: 'grace@example.com', role: 'Editor', status: 'Active' }] },
      { id: 'hiring', name: 'Hiring plan', template: 'Timeline', members: [] },
    ],
  }),
  handle(req, db) {
    const list = projects(db);
    if (req.method === 'GET' && req.path === '/') {
      const cards = list.map((p) => `<div class="card row"><a class="grow" href="/p/${p.id}">${esc(p.name)}</a><span class="muted">${p.members.length} members</span><button class="danger" onclick="del('${p.id}')">Delete</button></div>`).join('');
      return {
        html: page('Projects', `${nav}<main><div class="row"><h1 class="grow">Projects</h1><button class="primary" id="new">New project</button></div>${cards}
<dialog id="d"><h2 style="margin-top:0">New project</h2><form id="f"><label for="n">Project name</label><input id="n" style="width:100%" required><label for="t">Template</label><select id="t"><option>Blank<option>Timeline<option>Checklist</select><p class="err" id="e"></p><div class="row"><button class="primary">Create project</button><button type="button" onclick="d.close()">Cancel</button></div></form></dialog></main>`,
          `const d=$('#d');$('#new').onclick=()=>d.showModal();
$('#f').onsubmit=async e=>{e.preventDefault();try{const p=await api('POST','/api/projects',{name:$('#n').value,template:$('#t').value});location.href='/p/'+p.id}catch(x){$('#e').textContent=x.message}};
async function del(id){await api('DELETE','/api/projects/'+id);location.reload()}`),
      };
    }
    if (req.method === 'GET' && req.path === '/people') return { html: page('People', `${nav}<main><h1>People</h1><p class="muted">Everyone in your workspace. To add someone to a project, share it from the project's page.</p><button>Invite to workspace</button></main>`, `document.querySelector('main button').onclick=()=>api('POST','/api/workspace-invites',{}).then(()=>toast('Workspace invite sent'))`) };
    if (req.method === 'POST' && req.path === '/api/workspace-invites') return { json: { ok: true } };
    if (req.method === 'POST' && req.path === '/api/projects') {
      const name = String(req.body.name ?? '').trim();
      if (!name) return { status: 400, json: { error: 'Give the project a name' } };
      if (list.some((p) => p.name.toLowerCase() === name.toLowerCase())) return { status: 409, json: { error: 'A project with this name already exists' }, delay: 300 };
      const p: Project = { id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, template: String(req.body.template), members: [] };
      list.push(p);
      return { json: { id: p.id }, delay: 700 };
    }
    const m = /^\/(?:api\/projects|p)\/([a-z0-9-]+)(\/members)?$/.exec(req.path);
    const p = m && list.find((x) => x.id === m[1]);
    if (!m || !p) return undefined;
    if (req.method === 'DELETE') {
      list.splice(list.indexOf(p), 1);
      return { json: { ok: true } };
    }
    if (req.method === 'POST' && m[2]) {
      const email = String(req.body.email ?? '');
      if (!/^\S+@\S+\.\S+$/.test(email)) return { status: 400, json: { error: 'Enter an email address' } };
      if (p.members.some((x) => x.email === email)) return { status: 409, json: { error: 'Already invited' } };
      p.members.push({ email, role: String(req.body.role), status: 'Pending' });
      return { json: { ok: true }, delay: 500 };
    }
    if (req.method !== 'GET') return undefined;
    const rows = p.members.map((x) => `<tr><td>${esc(x.email)}</td><td>${esc(x.role)}</td><td><span class="tag">${esc(x.status)}</span></td></tr>`).join('');
    return {
      html: page(p.name, `${nav}<main><div class="row"><h1 class="grow">${esc(p.name)}</h1><button id="more" aria-label="More options">⋯</button></div>
<div id="menu" class="card" hidden><button id="share">Share project</button> <button>Duplicate</button> <button class="danger">Archive</button></div>
<div class="card"><p class="muted">Nothing here yet. Add a task to get going.</p></div><h2>Members</h2>${rows ? `<table><tr><th>Email<th>Role<th>Status</tr>${rows}</table>` : '<p class="muted">Only you, so far.</p>'}
<dialog id="d"><h2 style="margin-top:0">Share ${esc(p.name)}</h2><form id="f" novalidate><label for="em">Email</label><input id="em" type="email" style="width:100%"><label for="r">Role</label><select id="r"><option>Viewer<option>Commenter<option>Editor</select><p class="err" id="e"></p><div class="row"><button class="primary">Send invite</button><button type="button" onclick="d.close()">Cancel</button></div></form></dialog></main>`,
        `const d=$('#d');$('#more').onclick=()=>$('#menu').hidden=!$('#menu').hidden;$('#share').onclick=()=>d.showModal();
$('#f').onsubmit=async e=>{e.preventDefault();try{await api('POST','/api/projects/${p.id}/members',{email:$('#em').value,role:$('#r').value});location.reload()}catch(x){$('#e').textContent=x.message}}`),
    };
  },
};
