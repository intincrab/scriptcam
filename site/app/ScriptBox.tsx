'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

type Axis = 'y' | 'x';
type Bar = { size: number; pos: number; show: boolean };

const HIDDEN: Bar = { size: 0, pos: 0, show: false };

/**
 * The take's script with scrollbars of its own, made like a tape deck's transport:
 * the rail has a tick for every line, and the lines that call mark() (the chapters of
 * the video) stand out in red. While it moves, the thumb turns red, splits into its
 * colour channels like a tracking glitch, and shows a counter: the line, or the column.
 */
export function ScriptBox({ text, label }: { text: string; label: string }) {
  const pre = useRef<HTMLPreElement>(null);
  const [y, setY] = useState<Bar>(HIDDEN);
  const [x, setX] = useState<Bar>(HIDDEN);
  const [line, setLine] = useState(1);
  const [col, setCol] = useState(1);
  const [moving, setMoving] = useState<Axis | null>(null);
  const [drag, setDrag] = useState<Axis | null>(null);
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const lines = text.split('\n');
  const marks = lines.flatMap((l, i) => (/\bmark\(/.test(l) ? [i] : []));
  const cols = Math.max(...lines.map((l) => l.length));

  const measure = useCallback(() => {
    const el = pre.current;
    if (!el) return;
    const { scrollTop, scrollLeft, scrollHeight, scrollWidth, clientHeight, clientWidth } = el;
    setY({
      show: scrollHeight > clientHeight + 1,
      size: clientHeight / scrollHeight,
      pos: scrollTop / Math.max(1, scrollHeight - clientHeight),
    });
    setX({
      // A few pixels of overhang is not worth a bar.
      show: scrollWidth > clientWidth + 12,
      size: clientWidth / scrollWidth,
      pos: scrollLeft / Math.max(1, scrollWidth - clientWidth),
    });
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 18;
    const charWidth = (scrollWidth - 28) / Math.max(1, cols);
    setLine(Math.min(lines.length, Math.floor(scrollTop / lineHeight) + 1));
    setCol(Math.floor(scrollLeft / Math.max(1, charWidth)) + 1);
  }, [cols, lines.length]);

  // A new script starts at the top left.
  useEffect(() => {
    const el = pre.current;
    if (!el) return;
    el.scrollTo(0, 0);
    measure();
  }, [text, measure]);

  useEffect(() => {
    const el = pre.current;
    if (!el) return;
    let top = el.scrollTop;
    let left = el.scrollLeft;
    const onScroll = () => {
      measure();
      // Only the axis that moved glitches and shows its counter.
      setMoving(el.scrollLeft !== left && el.scrollTop === top ? 'x' : 'y');
      top = el.scrollTop;
      left = el.scrollLeft;
      clearTimeout(idle.current);
      idle.current = setTimeout(() => setMoving(null), 450);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', onScroll);
      ro.disconnect();
      clearTimeout(idle.current);
    };
  }, [measure]);

  // Grab the thumb and drag it, or press the rail to jump there.
  function grab(axis: Axis, e: ReactPointerEvent<HTMLDivElement>) {
    const el = pre.current;
    const rail = e.currentTarget;
    if (!el) return;
    e.preventDefault();
    const box = rail.getBoundingClientRect();
    const bar = axis === 'y' ? y : x;
    const length = axis === 'y' ? box.height : box.width;
    const thumb = Math.max(24, bar.size * length);
    const travel = Math.max(1, length - thumb);
    const max = axis === 'y' ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
    const at = (ev: PointerEvent | ReactPointerEvent) =>
      ((axis === 'y' ? ev.clientY - box.top : ev.clientX - box.left) - thumb / 2) / travel;
    const go = (ev: PointerEvent | ReactPointerEvent) => {
      const p = Math.min(1, Math.max(0, at(ev)));
      if (axis === 'y') el.scrollTop = p * max;
      else el.scrollLeft = p * max;
    };
    go(e);
    setDrag(axis);
    rail.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => go(ev);
    const up = () => {
      setDrag(null);
      rail.removeEventListener('pointermove', move);
      rail.removeEventListener('pointerup', up);
      rail.removeEventListener('pointercancel', up);
    };
    rail.addEventListener('pointermove', move);
    rail.addEventListener('pointerup', up);
    rail.addEventListener('pointercancel', up);
  }

  const live = drag ?? moving;

  return (
    <div className={`scriptbox${x.show ? ' has-x' : ''}${live ? ` live-${live}` : ''}`}>
      <pre ref={pre} tabIndex={0} aria-label={label}>
        <code>{text}</code>
      </pre>

      {y.show && (
        <div
          className={`rail rail-y${drag === 'y' ? ' held' : ''}`}
          onPointerDown={(e) => grab('y', e)}
          aria-hidden="true"
        >
          {lines.map((_, i) => (
            <i
              key={i}
              className={marks.includes(i) ? 'tick mark' : 'tick'}
              style={{ top: `${(i / Math.max(1, lines.length - 1)) * 100}%` }}
            />
          ))}
          <b
            className="thumb"
            style={{
              height: `max(24px, ${y.size * 100}%)`,
              top: `calc((100% - max(24px, ${y.size * 100}%)) * ${y.pos})`,
            }}
          >
            <span className="count">L{String(line).padStart(2, '0')}</span>
          </b>
        </div>
      )}

      {x.show && (
        <div
          className={`rail rail-x${drag === 'x' ? ' held' : ''}`}
          onPointerDown={(e) => grab('x', e)}
          aria-hidden="true"
        >
          {Array.from({ length: Math.ceil(cols / 4) }, (_, i) => (
            <i key={i} className="tick" style={{ left: `${(i / Math.max(1, Math.ceil(cols / 4) - 1)) * 100}%` }} />
          ))}
          <b
            className="thumb"
            style={{
              width: `max(24px, ${x.size * 100}%)`,
              left: `calc((100% - max(24px, ${x.size * 100}%)) * ${x.pos})`,
            }}
          >
            <span className="count">C{String(col).padStart(2, '0')}</span>
          </b>
        </div>
      )}
    </div>
  );
}
