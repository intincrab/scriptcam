import { esc, page, type EvalApp, type State } from '../app.ts';

interface Dish { [k: string]: string | number | boolean; id: string; section: string; name: string; about: string; price: number; available: boolean }
const dishes = (db: State, which: 'draft' | 'live') => db[which] as unknown as Dish[];
const SECTIONS = ['Starters', 'Pizza', 'Desserts'];
const money = (n: number) => `$${n.toFixed(2)}`;
const dish = (id: string, section: string, name: string, about: string, price: number): Dish => ({ id, section, name, about, price, available: true });
const menu = () => [
  dish('olives', 'Starters', 'Warm olives', 'Orange, chilli, bay', 6),
  dish('burrata', 'Starters', 'Burrata', 'Peas, mint, toast', 13),
  dish('marinara', 'Pizza', 'Marinara', 'Tomato, garlic, oregano', 11),
  dish('diavola', 'Pizza', 'Diavola', 'Spicy salami, honey', 16),
  dish('margherita', 'Pizza', 'Margherita', 'Tomato, mozzarella, basil', 12.5),
  dish('tiramisu', 'Desserts', 'Tiramisu', 'Coffee, mascarpone, cocoa', 9),
  dish('gelato', 'Desserts', 'Tiramisu gelato', 'Two scoops', 7),
  dish('lemon', 'Desserts', 'Lemon tart', 'Crème fraîche', 8.5),
];

