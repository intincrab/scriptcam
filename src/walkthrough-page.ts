import type { Screen, Tiles } from './walkthrough.ts';

export interface PageData {
  title: string;
  screens: Screen[];
  /** Data URLs. */
  images: string[];
  /** How each picture is put together from tiles of the images; without it each image is a whole picture. */
  tiles?: Tiles;
  accent: string;
  /** A CSS background for the page. */
  background: string;
  credit: boolean;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The walkthrough as one self-contained HTML document: no requests, works from a file or any host. */
export function walkthroughPage(data: PageData): string {
  // Inside <script>, only "</" could end it early.
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="scriptcam">
<title>${escapeHtml(data.title)}</title>
<style>${CSS}</style>
</head>
<body>
<main class="wt">
  <header class="bar">
    <h1>${escapeHtml(data.title)}</h1>
    <span class="count" aria-live="polite"></span>
  </header>
  <div class="progress" aria-hidden="true"><div></div></div>
  <div class="stage">
    <img class="shot" alt="">
    <img class="shot" alt="">
    <button class="hot" type="button"></button>
    <div class="tip" hidden>
      <p class="chapter"></p>
      <p class="text"></p>
      <p class="sub"></p>
      <div class="actions">
        <button class="back" type="button">Back</button>
        <span class="hint">Click the highlight</span>
        <button class="next" type="button">Next</button>
      </div>
    </div>
    <div class="card" hidden>
      <h2></h2>
      <p></p>
      <div class="actions"><button class="back" type="button">Back</button><button class="go" type="button"></button></div>
    </div>
  </div>
  <div class="under"></div>
  <footer class="credit" hidden><a href="https://www.npmjs.com/package/scriptcam" target="_blank" rel="noopener">Made with scriptcam</a></footer>
</main>
<script type="application/json" id="walkthrough">${json}</script>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

const CSS = `
*,*::before,*::after{box-sizing:border-box}
[hidden]{display:none!important}
html,body{margin:0;height:100%}
body{font:15px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,"Helvetica Neue",Arial,sans-serif;color:#fff;background:#17151f;-webkit-font-smoothing:antialiased}
.wt{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:20px 24px 16px;gap:10px}
.bar{width:var(--w);display:flex;align-items:baseline;justify-content:space-between;gap:16px}
.bar h1{margin:0;font-size:15px;font-weight:600;letter-spacing:.01em;text-shadow:0 1px 8px rgba(0,0,0,.35);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.count{font-size:13px;opacity:.85;font-variant-numeric:tabular-nums;text-shadow:0 1px 8px rgba(0,0,0,.35)}
.progress{width:var(--w);height:3px;border-radius:3px;background:rgba(255,255,255,.28);overflow:hidden}
.progress div{height:100%;width:0;background:#fff;border-radius:3px;transition:width .35s cubic-bezier(.2,.8,.2,1)}
.stage{position:relative;width:var(--w);aspect-ratio:var(--aspect,1.6);border-radius:14px;overflow:hidden;background:#0f0e16;box-shadow:0 24px 70px rgba(12,8,40,.45),0 2px 8px rgba(0,0,0,.2);cursor:default}
.shot{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .28s ease;user-select:none;-webkit-user-drag:none}
.shot.on{opacity:1}
.hot{position:absolute;padding:0;border:0;border-radius:9px;background:transparent;cursor:pointer;box-shadow:0 0 0 2.5px var(--accent),0 0 0 200vmax rgba(14,12,28,.24);transition:left .35s cubic-bezier(.2,.8,.2,1),top .35s cubic-bezier(.2,.8,.2,1),width .35s cubic-bezier(.2,.8,.2,1),height .35s cubic-bezier(.2,.8,.2,1),box-shadow .25s}
.hot.spot{box-shadow:0 0 0 2px rgba(255,255,255,.9),0 0 0 200vmax rgba(14,12,28,.55)}
.hot.next{cursor:default}
.hot::after{content:"";position:absolute;inset:-2px;border-radius:inherit;border:2.5px solid var(--accent);animation:pulse 1.6s ease-out infinite;pointer-events:none}
.hot.spot::after,.hot.next::after{display:none}
.hot:focus-visible{outline:3px solid #fff;outline-offset:4px}
.hot.nudge{animation:nudge .45s}
@keyframes pulse{0%{opacity:.9;transform:scale(1)}100%{opacity:0;transform:scale(1.18)}}
@keyframes nudge{0%,100%{transform:translateX(0)}25%{transform:translateX(-5px)}75%{transform:translateX(5px)}}
.tip{position:absolute;z-index:2;width:max-content;max-width:min(340px,calc(100% - 16px));padding:12px 14px 10px;border-radius:12px;background:var(--accent);color:#fff;box-shadow:0 10px 30px rgba(10,8,30,.35);transition:left .35s cubic-bezier(.2,.8,.2,1),top .35s cubic-bezier(.2,.8,.2,1),opacity .2s}
.tip::before{content:"";position:absolute;left:calc(var(--ax,50%) - 7px);width:14px;height:14px;background:inherit;transform:rotate(45deg);border-radius:2px}
.tip[data-side=above]::before{bottom:-6px}
.tip[data-side=below]::before{top:-6px}
.tip[data-side=inside]::before,.tip.flat::before{display:none}
.tip .chapter{margin:0 0 2px;font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;opacity:.78}
.tip .chapter:empty{display:none}
.tip .text{margin:0;font-size:15px;font-weight:600}
.tip .sub{margin:4px 0 0;font-size:14px;opacity:.88}
.tip .sub:empty{display:none}
.actions{display:flex;align-items:center;gap:10px;margin-top:10px}
.hint{flex:1;font-size:12px;opacity:.8}
.actions button{font:inherit;font-size:13px;font-weight:600;border:0;border-radius:8px;padding:6px 12px;cursor:pointer}
.actions .back{background:transparent;color:inherit;opacity:.8;padding:6px 4px}
.actions .back:hover{opacity:1}
.actions .next,.actions .go{margin-left:auto;background:#fff;color:#14121c}
.actions button:focus-visible{outline:2px solid #fff;outline-offset:2px}
.card{position:absolute;inset:0;z-index:3;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px;background:rgba(14,12,28,.62);backdrop-filter:blur(3px)}
.card.title{background:radial-gradient(ellipse at 50% 40%,color-mix(in srgb,var(--accent) 42%,#100e1a),#100e1a 75%)}
.card h2{margin:0;font-size:clamp(22px,3.4vw,38px);font-weight:700;letter-spacing:-.01em;max-width:24ch}
.card p{margin:10px 0 0;font-size:16px;opacity:.85;max-width:44ch}
.card p:empty{display:none}
.card .actions{margin-top:22px;gap:14px}
.card .go{margin-left:0;padding:9px 18px;font-size:14px}
.under{width:var(--w)}
.under .tip{position:static;max-width:none;width:100%}
.credit{font-size:12px;opacity:.75}
.credit a{color:inherit;text-decoration:none;text-shadow:0 1px 6px rgba(0,0,0,.4)}
.credit a:hover{text-decoration:underline}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`;

// Plain browser JavaScript: runs as is, so no TypeScript in here.
const SCRIPT = `
(() => {
  const data = JSON.parse(document.getElementById('walkthrough').textContent);
  const S = data.screens;
  const $ = (s, el = document) => el.querySelector(s);
  const root = document.documentElement;
  document.body.style.background = data.background;
  root.style.setProperty('--accent', data.accent);
  const stage = $('.stage'), hot = $('.hot'), tip = $('.tip'), card = $('.card'), under = $('.under');
  const shots = [...document.querySelectorAll('.shot')];
  if (data.credit) $('.credit').hidden = false;
  let i = 0, front = 0, touched = false;

  // The stage fills the window at the page's aspect ratio, leaving room for the bar and the tip.
  function size() {
    const a = (S[i] && S[i].aspect) || lastAspect;
    const room = innerHeight - 110 - (narrow() ? 150 : 0);
    const w = Math.max(240, Math.min(innerWidth - 48, room * a, 1400));
    root.style.setProperty('--w', w + 'px');
    root.style.setProperty('--aspect', String(a));
  }
  let lastAspect = (S.find((s) => s.aspect) || { aspect: 1.6 }).aspect;
  const narrow = () => innerWidth < 640;

  // A picture is put together from tiles of the images, each tile kept in the first image
  // that had it, or taken from an earlier picture a little higher or lower, as when the page scrolled.
  const T = data.tiles, layers = [], kept = [], urls = [];
  const step = (runs, r) => (runs[r] < 0 ? 3 : 2);
  const sources = new Set();
  if (T) T.from.forEach((runs) => { for (let r = 0; r < runs.length; r += step(runs, r)) if (runs[r] < 0) sources.add(-1 - runs[r]); });
  function layer(k) {
    if (!layers[k]) { const im = new Image(); im.src = data.images[k]; layers[k] = im.decode().then(() => im); }
    return layers[k];
  }
  function compose(n) {
    if (kept[n]) return kept[n];
    const runs = T.from[n], need = [];
    for (let r = 0; r < runs.length; r += step(runs, r)) need.push(runs[r] < 0 ? compose(-1 - runs[r]) : layer(runs[r]));
    const made = Promise.all(need).then((srcs) => {
      const c = document.createElement('canvas');
      c.width = T.width; c.height = T.height;
      const g = c.getContext('2d');
      const cols = Math.ceil(T.width / T.size);
      let t = 0;
      for (let r = 0, j = 0; r < runs.length; r += step(runs, r), j++) {
        const im = srcs[j], dy = runs[r] < 0 ? runs[r + 2] : 0;
        for (let left = runs[r + 1]; left > 0;) {
          const col = t % cols, k = Math.min(left, cols - col);
          const x = col * T.size, y = Math.floor(t / cols) * T.size;
          const w = Math.min(k * T.size, T.width - x), h = Math.min(T.size, T.height - y);
          g.drawImage(im, x, y + dy, w, h, x, y, w, h);
          t += k; left -= k;
        }
      }
      return c;
    });
    // Only pictures others take tiles from stay in memory.
    if (sources.has(n)) kept[n] = made;
    return made;
  }
  function picture(n) {
    if (!T) return Promise.resolve(data.images[n]);
    if (!urls[n]) urls[n] = compose(n).then((c) => new Promise((done) => c.toBlob((b) => done(URL.createObjectURL(b)))));
    return urls[n];
  }

  let wanted;
  function image(n) {
    wanted = n;
    if (n === undefined) return;
    picture(n).then((src) => {
      if (wanted !== n) return;
      const back = shots[1 - front];
      if (back.dataset.n === String(n) && back.classList.contains('on')) return;
      if (shots[front].dataset.n === String(n)) return;
      back.src = src;
      back.dataset.n = String(n);
      const swap = () => { back.classList.add('on'); shots[front].classList.remove('on'); front = 1 - front; };
      back.decode ? back.decode().then(swap, swap) : swap();
    });
  }

  function show(n) {
    i = Math.max(0, Math.min(S.length - 1, n));
    const s = S[i];
    if (s.aspect) lastAspect = s.aspect;
    size();
    history.replaceState(null, '', '#' + (i + 1));
    $('.count').textContent = (i + 1) + ' / ' + S.length;
    $('.progress div').style.width = ((i + 1) / S.length) * 100 + '%';
    if (s.kind === 'step') {
      image(s.image);
      card.hidden = true;
      $('.chapter', tip).textContent = s.chapter || '';
      $('.text', tip).textContent = s.text;
      $('.sub', tip).textContent = s.sub || '';
      $('.back', tip).style.visibility = i > 0 ? 'visible' : 'hidden';
      const click = s.action === 'click';
      $('.hint', tip).textContent = click ? 'Click the highlight' : '';
      $('.next', tip).hidden = click;
      tip.hidden = false;
      if (s.box) {
        const [x, y, w, h] = s.box;
        Object.assign(hot.style, { left: 'calc(' + x + '% - 6px)', top: 'calc(' + y + '% - 6px)', width: 'calc(' + w + '% + 12px)', height: 'calc(' + h + '% + 12px)' });
        hot.hidden = false;
        hot.className = 'hot' + (s.spot ? ' spot' : '') + (click ? '' : ' next');
        hot.setAttribute('aria-label', s.text);
        hot.tabIndex = click ? 0 : -1;
      } else hot.hidden = true;
      place();
      if (touched) (click ? hot : $('.next', tip)).focus({ preventScroll: true });
    } else {
      tip.hidden = true;
      hot.hidden = true;
      card.hidden = false;
      card.className = 'card' + (s.kind === 'title' ? ' title' : '');
      if (s.kind === 'title') { wanted = undefined; shots.forEach((el) => el.classList.remove('on')); }
      else image(s.image);
      $('h2', card).textContent = s.text;
      $('p', card).textContent = s.sub || '';
      $('.back', card).hidden = i === 0;
      const go = $('.go', card);
      go.textContent = s.kind === 'end' ? 'Start over' : i === 0 ? 'Start' : 'Continue';
      if (touched) go.focus({ preventScroll: true });
    }
    // Decode the next screen's image ahead.
    const nx = S[i + 1];
    if (nx && nx.image !== undefined) picture(nx.image);
  }

  // Beside the element: above it when it sits low, below when high, inside when it fills the page.
  function place() {
    const s = S[i];
    if (narrow()) { under.appendChild(tip); tip.classList.add('flat'); return; }
    if (tip.parentNode !== stage) stage.appendChild(tip);
    tip.classList.remove('flat');
    const W = stage.clientWidth, H = stage.clientHeight, tw = tip.offsetWidth, th = tip.offsetHeight;
    if (!s.box) {
      tip.dataset.side = 'inside';
      tip.style.left = (W - tw) / 2 + 'px';
      tip.style.top = H - th - 18 + 'px';
      return;
    }
    const [x, y, w, h] = s.box.map((v, k) => (v / 100) * (k % 2 ? H : W));
    const gap = 20, m = 10;
    const above = y - gap - th, below = y + h + gap;
    let side, top;
    if (above >= m && (y + h / 2 > H * 0.45 || below + th > H - m)) { side = 'above'; top = above; }
    else if (below + th <= H - m) { side = 'below'; top = below; }
    else { side = 'inside'; top = Math.max(m, Math.min(H - th - m, y + m)); }
    const left = Math.max(m, Math.min(W - tw - m, x + w / 2 - tw / 2));
    tip.dataset.side = side;
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
    tip.style.setProperty('--ax', Math.max(18, Math.min(tw - 18, x + w / 2 - left)) + 'px');
  }

  const next = () => { touched = true; show(i + 1 >= S.length ? 0 : i + 1); };
  const back = () => { touched = true; show(i - 1); };
  hot.addEventListener('click', (e) => { e.stopPropagation(); if (S[i].action === 'click') next(); });
  $('.next', tip).addEventListener('click', next);
  document.querySelectorAll('.back').forEach((b) => b.addEventListener('click', back));
  $('.go', card).addEventListener('click', next);
  // A click that misses the highlight points it out.
  stage.addEventListener('click', (e) => {
    if (S[i].kind !== 'step' || S[i].action !== 'click' || tip.contains(e.target)) return;
    hot.classList.remove('nudge');
    void hot.offsetWidth;
    hot.classList.add('nudge');
  });
  addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); next(); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); back(); }
    else if (e.key === 'Home') { e.preventDefault(); touched = true; show(0); }
  });
  addEventListener('resize', () => { size(); if (S[i].kind === 'step') place(); });
  addEventListener('hashchange', () => { const n = parseInt(location.hash.slice(1), 10); if (n && n - 1 !== i) show(n - 1); });
  show((parseInt(location.hash.slice(1), 10) || 1) - 1);
})();
`;
