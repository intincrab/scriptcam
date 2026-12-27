import { esc, page, type EvalApp, type State } from '../app.ts';

interface Env { [k: string]: number | boolean; on: boolean; percent: number; publishedAt: number }
interface Flag { [k: string]: string | { [env: string]: Env }; key: string; name: string; envs: { [env: string]: Env } }
const flags = (db: State) => db.flags as unknown as Flag[];
const ENVS = ['Development', 'Staging', 'Production'];
const REGIONS = 3;
const REGION_MS = 2200;
const nav = '<header class="top"><b>Switchyard</b><a href="/">Flags</a><a href="/audit">Audit log</a></header>';
const flag = (key: string, name: string, dev: number, staging: number, production: number): Flag => ({
  key, name, envs: { Development: { on: true, percent: dev, publishedAt: 0 }, Staging: { on: true, percent: staging, publishedAt: 0 }, Production: { on: true, percent: production, publishedAt: 0 } },
});

/** Feature flags: an environment menu, a slider, a typed confirmation and a rollout that takes a few seconds. */
export const app: EvalApp = {
  name: 'h4',
  seed: () => ({
    flags: [
      flag('dark-mode', 'Dark mode', 100, 100, 100),
      flag('new-checkout-emails', 'New checkout emails', 100, 50, 0),
      flag('new-checkout', 'New checkout', 100, 50, 10),
      flag('smart-search', 'Smart search', 100, 0, 0),
    ] as unknown as State[],
  }),
  handle(req, db) {
    const list = flags(db);
    if (req.method === 'GET' && req.path === '/') {
      const rows = list.map((f) => `<tr><td><a href="/f/${f.key}">${esc(f.name)}</a></td><td><code>${f.key}</code></td>${ENVS.map((e) => `<td>${f.envs[e]!.on ? `${f.envs[e]!.percent}%` : 'Off'}</td>`).join('')}<td><button class="danger" onclick="api('POST','/api/flags/${f.key}/kill',{}).then(()=>location.reload())">Turn off</button></td></tr>`).join('');
      return { html: page('Flags', `<style>code{font-size:14px}</style>${nav}<main><h1>Feature flags</h1><table><tr><th>Name<th>Key${ENVS.map((e) => `<th>${e}`).join('')}<th></tr>${rows}</table></main>`) };
    }
    if (req.method === 'GET' && req.path === '/audit') return { html: page('Audit log', `${nav}<main><h1>Audit log</h1><div class="card">Nothing changed this week.</div></main>`) };
    const m = /^\/(?:api\/flags|f)\/([a-z-]+)(?:\/(kill|rollout))?$/.exec(req.path);
    const f = m && list.find((x) => x.key === m[1]);
    if (!m || !f) return undefined;
    if (req.method === 'POST' && m[2] === 'kill') {
      for (const e of Object.values(f.envs)) e.on = false;
      return { json: { ok: true }, delay: 300 };
    }
    const env = f.envs[String(req.method === 'GET' ? req.query.get('env') : req.body.env)];
    if (req.method === 'GET' && m[2] === 'rollout') {
      if (!env) return undefined;
      const done = env.publishedAt ? Math.min(REGIONS, Math.floor((Date.now() - env.publishedAt) / REGION_MS)) : REGIONS;
      return { delay: 350, json: { percent: env.percent, done, regions: REGIONS } };
    }
    if (req.method === 'POST' && m[2] === 'rollout') {
      const percent = Number(req.body.percent);
      if (!env || !(percent >= 0 && percent <= 100)) return { status: 400, json: { error: 'No such environment' } };
      env.percent = percent;
      env.publishedAt = Date.now();
      return { delay: 400, json: { ok: true } };
    }
    if (req.method !== 'GET' || !req.path.startsWith('/f/')) return undefined;
    return {
      html: page(f.name, `<style>.pr{position:relative}.menu{position:absolute;right:0;top:46px;background:#fff;border:1px solid #dde1e7;border-radius:8px;box-shadow:0 8px 24px #1c243030;padding:6px;z-index:9;width:200px}.menu button{display:block;width:100%;text-align:left;border:0}#val{font-size:40px;font-weight:700}
#bar{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#1c2430;color:#fff;border-radius:10px;padding:12px 14px 12px 20px;display:flex;gap:16px;align-items:center;box-shadow:0 8px 30px #1c243050}#bar[hidden]{display:none}#pub{font-size:17px;font-weight:600}.track{height:8px;border-radius:4px;background:#e8ebef;overflow:hidden}.track i{display:block;height:100%;width:0;background:#1a7f4b;transition:width .4s}</style>
${nav}<main><div class="row"><h1 class="grow">${esc(f.name)}</h1><div class="pr"><button id="eb" aria-haspopup="menu" aria-expanded="false">Environment: Staging ▾</button><div class="menu" role="menu" id="em" hidden>${ENVS.map((e) => `<button role="menuitem">${e}</button>`).join('')}</div></div></div>
<div class="card" id="c" aria-busy="true"><h2 style="margin-top:0" id="ct"></h2><div class="row"><span id="val"></span><span class="muted">of users get this feature</span></div><ui-slider style="display:block;margin:14px 0 6px"></ui-slider></div>
<div class="card" id="pc" hidden role="status"><p id="pub" style="margin-top:0"></p><div class="track"><i id="pi"></i></div></div></main>
<div id="bar" hidden><span>Unsaved changes</span><button id="undo" style="color:#1c2430">Discard</button><button class="primary" id="rev">Review changes</button></div>
<dialog id="d"><h2 style="margin-top:0" id="dt"></h2><p id="dd" style="font-size:17px"></p><form id="df"><div id="need"><label for="k">Type <code style="font-size:15px">${f.key}</code> to confirm</label><input id="k" autocomplete="off" style="width:100%"></div><p></p><div class="row"><button class="primary" id="ok">Publish</button><button type="button" id="no">Cancel</button></div></form></dialog>`,
        `customElements.define('ui-slider',class extends HTMLElement{constructor(){super();const r=this.attachShadow({mode:'open'});r.innerHTML='<style>.t{position:relative;height:28px;cursor:pointer;touch-action:none}.t::before{content:"";position:absolute;left:0;right:0;top:11px;height:6px;border-radius:3px;background:#dde1e7}.f{position:absolute;left:0;top:11px;height:6px;border-radius:3px;background:#1d4ed8}.k{position:absolute;top:3px;width:22px;height:22px;margin-left:-11px;border-radius:50%;background:#fff;border:2px solid #1d4ed8;box-sizing:border-box}.k:focus{outline:3px solid #a9c0f7}</style><div class="t"><div class="f"></div><div class="k" role="slider" tabindex="0" aria-label="Rollout percentage" aria-valuemin="0" aria-valuemax="100"></div></div>';
const t=r.querySelector('.t'),k=r.querySelector('.k');const at=e=>{const b=t.getBoundingClientRect();this.set((e.clientX-b.left)/b.width*100,true)};t.onpointerdown=e=>{t.setPointerCapture(e.pointerId);at(e);k.focus();e.preventDefault()};t.onpointermove=e=>{if(t.hasPointerCapture(e.pointerId))at(e)};
k.onkeydown=e=>{const s={ArrowRight:5,ArrowUp:5,ArrowLeft:-5,ArrowDown:-5,PageUp:10,PageDown:-10,Home:-100,End:100}[e.key];if(s){e.preventDefault();this.set(this.value+s,true)}}}
set(v,user){this.value=Math.max(0,Math.min(100,Math.round(v/5)*5));const k=this.shadowRoot.querySelector('.k');k.style.left=this.value+'%';this.shadowRoot.querySelector('.f').style.width=this.value+'%';k.setAttribute('aria-valuenow',this.value);k.setAttribute('aria-valuetext',this.value+'%');if(user)this.dispatchEvent(new Event('change'))}});
const s=$('ui-slider');let env='Staging',saved=0,seq=0;const url='/api/flags/${f.key}/rollout';
const draw=()=>{$('#val').textContent=s.value+'%';$('#bar').hidden=s.value===saved};s.addEventListener('change',draw);
async function load(){const mine=++seq;$('#eb').textContent='Environment: '+env+' ▾';$('#ct').textContent='Rollout in '+env;$('#c').style.opacity=.4;$('#c').inert=true;$('#pc').hidden=true;$('#bar').hidden=true;const r=await api('GET',url+'?env='+env);if(mine!==seq)return;saved=r.percent;s.set(saved);draw();$('#c').style.opacity=1;$('#c').inert=false;$('#c').removeAttribute('aria-busy')}
const em=o=>{$('#em').hidden=!o;$('#eb').setAttribute('aria-expanded',o)};$('#eb').onclick=()=>em($('#em').hidden);document.addEventListener('click',e=>{if(!e.target.closest('.pr'))em(false)});$('#em').onclick=e=>{const b=e.target.closest('button');if(b){env=b.textContent;em(false);load()}};
$('#undo').onclick=()=>{s.set(saved);draw()};const gate=()=>{$('#ok').disabled=env==='Production'&&$('#k').value.trim()!=='${f.key}'};$('#k').oninput=gate;$('#no').onclick=()=>$('#d').close();
$('#rev').onclick=()=>{$('#dt').textContent='Publish to '+env+'?';$('#dd').textContent='The rollout goes from '+saved+'% to '+s.value+'% of users.';$('#need').hidden=env!=='Production';$('#k').value='';gate();$('#d').showModal()};
$('#df').onsubmit=async e=>{e.preventDefault();$('#ok').disabled=true;const to=s.value,where=env,mine=seq;await api('POST',url,{env:where,percent:to});saved=to;draw();$('#d').close();$('#pc').hidden=false;$('#pi').style.width='0';$('#pub').textContent='Publishing to '+where+'…';
while(mine===seq){const r=await api('GET',url+'?env='+where);if(mine!==seq)return;$('#pi').style.width=r.done/r.regions*100+'%';if(r.done>=r.regions){$('#pub').textContent='Rollout complete: '+to+'% of users in '+where;return}$('#pub').textContent='Publishing to '+where+'… '+r.done+' of '+r.regions+' regions';await new Promise(f=>setTimeout(f,500))}};load()`),
    };
  },
};
