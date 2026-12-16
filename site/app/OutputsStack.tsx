'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlipPlate } from './FlipPlate';
import { layerFiles } from './layerFiles';

// The files one take writes, drawn as an isometric stack of sheets with a gap between each. Every
// point is projected from world units, so strokes stay one pixel at any width. World axes: x runs
// to the lower right on screen, y to the lower left, z straight up; the viewer looks down from the
// corner with the largest x and y. When the stack comes into view the sheets land one at a time,
// from the ground up, and then a playhead runs along the video's filmstrip. Each sheet is a button:
// it stands up out of the stack with its file on it (FlipPlate.tsx).

type Box = { x: number; y: number; z: number; w: number; d: number; h: number };

const COS30 = Math.cos(Math.PI / 6);
const W = 120;
const D = 80;
const SHEET = 2.5;
const GAP = 21;
const FALL = 14;
const PAD = 8;
const STRIP = D - GAP + 3;
const FRAMES = 9;
// Each sheet starts this long after the one under it and takes LAND to settle.
const STAGGER = 0.16;
const LAND = 0.5;
const FRAME_TIME = 0.28;
// The drawing's labels are shorter than the list's, so they fit beside the stack.
const SHORT: Record<string, string> = {
  'steps.json': 'the steps, and what went wrong',
  'track.json': 'every action and its box',
  'captions.srt': 'what say() spoke',
};

const easeOut = (t: number) => 1 - (1 - t) ** 3;
const clamp = (t: number) => Math.min(1, Math.max(0, t));

function projector(width: number, column: number, count: number) {
  // Frame every sheet at its landed place and at the top of its fall.
  const boxes: Box[] = Array.from({ length: count }, (_, j) => [j * GAP, j * GAP + FALL]).flatMap((zs) =>
    zs.map((z) => ({ x: 0, y: 0, z, w: W, d: D, h: SHEET })),
  );
  const pts = boxes.flatMap(({ x, y, z, w, d, h }) =>
    [0, w].flatMap((dx) =>
      [0, d].flatMap((dy) => [0, h].map((dz) => [(x + dx - y - dy) * COS30, (x + dx + y + dy) / 2 - z - dz])),
    ),
  );
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = (width - column - 2 * PAD) / (maxX - minX);
  const ox = PAD - minX * scale;
  const oy = PAD - minY * scale;
  const r = (v: number) => Math.round(v * 100) / 100;
  const iso = (x: number, y: number, z: number): [number, number] => [
    r(ox + (x - y) * COS30 * scale),
    r(oy + ((x + y) / 2 - z) * scale),
  ];
  const line = (p: [number, number][], close = true) => 'M' + p.map((q) => q.join(' ')).join('L') + (close ? 'Z' : '');
  const face = (p: [number, number, number][]) => line(p.map(([x, y, z]) => iso(x, y, z)));
  const quad = (x: number, y: number, w: number, d: number, z: number) =>
    face([
      [x, y, z],
      [x + w, y, z],
      [x + w, y + d, z],
      [x, y + d, z],
    ]);
  const ring = (cx: number, cy: number, cz: number, radius: number) =>
    line(
      Array.from({ length: 24 }, (_, k) => {
        const a = (k / 24) * 2 * Math.PI;
        return iso(cx + radius * Math.cos(a), cy + radius * Math.sin(a), cz);
      }),
    );
  const slab = (z: number) => {
    const t = z + SHEET;
    return {
      left: face([
        [0, D, z],
        [W, D, z],
        [W, D, t],
        [0, D, t],
      ]),
      right: face([
        [W, 0, z],
        [W, D, z],
        [W, D, t],
        [W, 0, t],
      ]),
      edges:
        line([iso(0, D, z), iso(W, D, z), iso(W, 0, z)], false) +
        [
          [0, D],
          [W, D],
          [W, 0],
        ]
          .map(([x, y]) => line([iso(x, y, z), iso(x, y, t)], false))
          .join(''),
      top: quad(0, 0, W, D, t),
    };
  };
  return {
    view: { ox, oy, scale },
    iso,
    face,
    quad,
    ring,
    slab,
    scale,
    width,
    height: Math.ceil((maxY - minY) * scale + 2 * PAD),
  };
}

