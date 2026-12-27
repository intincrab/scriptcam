import { page, type EvalApp, type State } from '../app.ts';

interface Import { [k: string]: string | number | { [c: string]: string }; id: string; file: string; mapping: { [column: string]: string }; existing: string; startedAt: number }
const imports = (db: State) => db.imports as unknown as Import[];
const FIELDS = ['Name', 'Email', 'Company', 'Phone', 'Job title', 'Notes'];
const LEAVE = "Don't import";
const RUN_MS = 6500;
const FILES: Record<string, { rows: number; existing: number; columns: [string, string, string][] }> = {
  'february-leads.csv': { rows: 31, existing: 2, columns: [['Full name', 'Lena Okafor', 'Name'], ['Email address', 'lena@example.com', 'Email']] },
  'march-leads.csv': {
    rows: 48,
    existing: 3,
    columns: [['Full name', 'Iris Vance', 'Name'], ['Email address', 'iris@example.com', 'Email'], ['Organisation', 'Vance & Co', 'Company'], ['Cell', '555 0142', ''], ['Internal notes', 'Asked for a discount', 'Notes']],
  },
};
const nav = '<header class="top"><b>Relay CRM</b><a href="/">Contacts</a><a href="/deals">Deals</a></header>';

/** Importing a spreadsheet: a file, a field for each column, a choice about duplicates, and a job that takes a while. */
export const app: EvalApp = {
  name: 'k3',
  seed: () => ({ contacts: 212, imports: [] }),
  handle(req, db) {
    if (req.method === 'GET' && req.path === '/') {
      const people = [['Ana Brook', 'ana@example.com', 'Brook Studio'], ['Ben Hale', 'ben@example.com', 'Hale Foods'], ['Cleo Marsh', 'cleo@example.com', 'Marsh Legal'], ['Dev Nolan', 'dev@example.com', 'Nolan Bikes'], ['Elsa Wirth', 'elsa@example.com', 'Wirth Print']];
      return { html: page('Contacts', `${nav}<main><div class="row"><h1 class="grow">Contacts <span class="muted" style="font-weight:400">${Number(db.contacts)}</span></h1><a class="btn" href="/import">Import</a></div><table><tr><th>Name<th>Email<th>Company</tr>${people.map((p) => `<tr>${p.map((x) => `<td>${x}</td>`).join('')}</tr>`).join('')}</table><p class="muted">Showing 5 of ${Number(db.contacts)}</p></main>`) };
    }
    if (req.method === 'GET' && req.path === '/deals') return { html: page('Deals', `${nav}<main><h1>Deals</h1><div class="card">7 open deals.</div></main>`) };
    if (req.method === 'GET' && req.path === '/import') {
      return {
        html: page('Import contacts', `<style>main{max-width:860px}ol.steps{display:flex;gap:22px;list-style:none;padding:0;margin:0 0 18px;color:#5b6675}ol.steps [aria-current]{color:#1c2430;font-weight:700}#cols td{padding:9px 14px}#cols th:first-child{width:220px}.under{margin-left:234px}#cols select{width:180px}#sum{margin-top:20px;margin-bottom:16px;font-size:16px}#sum p{margin:2px 0}.opt{font-weight:400;font-size:16px;margin:8px 0}.track{height:8px;border-radius:4px;background:#e8ebef;overflow:hidden}.track i{display:block;height:100%;width:0;background:#1a7f4b;transition:width .4s}.big{font-size:18px;margin:8px 0}#res{min-height:230px}</style>
${nav}<main><h1>Import contacts</h1><ol class="steps">${['File', 'Columns', 'Review', 'Result'].map((s, i) => `<li${i ? '' : ' aria-current="step"'}>${i + 1}. ${s}</li>`).join('')}</ol>
<section><div class="card"><h2 style="margin-top:0">Choose a file</h2><p class="muted">Spreadsheets in your workspace</p>${Object.entries(FILES).map(([f, x]) => `<div class="row" style="padding:8px 0"><b class="grow">${f}</b><span class="muted">${x.rows} rows</span><button data-f="${f}" aria-label="Use ${f}">Use this file</button></div>`).join('')}<p id="reading" role="status" class="muted"></p></div></section>
<section hidden><table id="cols"></table><div id="sum" class="under" role="status"><p id="in"></p><p id="out"></p></div><div class="row under"><button class="primary" id="c2">Continue</button><button class="back">Back</button><span id="left" role="status"></span></div></section>
<section hidden><div class="card"><h2 style="margin-top:0" id="dup"></h2><div role="radiogroup" aria-labelledby="dup"><label class="opt"><input type="radio" name="x" value="update" checked> Update their details from the file</label><label class="opt"><input type="radio" name="x" value="skip"> Skip them</label></div><p id="plan" role="status" style="font-size:16px;font-weight:600"></p></div><div class="row"><button class="primary" id="c3">Start import</button><button class="back">Back</button></div></section>
<section hidden><div class="card" id="res"><h2 style="margin-top:0" id="rt" role="status"></h2><div class="track"><i id="ri"></i></div><div id="rs"></div></div><a class="btn" href="/" id="rv" hidden>View contacts</a></section></main>`,
          `const S=[...document.querySelectorAll('section')],L=[...document.querySelectorAll('.steps li')];let step=0,job;const go=n=>{step=n;S.forEach((s,i)=>s.hidden=i!==n);L.forEach((l,i)=>i===n?l.setAttribute('aria-current','step'):l.removeAttribute('aria-current'))};for(const b of document.querySelectorAll('.back'))b.onclick=()=>go(step-1);
const LEAVE=${JSON.stringify(LEAVE)};const sel=()=>[...document.querySelectorAll('#cols select')];
const gate=()=>{const v=sel().map(s=>s.value),n=v.filter(x=>!x).length,used=v.filter(x=>x&&x!==LEAVE),twice=used.find((x,i)=>used.indexOf(x)!==i);$('#c2').disabled=!!n||!!twice||!used.length;$('#left').className=twice?'err':'muted';$('#left').textContent=twice?twice+' is chosen for two columns':n?n+' column'+(n>1?'s need':' needs')+' a field':'';
$('#in').textContent='Going into your contacts: '+(used.join(', ')||'nothing');$('#out').textContent='Left out: '+(sel().filter(s=>s.value===LEAVE).map(s=>s.dataset.c).join(', ')||'nothing')};
for(const b of document.querySelectorAll('[data-f]'))b.onclick=async()=>{for(const x of document.querySelectorAll('[data-f]'))x.disabled=true;$('#reading').textContent='Reading '+b.dataset.f+'…';job=await api('POST','/api/imports',{file:b.dataset.f});for(const x of document.querySelectorAll('[data-f]'))x.disabled=false;$('#reading').textContent='';
$('#cols').innerHTML='<tr><th>Column in the file<th>Field<th>Example</tr>'+job.columns.map(c=>'<tr><td><b>'+h(c[0])+'</b></td><td><select aria-label="Field for '+h(c[0])+'" data-c="'+h(c[0])+'"><option value="">Choose a field</option>'+${JSON.stringify([...FIELDS, LEAVE])}.map(f=>'<option'+(f===c[2]?' selected':'')+'>'+h(f)+'</option>').join('')+'</select></td><td class="muted">'+h(c[1])+'</td></tr>').join('');for(const s of sel())s.onchange=gate;gate();
$('#dup').textContent=job.existing+' people in this file are already in your contacts';plan();go(1)};
const how=()=>document.querySelector('[name=x]:checked').value;const plan=()=>$('#plan').textContent=(job.rows-job.existing)+' will be added, '+job.existing+' '+(how()==='skip'?'skipped':'updated');for(const r of document.querySelectorAll('[name=x]'))r.onchange=plan;$('#c2').onclick=()=>go(2);
$('#c3').onclick=async()=>{$('#c3').disabled=true;const url='/api/imports/'+job.id;await api('POST',url+'/start',{mapping:Object.fromEntries(sel().map(s=>[s.dataset.c,s.value])),existing:how()});go(3);for(;;){const r=await api('GET',url);$('#ri').style.width=r.done/r.total*100+'%';if(r.done>=r.total){$('#rt').textContent='Import finished';$('#rs').innerHTML='<p class="big">'+r.added+' contacts added</p><p class="big">'+r.existing+' '+(r.how==='skip'?'skipped, already in your contacts':'updated from the file')+'</p>';$('#rv').hidden=false;return}$('#rt').textContent='Importing '+r.done+' of '+r.total+' rows…';await new Promise(f=>setTimeout(f,400))}}`),
      };
    }
    if (req.method === 'POST' && req.path === '/api/imports') {
      const file = String(req.body.file);
      const f = FILES[file];
      if (!f) return { status: 400, json: { error: 'No such file' } };
      const id = `i${imports(db).length + 1}`;
      imports(db).push({ id, file, mapping: {}, existing: '', startedAt: 0 });
      return { delay: 1200, json: { id, ...f } };
    }
    const m = /^\/api\/imports\/(i\d+)(\/start)?$/.exec(req.path);
    const job = m && imports(db).find((x) => x.id === m[1]);
    if (!m || !job) return undefined;
    const f = FILES[job.file]!;
    if (req.method === 'POST' && m[2]) {
      if (job.startedAt) return { status: 409, json: { error: 'This import has already run' } };
      job.mapping = Object.fromEntries(Object.entries((req.body.mapping ?? {}) as State).map(([k, v]) => [k, String(v)]));
      job.existing = req.body.existing === 'skip' ? 'skip' : 'update';
      job.startedAt = Date.now();
      db.contacts = Number(db.contacts) + f.rows - f.existing;
      return { delay: 500, json: { ok: true } };
    }
    if (req.method !== 'GET' || m[2]) return undefined;
    const done = job.startedAt ? Math.min(f.rows, Math.floor(((Date.now() - job.startedAt) / RUN_MS) * f.rows)) : 0;
    return { delay: 200, json: { done, total: f.rows, added: f.rows - f.existing, existing: f.existing, how: job.existing } };
  },
};
