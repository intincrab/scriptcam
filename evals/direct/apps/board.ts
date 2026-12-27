import { esc, page, type EvalApp, type State } from '../app.ts';

interface Card { [k: string]: string; id: string; title: string; column: string }
const cards = (db: State) => db.cards as unknown as Card[];
const COLUMNS = ['To do', 'Doing', 'Done'];

/** A board whose cards are dragged with the pointer, the way most board libraries do it. */
export const app: EvalApp = {
  name: 'board',
  seed: () => ({
    cards: [
      { id: 'c1', title: 'Write release notes', column: 'To do' },
      { id: 'c2', title: 'Update pricing page', column: 'To do' },
      { id: 'c3', title: 'Fix login timeout', column: 'Doing' },
      { id: 'c4', title: 'Fix login layout', column: 'Doing' },
      { id: 'c5', title: 'Rename workspace', column: 'Done' },
      { id: 'c6', title: 'New empty state', column: 'Done' },
    ],
  }),
  handle(req, db) {
    const list = cards(db);
    if (req.method === 'GET' && req.path === '/') {
      const cols = COLUMNS.map((c) => {
        const mine = list.filter((x) => x.column === c);
        return `<section class="col" data-col="${c}" aria-label="${c}"><h2>${c} <span class="tag">${mine.length}</span></h2>${mine.map((x) => `<article class="card item" data-id="${x.id}">${esc(x.title)}</article>`).join('')}</section>`;
      }).join('');
      return {
        html: page('Sprint board', `<style>.cols{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}.col{background:#eceff3;border-radius:8px;padding:14px;min-height:460px}.col h2{margin-top:0}.item{cursor:grab;user-select:none;touch-action:none}.item.drag{position:fixed;z-index:9;box-shadow:0 8px 24px #1c243040;cursor:grabbing;pointer-events:none}.col.over{outline:2px solid #1d4ed8}</style>
<header class="top"><b>Relay</b><a href="/">Sprint board</a></header><main><h1>Sprint board</h1><div class="cols">${cols}</div></main>`,
          `let g;document.addEventListener('pointerdown',e=>{const c=e.target.closest('.item');if(!c)return;const r=c.getBoundingClientRect();g={c,dx:e.clientX-r.left,dy:e.clientY-r.top,x:e.clientX,y:e.clientY,w:r.width,moves:0,on:false};e.preventDefault()});
document.addEventListener('pointermove',e=>{if(!g)return;g.moves++;if(!g.on&&Math.hypot(e.clientX-g.x,e.clientY-g.y)<6)return;if(!g.on){g.on=true;g.c.classList.add('drag');g.c.style.width=g.w+'px'}g.c.style.left=e.clientX-g.dx+'px';g.c.style.top=e.clientY-g.dy+'px';const o=document.elementFromPoint(e.clientX,e.clientY)?.closest('.col');for(const c of document.querySelectorAll('.col'))c.classList.toggle('over',c===o);g.o=o});
document.addEventListener('pointerup',async()=>{const d=g;g=null;if(!d||!d.on)return;for(const c of document.querySelectorAll('.col'))c.classList.remove('over');d.c.classList.remove('drag');d.c.removeAttribute('style');const from=d.c.closest('.col');if(!d.o||d.o===from)return;d.o.append(d.c);for(const c of document.querySelectorAll('.col'))c.querySelector('.tag').textContent=c.querySelectorAll('.item').length;await api('POST','/api/move',{id:d.c.dataset.id,column:d.o.dataset.col,moves:d.moves});toast('Moved to '+d.o.dataset.col)});`),
      };
    }
    if (req.method === 'POST' && req.path === '/api/move') {
      const c = list.find((x) => x.id === req.body.id);
      if (!c || !COLUMNS.includes(String(req.body.column))) return { status: 400, json: { error: 'No such card' } };
      c.column = String(req.body.column);
      return { json: { ok: true }, delay: 200 };
    }
    return undefined;
  },
};
