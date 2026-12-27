import { page, type EvalApp, type State } from '../app.ts';

interface Invoice { [k: string]: string | number | string[]; id: string; customer: string; email: string; cents: number; due: string; status: string; activity: string[] }
const invoices = (db: State) => db.invoices as unknown as Invoice[];
const PAGE = 12;
const usd = (c: number) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;

const NAMES = ['Alder Dental', 'Brightside Cafe', 'Cobalt Studios', 'Dunmore Tools', 'Elmwood School', 'Fernhill Farm', 'Gable Roofing', 'Hollis Print', 'Ivory Pianos', 'Juniper Yoga', 'Kestrel Bikes', 'Larch Legal', 'Marlow Books', 'Nettle Tea', 'Orchard Vets', 'Pike Plumbing'];
const DAYS = ['Nov 28', 'Nov 26', 'Nov 24', 'Nov 21', 'Nov 19', 'Nov 17', 'Nov 14', 'Nov 12', 'Nov 10', 'Nov 7', 'Nov 5', 'Nov 3', 'Oct 31', 'Oct 29', 'Oct 27', 'Oct 24'];

function seed(): State {
  const list: Invoice[] = [];
  for (let i = 0; i < 64; i++) {
    const customer = NAMES[(i * 5) % 16]!;
    const status = ['Paid', 'Overdue', 'Open', 'Paid', 'Draft', 'Paid', 'Overdue', 'Open'][i % 8]!;
    const cents = 20000 + ((i * 7919) % 5800) * 100;
    list.push({ id: `INV-${2090 - i}`, customer, email: `billing@${customer.toLowerCase().replace(/ /g, '')}.example`, cents, due: `${DAYS[i >> 2]}`, status, activity: [`Invoice sent on ${DAYS[i >> 2]}`] });
  }
  // A paid one that is larger than any overdue one; a near namesake on the first screen; and the largest overdue one far down.
  Object.assign(list[3]!, { customer: 'Summit Hotels', email: 'accounts@summithotels.example', cents: 1290000 });
  Object.assign(list[9]!, { customer: 'Northpass Foods', email: 'finance@northpassfoods.example', cents: 824000 });
  Object.assign(list[54]!, { customer: 'Northpass Freight', email: 'ap@northpassfreight.example', cents: 842000 });
  return { invoices: list as unknown as State[] };
}