type Proj = ReturnType<typeof projector>;

// What each sheet shows in the strip the sheet above leaves in view: GAP deep along its front.
function detail(k: Proj, file: string, z: number, playhead: number | null) {
  const t = z + SHEET;
  const bar = (x: number, y: number, w: number, d: number, cls = 'iso-etch-fill') => (
    <path key={`${x}-${y}`} className={cls} d={k.quad(x, y, w, d, t)} />
  );
  if (file === 'video.mp4') {
    return (
      <>
        {bar(8, 8, W - 16, 52)}
        <path
          className="iso-acc-fill"
          d={k.face([
            [48, 26, t],
            [48, 50, t],
            [70, 38, t],
          ])}
        />
        {Array.from({ length: FRAMES }, (_, j) =>
          bar(8 + j * 12, STRIP + 2, 9, 7, j === playhead ? 'iso-acc-solid' : 'iso-acc-fill'),
        )}
      </>
    );
  }
  if (file.endsWith('.jpg')) return <>{Array.from({ length: 8 }, (_, j) => bar(8 + j * 13.5, STRIP + 1, 11, 9))}</>;
  if (file.endsWith('.html')) {
    return (
      <>
        {bar(8, STRIP, W - 16, 11)}
        <path className="iso-etch" d={[0, 1, 2].map((j) => k.ring(14 + j * 5, STRIP + 5.5, t, 1.4)).join('')} />
      </>
    );
  }
  // Text files: two lines of words, each a pair of bars.
  const words: Record<string, number[]> = {
    json: [56, 42, 64, 30],
    srt: [14, 48, 14, 36],
  };
  const [a, b, c, d] = words[file.endsWith('.srt') ? 'srt' : 'json'];
  const second = file.startsWith('track') ? [44, 58] : [c, d];
  return (
    <>
      {bar(8, STRIP + 2, a, 2.6)}
      {bar(12 + a, STRIP + 2, b, 2.6)}
      {bar(8, STRIP + 8, second[0], 2.6)}
      {bar(12 + second[0], STRIP + 8, second[1], 2.6)}
    </>
  );
}