/** A restaurant's menu: prices edited in place, a switch per dish, and changes that guests see once published. */
export const app: EvalApp = {
  name: 'k2',
  seed: () => ({ draft: menu() as unknown as State[], live: menu() as unknown as State[] }),
  handle(req, db) {
    const draft = dishes(db, 'draft');
    const live = dishes(db, 'live');
    const changes = () => draft.filter((d) => { const was = live.find((x) => x.id === d.id)!; return was.price !== d.price || was.available !== d.available; }).length;
    if (req.method === 'GET' && req.path === '/menu') {
      const body = SECTIONS.map((s) => `<h2>${s}</h2>${live.filter((d) => d.section === s).map((d) => `<div class="d${d.available ? '' : ' out'}"><div class="row"><b>${esc(d.name)}</b><span class="grow"></span>${d.available ? `<span>${money(d.price)}</span>` : '<span class="so">Sold out today</span>'}</div><div class="muted">${esc(d.about)}</div></div>`).join('')}`).join('');
      return { html: page('Osteria Lume', `<style>body{background:#fffdf8}main{max-width:520px;padding-top:18px}h1{text-align:center;margin-bottom:4px}h2{border-bottom:1px solid #d9cfba;margin:14px 0 6px}.d{padding:4px 0;font-size:16px;line-height:1.35}.d .muted{font-size:14px}.out b{color:#5b6675}.so{color:#b42318;font-weight:600}</style><main><h1>Osteria Lume</h1>${body}</main>`) };
    }
    if (req.method === 'GET' && req.path === '/') {
      const rows = SECTIONS.map((s) => `<h2>${s}</h2><div class="card list">${draft.filter((d) => d.section === s).map((d) => {
        const was = live.find((x) => x.id === d.id)!;
        return `<div class="row it" data-id="${d.id}" role="group" aria-label="${esc(d.name)}"><b class="nm">${esc(d.name)}</b><span class="pr"><button class="p" aria-label="Edit price of ${esc(d.name)}, ${money(d.price)}">${money(d.price)}</button></span><span class="muted was">${was.price === d.price ? '' : `was ${money(was.price)}`}</span><span class="grow"></span><span class="st">${d.available ? 'Available' : 'Sold out'}</span><button class="sw" role="switch" aria-checked="${d.available}" aria-label="${esc(d.name)} available"></button></div>`;
      }).join('')}</div>`).join('');
      return {
        html: page('Menu', `<style>main{max-width:820px;padding-top:18px;padding-bottom:90px}h1{margin:0}h2{margin:14px 0 6px;font-size:16px}.list{padding:4px 16px;margin:0}.it{height:44px;border-bottom:1px solid #eef0f3}.it:last-child{border:0}.nm{width:150px}.pr{width:130px}.p{border-color:transparent;padding:5px 10px}.p:hover{border-color:#c5ccd6}.pr input{width:88px;padding:4px 9px}
.sw{width:42px;height:24px;border-radius:12px;padding:0;border:0;background:#aab3bf;position:relative}.sw:hover{background:#98a2af}.sw::after{content:"";position:absolute;left:3px;top:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:left .15s}.sw[aria-checked=true]{background:#1a7f4b}.sw[aria-checked=true]::after{left:21px}
#bar{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);background:#fff;border:1px solid #c5ccd6;border-radius:10px;box-shadow:0 8px 30px #1c243030;padding:10px 12px 10px 20px;display:flex;gap:16px;align-items:center}</style>
<header class="top"><b>Tableside</b><a href="/">Menu</a><a href="/hours">Opening hours</a><span class="grow"></span><a href="/menu">View guest menu</a></header><main><h1>Menu</h1>${rows}</main>
<div id="bar"><span id="bn" role="status"></span><button class="primary" id="pub">Publish</button></div>`,
          `const live=${JSON.stringify(Object.fromEntries(live.map((d) => [d.id, d.price])))};const usd=n=>'$'+n.toFixed(2);
const bar=n=>{$('#bn').textContent=n?n+(n===1?' unpublished change':' unpublished changes'):'Guests see the latest menu';$('#pub').disabled=!n};bar(${changes()});
const save=async(row,patch)=>{const r=await api('PATCH','/api/dishes/'+row.dataset.id,patch);bar(r.changes);return r.dish};
for(const row of document.querySelectorAll('.it')){const b=row.querySelector('.p'),name=row.querySelector('.nm').textContent,sw=row.querySelector('.sw');
b.onclick=()=>{const i=document.createElement('input');i.inputMode='decimal';i.setAttribute('aria-label','Price of '+name);i.value=b.textContent.slice(1);b.hidden=true;b.after(i);i.focus();i.select();let over=false;
const end=async keep=>{if(over)return;over=true;const v=Number(i.value.replace(/[$\\s]/g,'').replace(',','.'));if(keep&&i.value.trim()&&v>=0&&usd(v)!==b.textContent){const d=await save(row,{price:Math.round(v*100)/100});b.textContent=usd(d.price);b.setAttribute('aria-label','Edit price of '+name+', '+usd(d.price));row.querySelector('.was').textContent=d.price===live[d.id]?'':'was '+usd(live[d.id])}i.remove();b.hidden=false};
i.onkeydown=e=>{if(e.key==='Enter')end(true);if(e.key==='Escape')end(false)};i.onblur=()=>end(true)};
sw.onclick=async()=>{const d=await save(row,{available:sw.getAttribute('aria-checked')!=='true'});sw.setAttribute('aria-checked',d.available);row.querySelector('.st').textContent=d.available?'Available':'Sold out'}}
$('#pub').onclick=async()=>{$('#pub').disabled=true;$('#bn').textContent='Publishing…';await api('POST','/api/publish',{});for(const d of document.querySelectorAll('.it')){live[d.dataset.id]=Number(d.querySelector('.p').textContent.slice(1));d.querySelector('.was').textContent=''}bar(0)}`),
      };
    }
    if (req.method === 'GET' && req.path === '/hours') return { html: page('Opening hours', '<header class="top"><b>Tableside</b><a href="/">Menu</a><a href="/hours">Opening hours</a></header><main><h1>Opening hours</h1><div class="card">Tuesday to Sunday, 17:00 to 23:00</div></main>') };
    if (req.method === 'POST' && req.path === '/api/publish') {
      db.live = structuredClone(db.draft!);
      return { delay: 700, json: { ok: true } };
    }
    const m = /^\/api\/dishes\/([a-z]+)$/.exec(req.path);
    const d = m && draft.find((x) => x.id === m[1]);
    if (req.method !== 'PATCH' || !d) return undefined;
    if (typeof req.body.price === 'number' && req.body.price >= 0) d.price = req.body.price;
    if (typeof req.body.available === 'boolean') d.available = req.body.available;
    return { delay: 250, json: { dish: { ...d }, changes: changes() } };
  },
};