/** Invoices in a table that scrolls inside the page and loads more as it goes, with a filter, sorting and a side panel. */
export const app: EvalApp = {
  name: 'h2',
  seed,
  handle(req, db) {
    const list = invoices(db);
    if (req.method === 'GET' && req.path === '/') {
      return {
        html: page('Invoices', `<style>body{height:100vh;overflow:hidden}main{max-width:1180px}.wrap{height:calc(100vh - 220px);max-height:640px;overflow:auto;border:1px solid #dde1e7;border-radius:8px;background:#fff}table{border:0}thead th{position:sticky;top:0;background:#fafbfc;z-index:1}th button{border:0;background:none;padding:0;font-weight:600;font-size:14px}tbody tr{cursor:pointer}tbody tr:hover{background:#f3f6fc}
td .act{opacity:0;padding:3px 10px}tr:hover .act{opacity:1}.Overdue{background:#fde3e0;color:#8f1d12}.Paid{background:#dcf3e4;color:#14532d}
.pop{position:relative}.pop>div{position:absolute;right:0;top:46px;width:210px;z-index:5;box-shadow:0 8px 24px #1c243030}.pop label{font-weight:400;margin:6px 0}
#panel{position:fixed;top:0;right:0;bottom:0;width:430px;background:#fff;border-left:1px solid #dde1e7;box-shadow:-8px 0 30px #1c243020;padding:26px;transform:translateX(105%);visibility:hidden;transition:transform .25s,visibility .25s;z-index:6;overflow:auto}#panel.open{transform:none;visibility:visible}#panel .amt{font-size:30px;font-weight:700}</style>
<header class="top"><b>Ledgerly</b><a href="/">Invoices</a><a href="/customers">Customers</a></header>
<main><div class="row" style="margin-bottom:14px"><h1 style="margin:0">Invoices</h1><span class="muted grow" id="count" role="status"></span><div class="pop"><button id="fb" aria-expanded="false" aria-haspopup="true">Status: All ▾</button><div id="fp" class="card" hidden>${['Draft', 'Open', 'Overdue', 'Paid'].map((s) => `<label><input type="checkbox" value="${s}"> ${s}</label>`).join('')}<button class="primary" id="apply" style="margin-top:8px">Apply</button></div></div></div>
<div class="wrap" id="wrap" tabindex="0"><table><thead><tr>${[['id', 'Invoice'], ['customer', 'Customer'], ['cents', 'Amount'], ['due', 'Due']].map(([k, t]) => (k === 'due' ? `<th>${t}` : `<th data-k="${k}"><button>${t} <span aria-hidden="true"></span></button>`)).join('')}<th>Status<th></tr></thead><tbody id="rows"></tbody></table><p class="muted" id="more" style="padding:0 14px"></p></div></main>
<aside id="panel" aria-label="Invoice details"></aside>
<dialog id="d"><h2 style="margin-top:0">Send a reminder</h2><p id="to"></p><div class="card" id="msg"></div><div class="row"><button class="primary" id="send">Send reminder</button><button onclick="document.getElementById('d').close()">Cancel</button></div></dialog>`,
          `let status=[],sort='',dir='',rows=[],total=0,busy=false,gen=0,cur;
async function load(reset){if(busy&&!reset)return;const g=reset?++gen:gen;busy=true;if(reset){rows=[];$('#wrap').scrollTop=0}$('#more').textContent='Loading…';const r=await api('GET','/api/invoices?status='+status.join(',')+'&sort='+sort+'&dir='+dir+'&from='+rows.length);if(g!==gen)return;rows=rows.concat(r.rows);total=r.total;busy=false;
$('#count').textContent=total+' invoices';$('#rows').innerHTML=rows.map(x=>'<tr data-id="'+x.id+'"><td>'+x.id+'</td><td>'+h(x.customer)+'</td><td>'+x.amount+'</td><td>'+x.due+'</td><td><span class="tag '+x.status+'">'+x.status+'</span></td><td><button class="act" aria-label="View '+x.id+'">View</button></td></tr>').join('');$('#more').textContent=rows.length<total?'Scroll for more':''}
$('#wrap').onscroll=()=>{const w=$('#wrap');if(rows.length<total&&w.scrollTop+w.clientHeight>w.scrollHeight-60)load()};
$('#fb').onclick=()=>{$('#fp').hidden=!$('#fp').hidden;$('#fb').setAttribute('aria-expanded',!$('#fp').hidden)};
$('#apply').onclick=()=>{status=[...document.querySelectorAll('#fp input:checked')].map(i=>i.value);$('#fb').textContent='Status: '+(status.join(', ')||'All')+' ▾';$('#fp').hidden=true;load(true)};
for(const t of document.querySelectorAll('th[data-k]'))t.onclick=()=>{const k=t.dataset.k;dir=sort===k&&dir==='asc'?'desc':'asc';sort=k;for(const x of document.querySelectorAll('th[data-k]')){x.setAttribute('aria-sort',x===t?(dir==='asc'?'ascending':'descending'):'none');x.querySelector('span').textContent=x===t?(dir==='asc'?'↑':'↓'):''}load(true)};
$('#rows').onclick=e=>{const r=e.target.closest('tr');if(r)show(r.dataset.id)};
async function show(id){const x=cur=await api('GET','/api/invoices/'+id);$('#panel').innerHTML='<div class="row"><b class="grow" style="font-size:17px">'+x.id+'</b><button id="close" aria-label="Close">✕</button></div><h2>'+h(x.customer)+'</h2><div class="amt">'+x.amount+'</div><p><span class="tag '+x.status+'">'+x.status+'</span> <span class="muted">due '+x.due+'</span></p><div class="row">'+(x.status==='Overdue'||x.status==='Open'?'<button class="primary" id="rem">Send reminder…</button><button id="paid">Mark as paid</button>':'')+'</div><h2>Activity</h2>'+x.activity.map(a=>'<div class="card" style="padding:12px 14px;margin-bottom:8px">'+h(a)+'</div>').join('');$('#panel').classList.add('open');
$('#close').onclick=()=>$('#panel').classList.remove('open');if($('#rem')){$('#rem').onclick=()=>{$('#to').innerHTML='To: <b>'+h(x.email)+'</b>';$('#msg').textContent='Hello '+x.customer+', invoice '+x.id+' for '+x.amount+' was due on '+x.due+'. You can pay it online in a minute.';$('#d').showModal()};$('#paid').onclick=async()=>{await api('POST','/api/invoices/'+x.id+'/paid',{});show(x.id);load(true)}}}
$('#send').onclick=async()=>{$('#send').disabled=true;await api('POST','/api/invoices/'+cur.id+'/remind',{});$('#send').disabled=false;$('#d').close();show(cur.id)};load(true)`),
      };
    }
    if (req.method === 'GET' && req.path === '/customers') return { html: page('Customers', '<header class="top"><b>Ledgerly</b><a href="/">Invoices</a><a href="/customers">Customers</a></header><main><h1>Customers</h1><p class="muted">Open an invoice to see who it was sent to.</p></main>') };
    if (req.method === 'GET' && req.path === '/api/invoices') {
      const want = (req.query.get('status') ?? '').split(',').filter(Boolean);
      const key = req.query.get('sort') ?? '';
      const up = req.query.get('dir') === 'desc' ? -1 : 1;
      const from = Number(req.query.get('from') ?? 0);
      const hit = list.filter((x) => !want.length || want.includes(x.status));
      if (['id', 'customer', 'cents'].includes(key)) hit.sort((a, b) => (a[key]! < b[key]! ? -up : a[key]! > b[key]! ? up : 0));
      return { delay: 450, json: { total: hit.length, rows: hit.slice(from, from + PAGE).map((x) => ({ id: x.id, customer: x.customer, amount: usd(x.cents), due: x.due, status: x.status })) } };
    }
    const m = /^\/api\/invoices\/(INV-\d+)(?:\/(remind|paid))?$/.exec(req.path);
    const x = m && list.find((i) => i.id === m[1]);
    if (!m || !x) return undefined;
    if (req.method === 'GET' && !m[2]) return { delay: 250, json: { id: x.id, customer: x.customer, email: x.email, amount: usd(x.cents), due: x.due, status: x.status, activity: x.activity } };
    if (req.method !== 'POST') return undefined;
    if (m[2] === 'paid') x.status = 'Paid';
    else x.activity.unshift(`Reminder sent to ${x.email}`);
    return { delay: 700, json: { ok: true } };
  },
};
