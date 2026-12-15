import type { CSSProperties } from 'react';

// Red, green and blue, like a tape's colour channels slipping out of line.
const HUES = [28, 150, 262];

// A fixed jitter per letter, so the server and the browser draw the same thing.
function jitter(n: number, span: number) {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return Math.round((x - Math.floor(x)) * span);
}

/**
 * Text that arrives letter by letter with a short coloured flash, like a VHS tracking glitch.
 * Screen readers get the plain text; the letters themselves are hidden from them.
 */
export function Glitch({ text, start = 0, step = 9 }: { text: string; start?: number; step?: number }) {
  let n = 0;
  return (
    <span className="glitch">
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {text.split(/(\s+)/).map((word, w) =>
          /^\s+$/.test(word) ? (
            word
          ) : (
            <span key={w} className="glitch-word">
              {[...word].map((ch) => {
                const i = n++;
                const style = {
                  '--d': `${start + i * step + jitter(i, 40)}ms`,
                  '--h': `${HUES[i % 3] + jitter(i + 7, 24)}deg`,
                  '--r': `${(i % 9) * 14}ms`,
                } as CSSProperties;
                return (
                  <span key={i} style={style}>
                    {ch}
                  </span>
                );
              })}
            </span>
          ),
        )}
      </span>
    </span>
  );
}
