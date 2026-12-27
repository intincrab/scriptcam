import { esc, page, type EvalApp, type State } from '../app.ts';

interface File { [k: string]: string; id: string; name: string; folder: string; modified: string; size: string }
const files = (db: State) => db.files as unknown as File[];
// Folder paths, parents before children.
const FOLDERS = ['Inbox', 'Finance', 'Finance/2026', 'Finance/2027', 'Projects', 'Projects/Brand', 'Projects/Website', 'Shared'];
const leaf = (p: string) => p.split('/').pop()!;
const title = (p: string) => p.replaceAll('/', ' / ');
const href = (p: string) => (p === 'Inbox' ? '/' : `/folder/${p}`);
const seed: [string, string, string, string][] = [
  ['Inbox', 'April receipt – Taxi.pdf', 'Apr 2', '84 KB'],
  ['Inbox', 'Brand photos.zip', 'Mar 30', '48 MB'],
  ['Inbox', 'March newsletter.pdf', 'Mar 28', '1.2 MB'],
  ['Inbox', 'March receipt – Dinner.pdf', 'Mar 19', '92 KB'],
  ['Inbox', 'March receipt – Hotel.pdf', 'Mar 21', '140 KB'],
  ['Inbox', 'March receipt – Train.pdf', 'Mar 18', '76 KB'],
  ['Inbox', 'Meeting notes.docx', 'Mar 16', '31 KB'],
  ['Inbox', 'Receipt template.docx', 'Jan 11', '22 KB'],
  ['Inbox', 'Team offsite plan.docx', 'Mar 9', '40 KB'],
  ['Finance/2026', 'December receipt – Hotel.pdf', 'Dec 12', '133 KB'],
  ['Finance/2026', 'Budget 2026.xlsx', 'Jan 6', '58 KB'],
  ['Finance/2027', 'Budget 2027.xlsx', 'Jan 5', '61 KB'],
  ['Projects/Website', 'Sitemap.pdf', 'Feb 20', '210 KB'],
  ['Projects/Brand', 'Logo.svg', 'Feb 3', '6 KB'],
  ['Shared', 'Holiday calendar.pdf', 'Jan 2', '118 KB'],
];

