import { page, type EvalApp, type State } from '../app.ts';

interface Booking { [k: string]: string | number; minutes: number; date: string; time: string; name: string; email: string }
const bookings = (db: State) => db.bookings as unknown as Booking[];

// Free and taken start times, the same on every open day, by length of call.
const SLOTS: Record<number, { time: string; free: boolean }[]> = {
  15: [['9:15 AM', 1], ['10:00 AM', 1], ['11:45 AM', 0], ['1:15 PM', 0], ['1:45 PM', 1], ['3:15 PM', 1], ['4:45 PM', 1]].map(([time, free]) => ({ time: String(time), free: !!free })),
  30: [['9:00 AM', 1], ['10:30 AM', 1], ['11:30 AM', 0], ['1:00 PM', 0], ['1:30 PM', 0], ['2:30 PM', 1], ['3:30 PM', 1], ['4:30 PM', 1]].map(([time, free]) => ({ time: String(time), free: !!free })),
  60: [['9:00 AM', 0], ['10:00 AM', 1], ['1:00 PM', 0], ['3:00 PM', 1]].map(([time, free]) => ({ time: String(time), free: !!free })),
};

/** A company site whose booking widget is an embedded frame: length, month calendar, free times, details. */
export const app: EvalApp = {
  name: 'h1',
  seed: () => ({ bookings: [] }),
  handle(req, db) {
    if (req.method === 'GET' && req.path === '/') {
      return {
        html: page('Tidewater', `<style>.hero{padding:56px 0 40px;max-width:640px}.hero h1{font-size:44px;line-height:1.1}.hero p{font-size:18px}.cols{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
#d{width:min(940px,94vw);height:min(620px,92vh);padding:0;overflow:hidden}#d iframe{width:100%;height:100%;border:0;display:block}#d .x{position:absolute;right:14px;top:12px}</style>
<header class="top"><b>Tidewater</b><a href="/">Product</a><a href="/pricing">Pricing</a><span class="grow"></span><button id="book">Book a demo</button></header>
<main><div class="hero"><h1>Stock counts that are right every morning</h1><p class="muted">Tidewater keeps every warehouse shelf and spreadsheet in step, so nobody counts boxes twice.</p></div>
<div class="cols"><div class="card"><b>Live counts</b><p class="muted">From scanners you already own.</p></div><div class="card"><b>Low-stock alerts</b><p class="muted">Before a shelf runs out.</p></div><div class="card"><b>One report</b><p class="muted">For every site you run.</p></div></div></main>
<dialog id="d" aria-label="Book a demo"><button class="x" aria-label="Close">✕</button></dialog>`,
          `const d=$('#d');$('#book').onclick=()=>{if(!d.querySelector('iframe')){const f=document.createElement('iframe');f.title='Booking';f.src='/embed/demo';d.prepend(f)}d.showModal()};d.querySelector('.x').onclick=()=>d.close()`),
      };
    }
    if (req.method === 'GET' && req.path === '/pricing') return { html: page('Pricing', '<header class="top"><b>Tidewater</b><a href="/">Product</a><a href="/pricing">Pricing</a></header><main><h1>Pricing</h1><div class="card">$49 a month for each warehouse.</div></main>') };
    if (req.method === 'GET' && req.path === '/embed/demo') {
      return {
        delay: 500,
        html: page('Booking', `<style>body{background:#fff}main{padding:24px 28px;max-width:none}h1{font-size:22px;margin-bottom:12px}.seg button[aria-checked=true]{background:#1c2430;color:#fff}.two{display:grid;grid-template-columns:1fr 330px;gap:32px;margin-top:18px}
.cal{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;text-align:center}.cal span{font-size:13px;color:#5b6675;padding:4px 0}.cal button{border:0;padding:9px 0;border-radius:6px}.cal button:not(:disabled){background:#e7edfd;color:#1d3fa8;font-weight:600}.cal button[aria-pressed=true]{background:#1d4ed8!important;color:#fff!important}
.slots{display:grid;grid-template-columns:1fr 1fr;gap:8px}.slots button:disabled{text-decoration:line-through}h3{font-size:14px;color:#5b6675;margin:12px 0 6px}#sum{font-size:18px;font-weight:600}</style>
<main><section id="pick"><h1>Book a demo with Tidewater</h1><div class="row seg" role="radiogroup" aria-label="Length">${[15, 30, 60].map((m) => `<button role="radio" data-m="${m}" aria-checked="${m === 15}">${m} min</button>`).join('')}</div>
<div class="two"><div><div class="row" style="margin-bottom:10px"><b class="grow" id="month" aria-live="polite"></b><button id="prev" aria-label="Previous month">‹</button><button id="next" aria-label="Next month">›</button></div><div class="cal" id="cal"></div></div><div id="times"><p class="muted">Pick a day to see free times.</p></div></div></section>
<section id="details" hidden><h1>Your details</h1><p id="sum"></p><form id="f" style="max-width:420px"><label for="n">Full name</label><input id="n" required style="width:100%"><label for="e">Work email</label><input id="e" type="email" required style="width:100%"><p></p><div class="row"><button class="primary" id="go">Confirm booking</button><button type="button" id="back">Back</button></div></form></section>
<section id="done" hidden><h1>You're booked</h1><p id="dsum" style="font-size:20px;font-weight:600"></p><p id="who" style="font-size:16px"></p></section></main>`,
          `const M=['January','February','March','April','May','June','July','August','September','October','November','December'],D=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const today=new Date(2027,1,22);let y=2027,m=1,mins=15,day=null,time=null,req=0;
const label=d=>D[d.getDay()]+', '+M[d.getMonth()]+' '+d.getDate();const iso=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
function cal(){$('#month').textContent=M[m]+' '+y;$('#prev').disabled=y===2027&&m===1;$('#next').disabled=y===2027&&m===5;const n=new Date(y,m+1,0).getDate();let s=['Su','Mo','Tu','We','Th','Fr','Sa'].map(x=>'<span>'+x+'</span>').join('')+'<i></i>'.repeat(new Date(y,m,1).getDay());
for(let i=1;i<=n;i++){const d=new Date(y,m,i),off=d<=today||d.getDay()%6===0;s+='<button data-d="'+i+'" aria-label="'+label(d)+'" aria-pressed="'+(!!day&&+d===+day)+'"'+(off?' disabled':'')+'>'+i+'</button>'}$('#cal').innerHTML=s}
async function times(){if(!day)return;const mine=++req;$('#times').innerHTML='<b>'+label(day)+'</b><p class="muted">Loading times…</p>';const r=await api('GET','/api/slots?date='+iso(day)+'&minutes='+mins);if(mine!==req)return;
const g=(t,p)=>'<h3>'+t+'</h3><div class="slots">'+r.filter(s=>s.time.endsWith(p)).map(s=>'<button data-t="'+s.time+'"'+(s.free?'':' disabled title="Taken"')+'>'+s.time+'</button>').join('')+'</div>';$('#times').innerHTML='<b>'+label(day)+'</b>'+g('Morning','AM')+g('Afternoon','PM')}
document.querySelector('.seg').onclick=e=>{const b=e.target.closest('[data-m]');if(!b)return;mins=+b.dataset.m;for(const x of document.querySelectorAll('[data-m]'))x.setAttribute('aria-checked',x===b);times()};
$('#next').onclick=()=>{m++;cal()};$('#prev').onclick=()=>{m--;cal()};$('#cal').onclick=e=>{const b=e.target.closest('[data-d]');if(!b||b.disabled)return;day=new Date(y,m,+b.dataset.d);cal();times()};
const sum=()=>mins+' min · '+label(day)+' · '+time;const view=v=>{for(const s of ['pick','details','done'])$('#'+s).hidden=s!==v};
$('#times').onclick=e=>{const b=e.target.closest('[data-t]');if(!b||b.disabled)return;time=b.dataset.t;$('#sum').textContent=sum();view('details')};$('#back').onclick=()=>view('pick');
$('#f').onsubmit=async e=>{e.preventDefault();$('#go').disabled=true;$('#go').textContent='Booking…';await api('POST','/api/bookings',{minutes:mins,date:iso(day),time,name:$('#n').value,email:$('#e').value});$('#dsum').textContent=sum();$('#who').textContent='A calendar invite is on its way to '+$('#e').value;view('done')};cal()`),
      };
    }
    if (req.method === 'GET' && req.path === '/api/slots') return { delay: 700, json: (SLOTS[Number(req.query.get('minutes'))] ?? []).map((s) => ({ ...s })) };
    if (req.method === 'POST' && req.path === '/api/bookings') {
      const b = req.body;
      if (!SLOTS[Number(b.minutes)]?.some((s) => s.time === b.time && s.free)) return { status: 409, json: { error: 'That time was just taken' } };
      bookings(db).push({ minutes: Number(b.minutes), date: String(b.date), time: String(b.time), name: String(b.name ?? '').trim(), email: String(b.email ?? '').trim() });
      return { delay: 900, json: { ok: true } };
    }
    return undefined;
  },
};
