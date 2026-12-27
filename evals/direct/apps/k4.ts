import { esc, page, type EvalApp, type State } from '../app.ts';

interface Chart { [k: string]: string | number | boolean; id: string; metric: string; by: string; days: number; fresh: boolean }
interface Board { [k: string]: string | Chart[]; id: string; name: string; charts: Chart[] }
const boards = (db: State) => db.boards as unknown as Board[];
const METRICS = ['Active users', 'Cancellations', 'Revenue', 'Sessions', 'Signup page views', 'Signups', 'Trials started'];
const SPLITS: Record<string, [string, number][]> = {
  Channel: [['Search', 0.41], ['Direct', 0.32], ['Referral', 0.18], ['Email', 0.09]],
  Country: [['United States', 0.44], ['Germany', 0.26], ['Brazil', 0.18], ['Japan', 0.12]],
  Device: [['Desktop', 0.61], ['Phone', 0.31], ['Tablet', 0.08]],
  'Team size': [['1 to 10', 0.48], ['11 to 50', 0.29], ['51 to 200', 0.15], ['Over 200', 0.08]],
  'Web browser': [['Chrome', 0.55], ['Safari', 0.27], ['Firefox', 0.11], ['Edge', 0.07]],
};
const PERIODS: [number, string][] = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '12 months']];
const period = (days: number) => `Last ${PERIODS.find(([d]) => d === days)?.[1]}`;
const chart = (id: string, metric: string, by: string, days: number, fresh = false): Chart => ({ id, metric, by, days, fresh });
const nav = '<header class="top"><b>Plumbline</b><a href="/">Dashboards</a><a href="/events">Events</a></header>';
const combo = (id: string, label: string, ph: string) => `<label for="${id}">${label}</label><div class="cb"><input id="${id}" role="combobox" aria-expanded="false" aria-controls="${id}l" aria-autocomplete="list" autocomplete="off" placeholder="${ph}"><div role="listbox" id="${id}l" aria-label="${label}" hidden></div></div>`;

