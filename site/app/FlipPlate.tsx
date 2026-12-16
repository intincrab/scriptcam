'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LayerFile } from './layerFiles';

// One sheet of the drawing, lifted out of the stack and stood up to face the reader with its file
// on it. The drawing is a parallel (isometric) projection, so a sheet in any pose projects to a
// parallelogram: each frame rotates the sheet in world space, projects its corners for the edges,
// and gives the file's content the 2D matrix that lands it on the sheet's face. The text stays
// real text, sharp at the end, with no 3D library.

export type View = { ox: number; oy: number; scale: number };
type V3 = [number, number, number];

const COS30 = Math.cos(Math.PI / 6);
const TILT = -Math.atan(Math.SQRT2); // stands the sheet up until its face meets the eye: -54.7°
const TURN = -Math.PI / 4; // and turns it toward the corner the eye looks from
const EYE: V3 = [1 / Math.sqrt(3), 1 / Math.sqrt(3), 1 / Math.sqrt(3)];
const OPEN_S = 0.85;
const CLOSE_S = 0.55;

const clamp = (t: number) => Math.min(1, Math.max(0, t));
const seg = (p: number, a: number, b: number) => clamp((p - a) / (b - a));
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeOutBack = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Quiet colouring: keys, punctuation and the counters and times of a caption file recede, so the
// values read first.
function tint(text: string) {
  if (!/^[[{]/.test(text)) {
    return text.split('\n').map((line, i) => (
      <span key={i} className={/^\d+$|-->/.test(line) ? 'tk' : undefined}>
        {line + '\n'}
      </span>
    ));
  }
  // JSON goes line by line, so a long line that wraps carries on under its own key.
  return text.split('\n').map((line, i) => {
    const indent = line.length - line.trimStart().length;
    const out: ReactNode[] = [];
    const re = /("(?:[^"\\]|\\.)*")(\s*:)?|([{}[\],])/g;
    const body = line.trimStart();
    let last = 0;
    for (let m; (m = re.exec(body));) {
      out.push(body.slice(last, m.index));
      out.push(
        m[1] && !m[2] ? (
          m[1]
        ) : (
          <span key={m.index} className="tk">
            {m[3] ?? m[1] + m[2]}
          </span>
        ),
      );
      last = re.lastIndex;
    }
    out.push(body.slice(last));
    return (
      <span key={i} className="ln" style={{ paddingLeft: `${indent + 2}ch`, textIndent: '-2ch' }}>
        {out}
      </span>
    );
  });
}

// The rotation as a function: first about x (the sheet stands up), then about z (it turns).
function rotate(phi: number, psi: number) {
  const [cp, sp, cs, ss] = [Math.cos(phi), Math.sin(phi), Math.cos(psi), Math.sin(psi)];
  return ([x, y, z]: V3): V3 => {
    const [y1, z1] = [y * cp - z * sp, y * sp + z * cp];
    return [x * cs - y1 * ss, x * ss + y1 * cs, z1];
  };
}

export function FlipPlate({
  view,
  file,
  data,
  z0,
  w,
  d,
  h,
  card,
  open,
  accent,
  onClose,
  onClosed,
}: {
  view: View;
  file: string;
  data: LayerFile;
  z0: number;
  w: number;
  d: number;
  h: number;
  card: { width: number; cx: number; cy: number };
  open: boolean;
  accent: boolean;
  onClose: () => void;
  onClosed: () => void;
}) {
  const [p, setP] = useState(0);
  const pRef = useRef(0);
  const cardRef = useRef<HTMLDivElement>(null);

  // Runs the pose toward 1 while open and back to 0 when closed, then hands the sheet back.
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      pRef.current = open ? 1 : 0;
      setP(pRef.current);
      if (!open) onClosed();
      return;
    }
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      const dt = last ? (now - last) / 1000 : 0;
      last = now;
      const next = clamp(pRef.current + (open ? dt / OPEN_S : -dt / CLOSE_S));
      pRef.current = next;
      setP(next);
      if (open ? next < 1 : next > 0) raf = requestAnimationFrame(tick);
      else if (!open) onClosed();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [open, onClosed]);

  useEffect(() => {
    if (open) cardRef.current?.focus({ preventScroll: true });
  }, [open]);

  const { ox, oy, scale } = view;
  const proj = ([x, y, z]: V3): [number, number] => [ox + (x - y) * COS30 * scale, oy + ((x + y) / 2 - z) * scale];
  const lin = ([x, y, z]: V3): [number, number] => [(x - y) * COS30 * scale, ((x + y) / 2 - z) * scale];

  // The pose at p: stand up first, turn second, grow last; the centre rises and moves over.
  const R = rotate(TILT * easeOutBack(seg(p, 0, 0.7)), TURN * easeInOut(seg(p, 0.15, 0.95)));
  const f1 = card.width / (w * Math.SQRT2 * COS30 * scale);
  const f = 1 + (f1 - 1) * easeInOut(seg(p, 0.2, 1));
  const c0: V3 = [w / 2, d / 2, z0 + h / 2];
  // Where the centre ends: lifted LIFT above its slot, then slid in x and y until it projects
  // onto the card's centre.
  const LIFT = 70;
  const [sx, sy] = proj([c0[0], c0[1], c0[2] + LIFT]);
  const a = (card.cx - sx) / (COS30 * scale);
  const b = (card.cy - sy) / scale;
  const c1: V3 = [c0[0] + (a / 2 + b), c0[1] + (b - a / 2), c0[2] + LIFT];
  const m = easeInOut(seg(p, 0, 1));
  const arc = Math.sin(Math.PI * seg(p, 0, 0.8)) * 14;
  const c: V3 = [c0[0] + (c1[0] - c0[0]) * m, c0[1] + (c1[1] - c0[1]) * m, c0[2] + (c1[2] - c0[2]) * m + arc];
  const at = (u: number, v: number, t: number): V3 => {
    const r = R([u * f, v * f, t * f]);
    return [c[0] + r[0], c[1] + r[1], c[2] + r[2]];
  };

  // The six faces, drawn when they face the eye.
  const [hw, hd, hh] = [w / 2, d / 2, h / 2];
  const faces: { n: V3; q: V3[]; cls: string }[] = [
    {
      n: [0, 0, 1],
      cls: 'iso-top',
      q: [
        [-hw, -hd, hh],
        [hw, -hd, hh],
        [hw, hd, hh],
        [-hw, hd, hh],
      ],
    },
    {
      n: [0, 0, -1],
      cls: 'iso-right',
      q: [
        [-hw, -hd, -hh],
        [-hw, hd, -hh],
        [hw, hd, -hh],
        [hw, -hd, -hh],
      ],
    },
    {
      n: [0, 1, 0],
      cls: 'iso-left',
      q: [
        [-hw, hd, -hh],
        [-hw, hd, hh],
        [hw, hd, hh],
        [hw, hd, -hh],
      ],
    },
    {
      n: [0, -1, 0],
      cls: 'iso-left',
      q: [
        [-hw, -hd, -hh],
        [hw, -hd, -hh],
        [hw, -hd, hh],
        [-hw, -hd, hh],
      ],
    },
    {
      n: [1, 0, 0],
      cls: 'iso-right',
      q: [
        [hw, -hd, -hh],
        [hw, hd, -hh],
        [hw, hd, hh],
        [hw, -hd, hh],
      ],
    },
    {
      n: [-1, 0, 0],
      cls: 'iso-right',
      q: [
        [-hw, -hd, -hh],
        [-hw, -hd, hh],
        [-hw, hd, hh],
        [-hw, hd, -hh],
      ],
    },
  ];
  const shown = faces.filter((fc) => dot(R(fc.n), EYE) > 1e-3);
  const path = (q: V3[]) =>
    'M' +
    q
      .map((v) =>
        proj(at(...v))
          .map((n) => n.toFixed(2))
          .join(' '),
      )
      .join('L') +
    'Z';

  // The content box is card.width wide at the end; this matrix maps its pixels onto the face.
  const cw = card.width;
  const ch = (card.width * d) / w;
  const ex = lin(R([1, 0, 0])).map((n) => (n * f * w) / cw);
  const ey = lin(R([0, 1, 0])).map((n) => (n * f * d) / ch);
  const [e, g] = proj(at(-hw, -hd, hh));
  const matrix = `matrix(${ex[0]},${ex[1]},${ey[0]},${ey[1]},${e},${g})`;
  const settled = p > 0.98;

  return (
    <>
      <svg className={`iso flip-faces${accent ? ' iso-acc' : ''}${settled ? ' settled' : ''}`} aria-hidden="true">
        {shown.map((fc) => (
          <path key={fc.n.join()} className={fc.cls} d={path(fc.q)} />
        ))}
      </svg>
      <div
        ref={cardRef}
        className={`flip-card${settled ? ' settled' : ''}`}
        style={{ width: cw, height: ch, transform: matrix, opacity: clamp(p * 3) }}
        tabIndex={-1}
        role="dialog"
        aria-label={file}
      >
        <div className="flip-head">
          <code>{file}</code>
          <span>{data.meta}</span>
          <button type="button" className="flip-close" onClick={onClose} title="Esc to close, ↑ ↓ for the next layer">
            close
          </button>
        </div>
        <div className="flip-body">
          {data.kind === 'code' && <pre>{tint(data.text)}</pre>}
          {data.kind === 'image' && <img src={data.src} alt={`The step sheet: every step of the take on one image`} />}
          {data.kind === 'video' && (
            <video src={data.src} poster={data.poster} muted loop playsInline autoPlay preload="none" />
          )}
          {data.kind === 'page' && (
            <iframe src={data.src} title="The take's walkthrough" sandbox="allow-scripts" loading="lazy" />
          )}
        </div>
      </div>
    </>
  );
}
