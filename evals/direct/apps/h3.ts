import { esc, page, type EvalApp, type State } from '../app.ts';

interface Entry { [k: string]: string | string[]; kind: string; from: string; text: string; mentions: string[] }
interface Ticket { [k: string]: string | Entry[]; id: string; subject: string; customer: string; priority: string; entries: Entry[] }
const tickets = (db: State) => db.tickets as unknown as Ticket[];
const TEAM = [
  { id: 'marcus', name: 'Marcus Bell', team: 'Support' },
  { id: 'maya-cohen', name: 'Maya Cohen', team: 'Sales' },
  { id: 'maya-chen', name: 'Maya Chen', team: 'Billing' },
  { id: 'omar', name: 'Omar Haddad', team: 'Engineering' },
];
const PRIORITIES = ['Low', 'Normal', 'High', 'Urgent'];
const DUE: Record<string, string> = { Low: 'Reply due next week', Normal: 'Reply due tomorrow', High: 'Reply due this evening', Urgent: 'Reply due within the hour' };
const nav = '<header class="top"><b>Kindly</b><a href="/">Inbox</a><a href="/reports">Reports</a></header>';
const msg = (from: string, text: string): Entry => ({ kind: 'reply', from, text, mentions: [] });

/** A support inbox: a rich-text composer that starts on a public reply, @mentions, and a priority menu. */
export const app: EvalApp = {
  name: 'h3',
  seed: () => ({
    tickets: [
      { id: '4830', subject: 'Charged after cancelling', customer: 'Tom Reyes', priority: 'Normal', entries: [msg('Tom Reyes', 'I cancelled last week but was still charged today.')] },
      { id: '4827', subject: 'Cannot export my data', customer: 'Lena Fischer', priority: 'High', entries: [msg('Lena Fischer', 'The export button does nothing in Firefox.')] },
      { id: '4821', subject: 'Charged twice for March', customer: 'Priya Nair', priority: 'Normal', entries: [msg('Priya Nair', 'Hi, my card was charged twice for March. Can you send one of the payments back?'), msg('Sam (you)', 'Sorry about that, Priya. I am looking into it now.')] },
      { id: '4815', subject: 'Change the name on our account', customer: 'Joel Marsh', priority: 'Low', entries: [msg('Joel Marsh', 'We have a new company name.')] },
    ] as unknown as State[],
  }),
  handle(req, db) {
    const list = tickets(db);
    if (req.method === 'GET' && req.path === '/') {
      const rows = list.map((t) => `<a class="card row" style="color:inherit" href="/t/${t.id}"><span class="muted">#${t.id}</span><b class="grow">${esc(t.subject)}</b><span>${esc(t.customer)}</span><span class="tag">${esc(t.priority)}</span></a>`).join('');
      return { html: page('Inbox', `${nav}<main><h1>Inbox</h1>${rows}</main>`) };
    }
    if (req.method === 'GET' && req.path === '/reports') return { html: page('Reports', `${nav}<main><h1>Reports</h1><div class="card">4 open tickets this week.</div></main>`) };
    if (req.method === 'GET' && req.path === '/api/people') {
      const q = (req.query.get('q') ?? '').toLowerCase();
      return { delay: 300, json: TEAM.filter((p) => p.name.toLowerCase().includes(q)) };
    }
    const m = /^\/(?:api\/tickets|t)\/(\d+)(?:\/(reply|note|status))?$/.exec(req.path);
    const t = m && list.find((x) => x.id === m[1]);
    if (!m || !t) return undefined;
    if (req.method === 'PATCH' && !m[2]) {
      if (!PRIORITIES.includes(String(req.body.priority))) return { status: 400, json: { error: 'No such priority' } };
      t.priority = String(req.body.priority);
      return { delay: 300, json: { due: DUE[t.priority]! } };
    }
    if (req.method === 'POST' && m[2] === 'status') return { json: { ok: true } };
    if (req.method === 'POST' && m[2]) {
      const text = String(req.body.text ?? '').replace(/\s+/g, ' ').trim();
      if (!text) return { status: 400, json: { error: 'Write something first' } };
      const mentions = Array.isArray(req.body.mentions) ? req.body.mentions.map(String) : [];
      t.entries.push({ kind: m[2], from: 'Sam (you)', text, mentions });
      return { delay: 500, json: { ok: true } };
    }
    if (req.method !== 'GET' || !req.path.startsWith('/t/')) return undefined;
    const thread = t.entries.map((e) => `<div class="card ${e.kind}"><b>${esc(e.from)}</b> ${e.kind === 'note' ? '<span class="tag">Internal note</span>' : ''}<div>${esc(e.text)}</div>${e.kind === 'note' && e.mentions.length ? `<div class="muted">${e.mentions.map((id) => esc(TEAM.find((p) => p.id === id)?.name)).join(', ')} was notified</div>` : ''}</div>`).join('');
    return {
      html: page(t.subject, `<style>main{padding-top:18px}main h1{margin-bottom:12px}.lay{display:grid;grid-template-columns:1fr 270px;gap:20px;align-items:start}.lay .card{padding:12px 16px;margin-bottom:10px}.note{background:#fff7dc;border-color:#ecd48a}
.comp{background:#fff;border:1px solid #c5ccd6;border-radius:8px;position:relative}.comp.isnote{background:#fff7dc;border-color:#d9b84a}.comp [role=tablist]{padding:8px 10px 0}.comp [role=tab]{border:0;background:none}.comp [role=tab][aria-selected=true]{font-weight:700;box-shadow:inset 0 -2px #1c2430;border-radius:0}
#ed{min-height:74px;padding:12px 16px;outline:none;font-size:16px}#ed:empty::before{content:attr(data-ph);color:#5b6675}.at{background:#dbe6ff;color:#1d3fa8;border-radius:4px;padding:1px 4px}.foot{display:flex;justify-content:flex-end;padding:0 12px 12px}
.menu{position:absolute;background:#fff;border:1px solid #dde1e7;border-radius:8px;box-shadow:0 8px 24px #1c243030;padding:6px;z-index:9;min-width:230px}.menu [role=option]{padding:7px 10px;border-radius:5px;cursor:pointer}.menu [role=option]:hover,.menu [aria-selected=true]{background:#e7edfd}.pr{position:relative}.pr>button{width:100%;text-align:left}</style>
${nav}<main><h1>${esc(t.subject)} <span class="muted" style="font-weight:400">#${t.id}</span></h1><div class="lay"><div>${thread}
<div class="comp"><div role="tablist" aria-label="Kind of message"><button role="tab" id="tr" aria-selected="true">Public reply</button><button role="tab" id="tn" aria-selected="false">Internal note</button></div><div id="ed" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Message" data-ph="Write a reply to ${esc(t.customer)}"></div><div class="foot"><button class="primary" id="go">Send reply</button></div></div></div>
<aside class="card"><div class="muted">Customer</div><b>${esc(t.customer)}</b><div class="muted" style="margin-top:14px" id="pl">Priority</div><div class="pr"><button id="pb" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="pl pb">${esc(t.priority)}</button><div class="menu" role="listbox" id="pm" aria-label="Priority" hidden>${PRIORITIES.map((p) => `<div role="option" aria-selected="${p === t.priority}">${p}</div>`).join('')}</div></div><p id="due" role="status" style="margin:8px 0 14px">${DUE[t.priority]}</p><button id="solve">Mark as solved</button></aside></div></main>`,
        `const ed=$('#ed');let note=false,menu,hits=[],at=0,q=null,seq=0;const url='/api/tickets/${t.id}';
const mode=n=>{note=n;$('#tr').setAttribute('aria-selected',!n);$('#tn').setAttribute('aria-selected',n);document.querySelector('.comp').classList.toggle('isnote',n);ed.dataset.ph=n?'Write a note only your team can see. Type @ to mention someone':'Write a reply to ${esc(t.customer)}';$('#go').textContent=n?'Add note':'Send reply'};$('#tr').onclick=()=>mode(false);$('#tn').onclick=()=>{mode(true);ed.focus()};
const shut=()=>{menu?.remove();menu=null;q=null;hits=[];seq++};
function word(){const s=getSelection();if(!s.rangeCount||!s.isCollapsed||s.anchorNode.nodeType!==3||!ed.contains(s.anchorNode))return null;const k=/(?:^|\\s)@([\\w ]{0,20})$/.exec(s.anchorNode.data.slice(0,s.anchorOffset));return k&&{node:s.anchorNode,end:s.anchorOffset,q:k[1]}}
const paint=()=>{menu.innerHTML=hits.map((p,i)=>'<div role="option" data-i="'+i+'" aria-selected="'+(i===at)+'"><b>'+h(p.name)+'</b> <span class="muted">'+p.team+'</span></div>').join('')};
ed.oninput=async()=>{const w=word();if(!w)return shut();const mine=++seq;const r=await api('GET','/api/people?q='+encodeURIComponent(w.q));if(mine!==seq)return;if(!r.length)return shut();hits=r;at=0;if(!menu){menu=document.createElement('div');menu.className='menu';menu.setAttribute('role','listbox');menu.setAttribute('aria-label','Mention');document.body.append(menu);menu.onmousedown=e=>{e.preventDefault();const o=e.target.closest('[data-i]');if(o)pick(+o.dataset.i)}}
const s=getSelection().getRangeAt(0).getBoundingClientRect();menu.style.left=s.left+scrollX+'px';paint();menu.style.top=s.top+scrollY-menu.offsetHeight-6+'px'};
function pick(i){const w=word(),p=hits[i];if(!w||!p)return shut();const r=document.createRange();r.setStart(w.node,w.end-w.q.length-1);r.setEnd(w.node,w.end);r.deleteContents();const c=document.createElement('span');c.className='at';c.contentEditable='false';c.dataset.id=p.id;c.textContent='@'+p.name;const sp=document.createTextNode('\\u00a0');r.insertNode(sp);r.insertNode(c);const s=getSelection();s.collapse(sp,1);shut()}
ed.onkeydown=e=>{if(!menu)return;if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();at=(at+(e.key==='ArrowDown'?1:hits.length-1))%hits.length;paint()}else if(e.key==='Enter'||e.key==='Tab'){e.preventDefault();pick(at)}else if(e.key==='Escape')shut()};
$('#go').onclick=async()=>{if(!ed.textContent.trim())return;$('#go').disabled=true;await api('POST',url+(note?'/note':'/reply'),{text:ed.innerText,mentions:[...ed.querySelectorAll('.at')].map(a=>a.dataset.id)});location.reload()};
const pm=o=>{$('#pm').hidden=!o;$('#pb').setAttribute('aria-expanded',o)};$('#pb').onclick=()=>pm($('#pm').hidden);document.addEventListener('click',e=>{if(!e.target.closest('.pr'))pm(false)});
$('#pm').onclick=async e=>{const o=e.target.closest('[role=option]');if(!o)return;pm(false);const r=await api('PATCH',url,{priority:o.textContent});$('#pb').textContent=o.textContent;for(const x of document.querySelectorAll('#pm [role=option]'))x.setAttribute('aria-selected',x===o);$('#due').textContent=r.due};
$('#solve').onclick=()=>api('POST',url+'/status',{status:'Solved'}).then(()=>toast('Ticket solved'))`),
    };
  },
};