/** Analytics: a chart builder with search boxes and a slow preview, and charts that load when they scroll into view. */
export const app: EvalApp = {
  name: 'k4',
  seed: () => ({
    boards: [
      { id: 'growth', name: 'Growth', charts: [chart('c1', 'Active users', 'Device', 90), chart('c2', 'Revenue', 'Channel', 365), chart('c3', 'Sessions', 'Web browser', 90), chart('c4', 'Trials started', 'Team size', 365)] },
      { id: 'growth-2025', name: 'Growth 2025', charts: [chart('c5', 'Revenue', 'Device', 365)] },
      { id: 'retention', name: 'Retention', charts: [chart('c6', 'Cancellations', 'Channel', 90)] },
    ] as unknown as State[],
  }),
  handle(req, db) {
    const list = boards(db);
    if (req.method === 'GET' && req.path === '/') return { html: page('Dashboards', `${nav}<main><h1>Dashboards</h1>${list.map((b) => `<a class="card row" style="color:inherit" href="/d/${b.id}"><b class="grow">${esc(b.name)}</b><span class="muted">${b.charts.length} chart${b.charts.length === 1 ? '' : 's'}</span></a>`).join('')}</main>`) };
    if (req.method === 'GET' && req.path === '/events') return { html: page('Events', `${nav}<main><h1>Events</h1><div class="card">All events are arriving normally.</div></main>`) };
    if (req.method === 'GET' && req.path === '/api/fields') {
      const q = (req.query.get('q') ?? '').trim().toLowerCase();
      return { delay: 350, json: (req.query.get('kind') === 'metric' ? METRICS : Object.keys(SPLITS)).filter((x) => x.toLowerCase().includes(q)) };
    }
    if (req.method === 'GET' && req.path === '/api/query') {
      const metric = METRICS.indexOf(req.query.get('metric') ?? '');
      const split = SPLITS[req.query.get('by') ?? ''];
      const days = Number(req.query.get('days'));
      if (metric < 0 || !split || !days) return { status: 400, json: { error: 'No such field' } };
      return { delay: 1500, json: split.map(([label, part]) => ({ label, value: Math.round(part * days * (61 + metric * 17)) })) };
    }
    const m = /^\/(?:api\/dashboards|d)\/([a-z0-9-]+)(?:\/charts(?:\/(c\d+))?)?$/.exec(req.path);
    const b = m && list.find((x) => x.id === m[1]);
    if (!m || !b) return undefined;
    if (req.method === 'POST' && req.path.endsWith('/charts')) {
      const metric = String(req.body.metric);
      const by = String(req.body.by);
      const days = Number(req.body.days);
      if (!METRICS.includes(metric) || !SPLITS[by] || !PERIODS.some(([d]) => d === days)) return { status: 400, json: { error: 'Choose what to show first' } };
      const c = chart(`c${list.reduce((n, x) => n + x.charts.length, 1)}`, metric, by, days, true);
      b.charts.push(c);
      return { delay: 500, json: c };
    }
    if (req.method === 'DELETE' && m[2]) {
      b.charts = b.charts.filter((c) => c.id !== m[2]);
      return { delay: 200, json: { ok: true } };
    }
    if (req.method !== 'GET' || !req.path.startsWith('/d/') || req.path.includes('/charts')) return undefined;
    return {
      html: page(b.name, `<style>.grid{display:grid;grid-template-columns:1fr 1fr;gap:18px}.w{height:290px;margin:0}.w h2,.pv h2{margin:0;font-size:18px}.b{display:grid;grid-template-columns:110px 1fr 64px;gap:10px;align-items:center;margin-top:10px}.b i{display:block;height:18px;border-radius:3px;background:#3b6fe0}.b span:last-child{text-align:right}.sk{height:18px;border-radius:4px;background:#e8ebef;margin-top:14px;animation:k 1s infinite alternate}@keyframes k{to{opacity:.45}}
#d{margin:0 0 0 auto;height:100vh;max-height:none;width:500px;border-radius:0;border-width:0 0 0 1px;padding:22px 26px}.cb{position:relative}.cb input{width:100%}.cb [role=listbox]{position:absolute;left:0;right:0;top:44px;background:#fff;border:1px solid #dde1e7;border-radius:8px;box-shadow:0 8px 24px #1c243030;padding:6px;z-index:9;max-height:230px;overflow:auto}.cb [role=option]{padding:7px 10px;border-radius:5px;cursor:pointer}.cb [role=option]:hover,.cb [aria-selected=true]{background:#e7edfd}
.seg{gap:0}.seg button{border-radius:0;margin-left:-1px}.seg [aria-checked=true]{background:#1c2430;color:#fff}.pv{min-height:216px;margin:28px 0 18px;padding:16px 18px}.x{border:0;background:none;padding:2px 6px;color:#5b6675}</style>
${nav}<main><div class="row"><h1 class="grow">${esc(b.name)}</h1><button class="primary" id="add">Add chart</button></div><div class="grid" id="g"></div></main>
<dialog id="d" aria-labelledby="dt"><div class="row"><h2 class="grow" id="dt" style="margin:0">New chart</h2><button id="no">Cancel</button></div>${combo('m', 'Measure', 'Search measures')}${combo('s', 'Break down by', 'Search properties')}
<label id="pl">Period</label><div class="row seg" role="radiogroup" aria-labelledby="pl">${PERIODS.map(([d, l]) => `<button role="radio" data-d="${d}" aria-checked="${d === 7}">${l}</button>`).join('')}</div><div class="card pv" id="pv" aria-live="polite"></div><button class="primary" id="ok" disabled>Add to dashboard</button></dialog>`,
        `const url='/api/dashboards/${b.id}/charts';const PER=${JSON.stringify(Object.fromEntries(PERIODS.map(([d]) => [d, period(d)])))};const sk='<div class="sk"></div>'.repeat(4);const name=c=>c.metric+' by '+c.by.toLowerCase();
const bars=r=>{const top=Math.max(...r.map(x=>x.value));return r.map(x=>'<div class="b"><span>'+h(x.label)+'</span><i style="width:'+x.value/top*100+'%"></i><span>'+x.value.toLocaleString('en-US')+'</span></div>').join('')};
const query=c=>api('GET','/api/query?'+new URLSearchParams({metric:c.metric,by:c.by,days:c.days}));
const see=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){see.unobserve(e.target);query(e.target.c).then(r=>{e.target.querySelector('.body').innerHTML=bars(r);e.target.removeAttribute('aria-busy')})}},{threshold:.35});
const put=c=>{const w=document.createElement('section');w.className='card w';w.c=c;w.setAttribute('aria-label',name(c));w.setAttribute('aria-busy','true');w.innerHTML='<div class="row"><h2 class="grow">'+h(name(c))+'</h2><button class="x" aria-label="Remove '+h(name(c))+'">✕</button></div><div class="muted">'+PER[c.days]+(c.fresh?' · Added just now':'')+'</div><div class="body">'+sk+'</div>';w.querySelector('.x').onclick=async()=>{await api('DELETE',url+'/'+c.id);w.remove()};$('#g').append(w);see.observe(w)};
${JSON.stringify(b.charts)}.forEach(put);
let sel={metric:'',by:'',days:7},seq=0;
async function preview(){const mine=++seq;$('#ok').disabled=true;if(!sel.metric||!sel.by){$('#pv').innerHTML='<span class="muted">Choose a measure and a breakdown to see the chart.</span>';return}
const head='<h2>Preview of '+h(name(sel))+'</h2><div class="muted">'+PER[sel.days]+'</div>';$('#pv').innerHTML=head+sk;const r=await query(sel);if(mine!==seq)return;$('#pv').innerHTML=head+bars(r);$('#ok').disabled=false}
function combo(id,kind,key){const i=$('#'+id),l=$('#'+id+'l');let hits=[],at=0,n=0;const shut=()=>{n++;l.hidden=true;i.setAttribute('aria-expanded','false');i.removeAttribute('aria-activedescendant')};
const paint=()=>{l.innerHTML=hits.length?hits.map((x,k)=>'<div role="option" id="'+id+k+'" data-k="'+k+'" aria-selected="'+(k===at)+'">'+h(x)+'</div>').join(''):'<div class="muted" style="padding:7px 10px">No matches</div>';if(hits.length)i.setAttribute('aria-activedescendant',id+at)};
const open=async q=>{const mine=++n;const r=await api('GET','/api/fields?kind='+kind+'&q='+encodeURIComponent(q));if(mine!==n)return;hits=r;at=0;paint();l.hidden=false;i.setAttribute('aria-expanded','true')};
const pick=k=>{if(!hits[k])return;sel[key]=hits[k];i.value=hits[k];shut();preview()};
i.onclick=()=>{if(l.hidden){i.select();open('')}};i.oninput=()=>open(i.value);l.onmousedown=e=>e.preventDefault();l.onclick=e=>{const o=e.target.closest('[data-k]');if(o)pick(+o.dataset.k)};
i.onkeydown=e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(l.hidden)return open('');at=(at+(e.key==='ArrowDown'?1:hits.length-1))%(hits.length||1);paint()}else if(e.key==='Enter'){e.preventDefault();if(!l.hidden)pick(at)}else if(e.key==='Escape'&&!l.hidden){e.preventDefault();shut();i.value=sel[key]}};
i.onblur=()=>{shut();i.value=sel[key]};return()=>{i.value='';shut()}}
const cm=combo('m','metric','metric'),cs=combo('s','split','by');const seg=[...document.querySelectorAll('.seg button')];const days=n=>{sel.days=n;for(const b of seg)b.setAttribute('aria-checked',+b.dataset.d===n)};for(const b of seg)b.onclick=()=>{days(+b.dataset.d);preview()};
$('#add').onclick=()=>{sel={metric:'',by:'',days:7};cm();cs();days(7);preview();$('#d').showModal()};$('#no').onclick=()=>$('#d').close();
$('#ok').onclick=async()=>{$('#ok').disabled=true;const c=await api('POST',url,sel);$('#d').close();put(c);toast('Chart added to ${esc(b.name)}')}`),
    };
  },
};
