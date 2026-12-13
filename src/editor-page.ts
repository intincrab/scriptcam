/** The editor's page: plain HTML, CSS and script, talking to the server in editor.ts. */
export function editorPage(token: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>scriptcam edit</title>
<style>${CSS}</style>
</head>
<body>
<header class="top">
  <h1>scriptcam edit <span class="name"></span></h1>
  <span class="status" role="status" aria-live="polite"></span>
  <button type="button" class="ghost" data-act="reset">Undo all edits</button>
  <button type="button" class="primary" data-act="render" aria-keyshortcuts="Control+Enter Meta+Enter">Render</button>
</header>
<main class="layout">
  <section class="player">
    <video controls preload="auto" playsinline></video>
    <p class="clock"></p>
    <ul class="warnings" aria-live="polite"></ul>
  </section>
  <aside class="panel">
    <details open data-part="trim"><summary>Trim</summary>
      <p class="hint">Times are in seconds of the recording, which is <span class="len"></span> long. Play the video to a moment and press Set.</p>
      <div class="row"><label for="trim-start">Starts at</label><input id="trim-start" type="number" min="0" step="0.1"><button type="button" data-set="trim-start">Set</button></div>
      <div class="row"><label for="trim-end">Ends at</label><input id="trim-end" type="number" min="0" step="0.1"><button type="button" data-set="trim-end">Set</button></div>
    </details>
    <details open data-part="marks"><summary>Chapters</summary>
      <ol class="list marks"></ol>
      <button type="button" data-act="add-mark">Add a chapter here</button>
    </details>
    <details open data-part="zoom"><summary>Zoom</summary>
      <p class="hint">Untick an action to keep the camera wide for it.</p>
      <ol class="list zooms"></ol>
    </details>
    <details open data-part="callouts" hidden><summary>Callouts</summary><ol class="list callouts"></ol></details>
    <details open data-part="say" hidden><summary>Narration</summary>
      <p class="hint">Changed lines are spoken again in the take's voice.</p>
      <ol class="list says"></ol>
    </details>
    <details open data-part="look"><summary>Look</summary>
      <div class="row"><label><input type="checkbox" id="camera"> Zoom in on actions</label></div>
      <div class="row"><label for="max-zoom">Most zoom</label><input id="max-zoom" type="range" min="1.2" max="3" step="0.1"><output for="max-zoom"></output></div>
      <div class="row"><label><input type="checkbox" id="idle"> Speed up pauses</label></div>
      <div class="row"><label for="speed">Pause speed</label><input id="speed" type="range" min="2" max="12" step="1"><output for="speed"></output></div>
      <div class="row"><label><input type="checkbox" id="cursor"> Cursor and click ripples</label></div>
      <div class="row"><label><input type="checkbox" id="keys"> Shortcut keys</label></div>
      <div class="row"><label><input type="checkbox" id="captions"> Captions</label></div>
    </details>
  </aside>
</main>
<script>const TOKEN = ${JSON.stringify(token)};
${SCRIPT}</script>
</body>
</html>`;
}

const CSS = `
:root { color-scheme: light dark; --bg: #f6f6f8; --card: #fff; --line: #e2e2e8; --text: #1b1b22; --muted: #6b6b78; --accent: #5b4cf5; --warn: #9a5b00; }
@media (prefers-color-scheme: dark) { :root { --bg: #131318; --card: #1c1c23; --line: #2e2e38; --text: #ececf2; --muted: #9a9aa8; --accent: #8f84ff; --warn: #f0b45a; } }
* { box-sizing: border-box; }
body { margin: 0; font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--text); }
.top { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 12px; padding: 10px 18px; background: var(--card); border-bottom: 1px solid var(--line); }
.top h1 { font-size: 15px; margin: 0; font-weight: 600; }
.top .name { color: var(--muted); font-weight: 400; margin-left: 6px; }
.status { margin-left: auto; color: var(--muted); }
.status.dirty { color: var(--warn); }
button { font: inherit; padding: 6px 12px; border-radius: 8px; border: 1px solid var(--line); background: var(--card); color: var(--text); cursor: pointer; }
button:hover { border-color: var(--muted); }
button:disabled { opacity: .5; cursor: progress; }
button.primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
button.ghost { border-color: transparent; color: var(--muted); }
button:focus-visible, input:focus-visible, textarea:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.layout { display: grid; grid-template-columns: minmax(0, 1fr) 380px; gap: 18px; padding: 18px; align-items: start; }
@media (max-width: 900px) { .layout { grid-template-columns: 1fr; } }
.player { position: sticky; top: 70px; }
video { width: 100%; border-radius: 12px; background: #000; display: block; aspect-ratio: 16 / 9; }
.clock { color: var(--muted); font-variant-numeric: tabular-nums; margin: 8px 2px; }
.warnings { list-style: none; padding: 0; margin: 0; color: var(--warn); }
.warnings li { margin: 4px 0; }
.panel { display: flex; flex-direction: column; gap: 10px; }
details { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 4px 14px 12px; }
summary { cursor: pointer; font-weight: 600; padding: 8px 0; }
.hint { color: var(--muted); margin: 0 0 8px; font-size: 13px; }
.row { display: flex; align-items: center; gap: 8px; margin: 6px 0; }
.row > label:first-child:not(:has(input)) { width: 84px; color: var(--muted); }
.row input[type=number] { width: 90px; }
.row input[type=range] { flex: 1; }
output { width: 36px; text-align: right; font-variant-numeric: tabular-nums; color: var(--muted); }
input[type=number], input[type=text], textarea { font: inherit; padding: 5px 8px; border-radius: 7px; border: 1px solid var(--line); background: var(--bg); color: var(--text); }
textarea { width: 100%; resize: vertical; min-height: 54px; }
.list { list-style: none; padding: 0; margin: 0 0 8px; max-height: 340px; overflow: auto; }
.list li { display: flex; align-items: center; gap: 8px; padding: 5px 0; border-top: 1px solid var(--line); }
.list li:first-child { border-top: 0; }
.list li.stack { flex-direction: column; align-items: stretch; }
.list .t { font-variant-numeric: tabular-nums; color: var(--accent); background: none; border: 0; padding: 2px 4px; min-width: 52px; text-align: left; }
.list .t.off { color: var(--muted); text-decoration: line-through; }
.list input[type=text] { flex: 1; min-width: 0; }
.list .what { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.list .x { border: 0; color: var(--muted); padding: 2px 6px; }
`;

// Runs in the page. Plain JavaScript: no build step, nothing fetched but this server.
const SCRIPT = `
const $ = (s) => document.querySelector(s);
const video = $('video');
const api = (p, body) => fetch(p, { method: body ? 'POST' : 'GET', headers: { 'x-scriptcam-token': TOKEN, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
  .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || r.statusText); return j; });

let state, rendered, marks = [];
const s1 = (ms) => (ms / 1000).toFixed(1);
const clock = (ms) => { const s = Math.max(0, ms) / 1000; return Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0'); };

// The last render's timeline maps recording time (after its trim) to video time.
function toOutput(src) {
  const segs = state.render.timeline; const s = segs.find((g) => src <= g.src1) || segs[segs.length - 1];
  const span = s.src1 - s.src0; return span <= 0 ? s.out0 : s.out0 + ((src - s.src0) / span) * (s.out1 - s.out0);
}
function toSource(out) {
  const segs = state.render.timeline; const s = segs.find((g) => out <= g.out1) || segs[segs.length - 1];
  const span = s.out1 - s.out0; return span <= 0 ? s.src0 : s.src0 + ((out - s.out0) / span) * (s.src1 - s.src0);
}
const trimStart = () => (rendered.trim && rendered.trim.start) || 0;
const trimEnd = () => (rendered.trim && rendered.trim.end != null ? rendered.trim.end : state.recording.durationMs);
/** Where a moment of the recording is in the current video, or null when the trim left it out. */
function videoAt(recMs) {
  if (!state.render || recMs < trimStart() || recMs > trimEnd()) return null;
  return toOutput(recMs - trimStart());
}
const recordingNow = () => (state.render ? toSource(video.currentTime * 1000) + trimStart() : 0);

function timeButton(recMs) {
  const b = document.createElement('button'); b.type = 'button'; b.className = 't';
  b.textContent = clock(recMs);
  const at = videoAt(recMs);
  if (at == null) { b.classList.add('off'); b.title = 'Trimmed out'; }
  else { b.title = 'Play from here'; b.onclick = () => { video.currentTime = at / 1000; video.play(); }; }
  return b;
}
const quote = (s) => (s ? '"' + s + '"' : 'it');
function describe(e) {
  switch (e.kind) {
    case 'click': return 'Click ' + quote(e.target.label || e.target.tag);
    case 'type': return 'Type into ' + quote(e.target.label);
    case 'key': return 'Press ' + e.key + (e.target && e.target.label ? ' in ' + quote(e.target.label) : '');
    case 'change': return e.state === 'selected' ? 'Choose ' + quote(e.option) + ' in ' + quote(e.target.label) : (e.state === 'checked' ? 'Check ' : 'Uncheck ') + quote(e.target.label);
    case 'callout': return (e.style === 'spotlight' ? 'Spotlight on ' : 'Callout on ') + quote(e.target.label);
  }
}
const zoomable = (e) => ['click', 'type', 'change', 'callout'].includes(e.kind) || (e.kind === 'key' && e.target);

function li(...kids) { const l = document.createElement('li'); l.append(...kids); return l; }
function input(value, placeholder) { const i = document.createElement('input'); i.type = 'text'; i.value = value || ''; i.placeholder = placeholder || ''; return i; }

function drawMarks() {
  const ol = $('.marks'); ol.replaceChildren();
  marks.sort((a, b) => a.t - b.t);
  marks.forEach((m) => {
    const name = input(m.label, 'Chapter name'); name.setAttribute('aria-label', 'Chapter name');
    name.oninput = () => { m.label = name.value; dirty(); };
    const x = document.createElement('button'); x.type = 'button'; x.className = 'x'; x.textContent = '✕'; x.setAttribute('aria-label', 'Remove chapter');
    x.onclick = () => { marks = marks.filter((n) => n !== m); drawMarks(); dirty(); };
    ol.append(li(timeButton(m.t), name, x));
  });
  if (!marks.length) ol.append(li(Object.assign(document.createElement('span'), { className: 'hint', textContent: 'No chapters yet.' })));
}

function draw() {
  const r = state.recording, ed = state.edits, look = state.look || {};
  $('.name').textContent = state.name;
  $('.len').textContent = s1(r.durationMs) + ' s';
  $('#trim-start').value = ed.trim && ed.trim.start != null ? s1(ed.trim.start) : '';
  $('#trim-end').value = ed.trim && ed.trim.end != null ? s1(ed.trim.end) : '';
  $('#trim-start').placeholder = '0.0'; $('#trim-end').placeholder = s1(r.durationMs);
  marks = (ed.marks || r.events.filter((e) => e.kind === 'mark')).map((m) => ({ t: m.t, label: m.label }));
  drawMarks();

  const noZoom = new Set(ed.noZoom || []);
  const zo = $('.zooms'); zo.replaceChildren();
  r.events.forEach((e, i) => {
    if (!zoomable(e)) return;
    const box = document.createElement('input'); box.type = 'checkbox'; box.checked = !noZoom.has(i); box.dataset.i = i;
    box.setAttribute('aria-label', 'Zoom in on: ' + describe(e)); box.onchange = dirty;
    const what = Object.assign(document.createElement('span'), { className: 'what', textContent: describe(e), title: describe(e) });
    zo.append(li(box, timeButton(e.t), what));
  });

  const co = $('.callouts'); co.replaceChildren();
  r.events.forEach((e, i) => {
    if (e.kind !== 'callout') return;
    const c = (ed.callouts || {})[i] || {};
    const text = input(c.text != null ? c.text : e.text, 'No note'); text.dataset.i = i; text.setAttribute('aria-label', 'Callout note'); text.oninput = dirty;
    const keep = document.createElement('input'); keep.type = 'checkbox'; keep.checked = !c.remove; keep.dataset.keep = i; keep.setAttribute('aria-label', 'Show this callout'); keep.onchange = dirty;
    co.append(li(keep, timeButton(e.t), text));
  });
  $('[data-part=callouts]').hidden = !co.children.length;

  const sa = $('.says'); sa.replaceChildren();
  r.events.forEach((e, i) => {
    if (e.kind !== 'say') return;
    const s = (ed.say || {})[i];
    const text = document.createElement('textarea'); text.value = s ? s.text : e.text; text.dataset.i = i; text.dataset.was = e.text;
    text.setAttribute('aria-label', 'Spoken line'); text.oninput = dirty;
    const l = li(timeButton(e.t), text); l.className = 'stack'; sa.append(l);
  });
  $('[data-part=say]').hidden = !sa.children.length;

  const L = ed.look || {};
  const cam = L.camera !== undefined ? L.camera : look.camera;
  const idle = L.speedUpIdle !== undefined ? L.speedUpIdle : look.speedUpIdle;
  $('#camera').checked = cam !== false;
  $('#max-zoom').value = (cam && cam.maxZoom) || 1.8;
  $('#idle').checked = idle !== false;
  $('#speed').value = (idle && idle.speed) || 6;
  for (const k of ['cursor', 'keys', 'captions']) $('#' + k).checked = (L[k] !== undefined ? L[k] : look[k]) !== false;
  outputs();

  if (state.render) {
    const src = '/media/' + state.render.video + '&token=' + TOKEN;
    if (video.getAttribute('src') !== src) { const t = video.currentTime; video.src = src; video.currentTime = Math.min(t, state.render.durationMs / 1000); }
  }
  tick();
}

function outputs() {
  $('output[for=max-zoom]').textContent = Number($('#max-zoom').value).toFixed(1) + '×';
  $('output[for=speed]').textContent = $('#speed').value + '×';
  $('#max-zoom').disabled = !$('#camera').checked;
  $('#speed').disabled = !$('#idle').checked;
}

/** The edits as the form has them. */
function collect() {
  const r = state.recording, ed = state.edits;
  const out = { version: 1, recording: r.startedAt };
  const num = (id) => { const v = $(id).value.trim(); return v === '' ? undefined : Math.round(Number(v) * 1000); };
  const start = num('#trim-start'), end = num('#trim-end');
  if (start !== undefined || end !== undefined) out.trim = Object.assign({}, start !== undefined && { start }, end !== undefined && { end });
  const noZoom = [...document.querySelectorAll('.zooms input')].filter((b) => !b.checked).map((b) => Number(b.dataset.i));
  if (noZoom.length) out.noZoom = noZoom;
  const original = r.events.filter((e) => e.kind === 'mark');
  const same = original.length === marks.length && original.every((m, k) => m.t === marks[k].t && m.label === marks[k].label);
  if (!same || ed.marks) out.marks = marks.filter((m) => m.label.trim()).map((m) => ({ t: Math.round(m.t), label: m.label.trim() }));
  const callouts = {};
  document.querySelectorAll('.callouts li').forEach((l) => {
    const text = l.querySelector('input[type=text]'), keep = l.querySelector('input[type=checkbox]');
    const e = r.events[text.dataset.i];
    if (!keep.checked) callouts[text.dataset.i] = { remove: true };
    else if (text.value !== (e.text || '')) callouts[text.dataset.i] = { text: text.value };
  });
  if (Object.keys(callouts).length) out.callouts = callouts;
  const say = {};
  document.querySelectorAll('.says textarea').forEach((t) => { if (t.value.trim() && t.value.trim() !== t.dataset.was) say[t.dataset.i] = { text: t.value.trim() }; });
  if (Object.keys(say).length) out.say = say;
  const look = {}, base = state.look || {};
  const camOn = $('#camera').checked, maxZoom = Number($('#max-zoom').value);
  const baseZoom = (base.camera && base.camera.maxZoom) || 1.8;
  if (!camOn && base.camera !== false) look.camera = false;
  else if (camOn && (base.camera === false || Math.abs(maxZoom - baseZoom) > 0.001)) look.camera = { maxZoom };
  const idleOn = $('#idle').checked, speed = Number($('#speed').value);
  const baseSpeed = (base.speedUpIdle && base.speedUpIdle.speed) || 6;
  if (!idleOn && base.speedUpIdle !== false) look.speedUpIdle = false;
  else if (idleOn && (base.speedUpIdle === false || speed !== baseSpeed)) look.speedUpIdle = { speed };
  for (const k of ['cursor', 'keys', 'captions']) if ($('#' + k).checked !== (base[k] !== false)) look[k] = $('#' + k).checked;
  if (Object.keys(look).length) out.look = look;
  return out;
}

let isDirty = false;
function dirty() { isDirty = true; status('Changes not rendered yet', 'dirty'); }
function status(text, cls) { const s = $('.status'); s.textContent = text; s.className = 'status' + (cls ? ' ' + cls : ''); }
function warn(list) { $('.warnings').replaceChildren(...(list || []).map((w) => li(w))); }

async function go(body, label) {
  const buttons = document.querySelectorAll('.top button');
  buttons.forEach((b) => (b.disabled = true));
  status(label);
  warn([]);
  try {
    const res = await api('/api/render', body);
    state = res.state; rendered = state.edits; isDirty = false;
    draw();
    status('Rendered in ' + s1(res.ms) + ' s');
    warn(res.warnings);
  } catch (err) {
    status('Render failed', 'dirty'); warn([err.message]);
  } finally { buttons.forEach((b) => (b.disabled = false)); }
}

function tick() {
  if (!state || !state.render) { $('.clock').textContent = 'No render yet: press Render.'; return; }
  $('.clock').textContent = clock(video.currentTime * 1000) + ' of the video · ' + clock(recordingNow()) + ' of the recording';
}

document.addEventListener('click', (ev) => {
  const t = ev.target.closest('button'); if (!t) return;
  if (t.dataset.act === 'render') go({ edits: collect() }, 'Rendering…');
  if (t.dataset.act === 'reset' && confirm('Undo every edit and render the take as it was filmed?')) go({ reset: true }, 'Rendering without edits…');
  if (t.dataset.act === 'add-mark') { marks.push({ t: Math.round(recordingNow()), label: '' }); drawMarks(); dirty(); const ins = document.querySelectorAll('.marks input'); const m = marks.findIndex((x) => !x.label); if (ins[m]) ins[m].focus(); }
  if (t.dataset.set) { $('#' + t.dataset.set).value = s1(recordingNow()); dirty(); }
});
document.addEventListener('input', (ev) => { if (ev.target.matches('#trim-start, #trim-end, #max-zoom, #speed')) { outputs(); dirty(); } });
document.addEventListener('change', (ev) => { if (ev.target.matches('#camera, #idle, #cursor, #keys, #captions')) { outputs(); dirty(); } });
document.addEventListener('keydown', (ev) => { if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') { ev.preventDefault(); go({ edits: collect() }, 'Rendering…'); } });
window.addEventListener('beforeunload', (ev) => { if (isDirty) ev.preventDefault(); });
video.addEventListener('timeupdate', tick);

api('/api/state').then((s) => { state = s; rendered = s.edits; draw(); }).catch((err) => { status('Could not load the take', 'dirty'); warn([err.message]); });
`;