export function OutputsStack({ files }: { files: string[][] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(516);
  // Seconds since the stack came into view; Infinity draws it finished.
  const [t, setT] = useState(Infinity);
  const [still, setStill] = useState(false);
  // The opened sheet; open turns false while it goes back, then the sheet is cleared, or the next
  // one, clicked while it was out, comes up.
  const [active, setActive] = useState<{ file: string; open: boolean; next?: string } | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const buttons = useRef<Record<string, SVGGElement | null>>({});

  const toggle = (file: string) =>
    setActive((a) => {
      if (!a) return { file, open: true };
      if (a.file === file) return { file, open: !a.open };
      return { ...a, open: false, next: file };
    });
  const close = useCallback(() => setActive((a) => (a && a.open ? { ...a, open: false } : a)), []);
  const closed = useCallback(() => {
    const a = activeRef.current;
    if (a?.next) return setActive({ file: a.next, open: true });
    if (a) buttons.current[a.file]?.focus({ preventScroll: true });
    setActive(null);
  }, []);

  // Esc or a click anywhere else puts the sheet back, while one is out or on its way back.
  const out = active !== null;
  useEffect(() => {
    if (!out) return;
    // Esc puts it back; the arrow keys go to the sheet above or below.
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return close();
      const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (!step) return;
      e.preventDefault();
      setActive((a) => {
        const i = a ? files.findIndex(([f]) => f === a.file) + step : -1;
        return a && a.open && files[i] ? { ...a, open: false, next: files[i][0] } : a;
      });
    };
    const down = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!t.closest('.flip-card') && !t.closest('.layer')) close();
    };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', down);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', down);
    };
  }, [out, close, files]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The sheets land the first time the stack is on screen; the playhead runs only while it is.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStill(true);
      return;
    }
    setT(0);
    let raf = 0;
    let last = 0;
    let clock = 0;
    let seen = false;
    const tick = (now: number) => {
      clock += Math.min(0.1, (now - (last || now)) / 1000);
      last = now;
      setT(clock);
      raf = requestAnimationFrame(tick);
    };
    const update = () => {
      cancelAnimationFrame(raf);
      last = 0;
      if (seen && !document.hidden) raf = requestAnimationFrame(tick);
    };
    const io = new IntersectionObserver(
      ([e]) => {
        seen = e.isIntersecting;
        update();
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    document.addEventListener('visibilitychange', update);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', update);
      cancelAnimationFrame(raf);
    };
  }, []);

  // Labels take what room the sheets leave between them: a name over its description, a name
  // alone, or nothing when even one line would not fit.
  const n = files.length;
  const { k, column, labels } = useMemo(() => {
    const full = Math.min(210, Math.round(width * 0.48));
    const roomy = projector(width, full, n);
    if (GAP * roomy.scale >= 30) return { k: roomy, column: full, labels: 'full' as const };
    const names = projector(width, 128, n);
    if (GAP * names.scale >= 16) return { k: names, column: 128, labels: 'names' as const };
    return { k: projector(width, 0, n), column: 0, labels: 'none' as const };
  }, [width, n]);
  const built = (n - 1) * STAGGER + LAND;
  const playhead = still ? null : t === Infinity ? 0 : t < built ? null : Math.floor((t - built) / FRAME_TIME) % FRAMES;
  const col = width - column + 18;

  // Painted from the ground up; the first file in the list is the top sheet.
  const layers = files.map(([file, what], i) => ({ file, what, j: n - 1 - i })).sort((a, b) => a.j - b.j);

  return (
    <div className="outputs-stack" ref={box}>
      <svg
        className={`iso${active ? ' has-open' : ''}`}
        viewBox={`0 0 ${k.width} ${k.height}`}
        width={k.width}
        height={k.height}
        role="group"
        aria-label="The files a take writes. Open one to see inside."
      >
        {layers.map(({ file, what, j }) => {
          const z = j * GAP;
          const p = t === Infinity ? 1 : easeOut(clamp((t - j * STAGGER) / LAND));
          const shown = t === Infinity ? 1 : clamp((t - j * STAGGER) / 0.12);
          const s = k.slab(z);
          const [ax, ay] = k.iso(W, D * 0.5, z + SHEET);
          const lift = -(1 - p) * FALL * k.scale;
          return (
            <g
              key={file}
              ref={(el) => {
                buttons.current[file] = el;
              }}
              className={`layer${active?.file === file ? ' is-active' : ''}`}
              role="button"
              tabIndex={0}
              aria-label={`Open ${file}`}
              aria-expanded={active?.file === file && active.open}
              onClick={() => toggle(file)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  toggle(file);
                }
              }}
            >
              <g
                className={file === 'video.mp4' ? 'iso-acc' : undefined}
                transform={`translate(0 ${lift.toFixed(2)})`}
                opacity={shown}
              >
                <g className="lift">
                  <path className="iso-left" d={s.left} />
                  <path className="iso-right" d={s.right} />
                  <path className="iso-edges" d={s.edges} />
                  <path className="iso-top" d={s.top} />
                  {detail(k, file, z, playhead)}
                </g>
              </g>
              {labels !== 'none' && (
                <g opacity={p}>
                  <line className="iso-leader" x1={ax} y1={ay} x2={col - 6} y2={ay} />
                  <circle className="iso-anchor" cx={ax} cy={ay} r={2.5} />
                  <text className="iso-value" x={col} y={labels === 'full' ? ay - 2 : ay + 4.5}>
                    {file}
                  </text>
                  {labels === 'full' && (
                    <text className="iso-name" x={col} y={ay + 14}>
                      {SHORT[file] ?? what}
                    </text>
                  )}
                </g>
              )}
            </g>
          );
        })}
      </svg>
      {active && (
        <FlipPlate
          key={active.file}
          view={k.view}
          file={active.file}
          data={layerFiles[active.file]}
          z0={(n - 1 - files.findIndex(([f]) => f === active.file)) * GAP}
          w={W}
          d={D}
          h={SHEET}
          card={{ width: k.width, cx: k.width / 2, cy: k.height / 2 }}
          open={active.open}
          accent={active.file === 'video.mp4'}
          onClose={close}
          onClosed={closed}
        />
      )}
    </div>
  );
}