/** A file store: checkboxes, a bar for the selected files, and a folder tree in the move dialog. */
export const app: EvalApp = {
  name: 'k1',
  seed: () => ({ files: seed.map(([folder, name, modified, size], i) => ({ id: `f${i + 1}`, name, folder, modified, size })) }),
  handle(req, db) {
    const list = files(db);
    if (req.method === 'POST' && (req.path === '/api/move' || req.path === '/api/delete')) {
      const ids = Array.isArray(req.body.ids) ? req.body.ids.map(String) : [];
      const hit = list.filter((f) => ids.includes(f.id));
      if (!hit.length) return { status: 400, json: { error: 'No files selected' } };
      if (req.path === '/api/delete') {
        db.files = list.filter((f) => !hit.includes(f)) as unknown as State[];
        return { delay: 300, json: { ok: true } };
      }
      const folder = String(req.body.folder);
      if (!FOLDERS.includes(folder)) return { status: 400, json: { error: 'No such folder' } };
      for (const f of hit) f.folder = folder;
      return { delay: 600, json: { ok: true } };
    }
    if (req.method !== 'GET') return undefined;
    const here = req.path === '/' ? 'Inbox' : decodeURIComponent(req.path.replace(/^\/folder\//, ''));
    if (!FOLDERS.includes(here)) return undefined;
    const side = FOLDERS.filter((p) => !p.includes('/')).map((p) => `<a href="${href(p)}"${here.split('/')[0] === p ? ' aria-current="page"' : ''}>${p}</a>`).join('');
    // Links to subfolders sit where a folder of files has nothing, so the pointer that opened one covers no file.
    const subs = FOLDERS.filter((p) => p.startsWith(`${here}/`)).map((p) => `<a class="btn" href="${href(p)}">${leaf(p)}</a>`).join('');
    const rows = list
      .filter((f) => f.folder === here)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((f) => `<tr class="file" data-id="${f.id}"><td><input type="checkbox" aria-label="Select ${esc(f.name)}"></td><td>${esc(f.name)}</td><td>${f.modified}</td><td>${f.size}</td></tr>`)
      .join('');
    const tree = FOLDERS.map((p) => {
      const kids = FOLDERS.some((x) => x.startsWith(`${p}/`));
      const deep = p.includes('/');
      return `<div role="treeitem" tabindex="0" aria-level="${deep ? 2 : 1}" aria-selected="false" aria-label="${leaf(p)}" data-p="${p}"${kids ? ' aria-expanded="false"' : ''}${deep ? ' hidden' : ''}><span class="tw" aria-hidden="true">${kids ? '▸' : ''}</span>${leaf(p)}</div>`;
    }).join('');
    return {
      html: page(title(here), `<style>.lay{display:grid;grid-template-columns:170px 1fr;gap:28px}.side a{display:block;padding:8px 12px;border-radius:6px;color:inherit}.side a[aria-current]{background:#e1e8fb;font-weight:600}
td{padding:9px 14px}td:first-child,th:first-child{width:44px}input[type=checkbox]{width:17px;height:17px;vertical-align:middle}tr.file{cursor:pointer}tr.on{background:#eef3fe}
#bar{height:44px;margin-bottom:14px}#bar .row{height:44px}#moved{font-weight:600}[role=tree]{border:1px solid #dde1e7;border-radius:8px;padding:6px;margin:0 0 12px}[role=treeitem]{padding:8px 10px;border-radius:6px;cursor:pointer}[role=treeitem][aria-level="2"]{padding-left:38px}[role=treeitem]:hover{background:#f0f2f5}[role=treeitem][aria-selected=true]{background:#dbe6ff;font-weight:600}.tw{display:inline-block;width:20px;color:#5b6675}</style>
<header class="top"><b>Cabinet</b><span class="grow"></span><input id="q" type="search" placeholder="Search this folder" aria-label="Search this folder"></header>
<main><div class="lay"><nav class="side" aria-label="Folders">${side}</nav><div><h1 style="margin-bottom:8px">${title(here)}</h1>
<div id="bar"><div class="row" id="sel" hidden><b id="n"></b><button class="primary" id="mv">Move to…</button><button id="clr">Clear</button><button class="danger" id="del">Delete</button></div><div class="row" id="moved" role="status" hidden></div>${subs ? `<div class="row">${subs}</div>` : ''}</div>
<table><tr><th>${rows ? '<input type="checkbox" id="all" aria-label="Select all">' : ''}<th>Name<th>Modified<th>Size</tr>${rows}</table>${rows ? '' : '<p class="muted">No files in this folder.</p>'}</div></div></main>
<dialog id="d" aria-labelledby="dt"><h2 id="dt" style="margin-top:0"></h2><div role="tree" aria-label="Folders">${tree}</div><p id="plan" role="status" style="margin:0 0 16px"></p><div class="row"><button class="primary" id="ok" disabled>Move</button><button id="no">Cancel</button></div></dialog>`,
        `const picked=new Set();let to=null;const rows=[...document.querySelectorAll('tr.file')];const count=()=>picked.size+(picked.size===1?' file':' files');
const draw=()=>{for(const r of rows){const on=picked.has(r.dataset.id);r.classList.toggle('on',on);r.querySelector('input').checked=on}$('#sel').style.display=picked.size?'':'none';$('#sel').hidden=!picked.size;$('#n').textContent=picked.size+' selected';if(picked.size)said(false);const seen=rows.filter(r=>!r.hidden);if($('#all'))$('#all').checked=!!seen.length&&seen.every(r=>picked.has(r.dataset.id))};
const said=o=>{$('#moved').hidden=!o;$('#moved').style.display=o?'':'none'};said(false);draw();
for(const r of rows)r.onclick=()=>{const id=r.dataset.id;picked.has(id)?picked.delete(id):picked.add(id);draw()};
if($('#all'))$('#all').onclick=e=>{for(const r of rows)if(!r.hidden)e.target.checked?picked.add(r.dataset.id):picked.delete(r.dataset.id);draw()};
$('#q').oninput=()=>{const w=$('#q').value.toLowerCase().split(/\\s+/).filter(Boolean);for(const r of rows)r.hidden=!w.every(x=>r.textContent.toLowerCase().includes(x));draw()};$('#clr').onclick=()=>{picked.clear();draw()};
$('#del').onclick=async()=>{await api('POST','/api/delete',{ids:[...picked]});location.reload()};
const items=[...document.querySelectorAll('[role=treeitem]')];const open=(t,o)=>{if(!t.hasAttribute('aria-expanded'))return;t.setAttribute('aria-expanded',o);t.querySelector('.tw').textContent=o?'▾':'▸';for(const k of items)if(k.dataset.p.startsWith(t.dataset.p+'/'))k.hidden=!o};
const choose=t=>{to=t&&t.dataset.p;for(const x of items)x.setAttribute('aria-selected',x===t);const same=to===${JSON.stringify(here)};$('#ok').disabled=!to||same;$('#plan').textContent=!to?'Choose a folder':same?'The files are already here':count()+' will go to '+to.split('/').pop()};
for(const t of items){t.onclick=e=>{if(e.target.className==='tw'&&t.hasAttribute('aria-expanded'))return open(t,t.getAttribute('aria-expanded')!=='true');choose(t);open(t,true)};t.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose(t);open(t,true)}else if(e.key==='ArrowRight')open(t,true);else if(e.key==='ArrowLeft')open(t,false);else if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const v=items.filter(x=>!x.hidden);v[v.indexOf(t)+(e.key==='ArrowDown'?1:-1)]?.focus()}}}
$('#mv').onclick=()=>{$('#dt').textContent='Move '+count()+' to';choose(null);for(const t of items)open(t,false);$('#d').showModal()};$('#no').onclick=()=>$('#d').close();
$('#ok').onclick=async()=>{$('#ok').disabled=true;await api('POST','/api/move',{ids:[...picked],folder:to});const n=count();$('#d').close();for(const r of rows.filter(r=>picked.has(r.dataset.id))){r.remove();rows.splice(rows.indexOf(r),1)}picked.clear();draw();$('#moved').innerHTML='<span>'+n+' moved to '+to.replaceAll('/',' / ')+'</span> <a href="'+(to==='Inbox'?'/':'/folder/'+to)+'">Open folder</a>';said(true)}`),
    };
  },
};
