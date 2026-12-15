'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Glitch } from './Glitch';
import { ScriptBox } from './ScriptBox';
import { allTakes, formatSeconds, groups } from './takes';

const FILM = 'film';
const NPM = 'https://www.npmjs.com/package/scriptcam';
const GITHUB = 'https://github.com/intincrab/scriptcam';

// What one take writes, from the README's output table.
const agent = [
  ['scriptcam direct', 'Claude explores your app, then films and checks a take', `${GITHUB}#letting-claude-direct`],
  ['SKILL.md', 'teaches your coding agent the same steps', `${GITHUB}/blob/main/skills/scriptcam/SKILL.md`],
];

const outputs = [
  ['video.mp4', '1920×1080 at 60 fps'],
  ['steps/sheet.jpg', 'every step on one image'],
  ['steps.json', 'the steps, and anything that went wrong'],
  ['track.json', 'every action and its element’s box'],
  ['captions.srt', 'what say() spoke, when the take talks'],
  ['walkthrough.html', 'the take to click through'],
];

function clock(s: number) {
  if (!Number.isFinite(s)) return '0:00.0';
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest.toFixed(1).padStart(4, '0')}`;
}

export function TakeIndex({ intro, scripts }: { intro: ReactNode; scripts: Record<string, string> }) {
  const [active, setActive] = useState(allTakes[0].id);
  const [reduced, setReduced] = useState(false);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const preview = useRef<HTMLElement>(null);

  // On a phone the preview sits above the list, so a tap brings it back into view.
  function pick(id: string) {
    setActive(id);
    if (matchMedia('(max-width: 860px)').matches) {
      preview.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    }
  }

  useEffect(() => {
    const q = matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(q.matches);
    const on = () => setReduced(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);

  const isFilm = active === FILM;
  const take = allTakes.find((t) => t.id === active);
  const src = isFilm ? '/film.mp4' : `/takes/${active}.mp4`;
  const poster = isFilm ? '/film.jpg' : `/takes/${active}.jpg`;
  const caption = isFilm ? 'The launch film. Every clip in it is a scriptcam take.' : take?.file;

  // A new source starts from the top; the film plays with sound only when the visitor asks.
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    v.load();
    setTime(0);
    if (isFilm || !reduced) v.play().catch(() => {});
  }, [src, isFilm, reduced]);

  // The counter reads the video's own clock every frame, like a deck's tape counter.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const v = video.current;
      if (v) {
        setTime(v.currentTime);
        if (Number.isFinite(v.duration)) setLength(v.duration);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <main className="wrap">
      <section className="intro">
        {intro}
        <nav className="links" aria-label="Links">
          <a href={GITHUB} target="_blank" rel="noopener noreferrer">
            <Glitch text="github" start={300} />
          </a>
          <a href={NPM} target="_blank" rel="noopener noreferrer">
            <Glitch text="npm" start={330} />
          </a>
          <button type="button" className="link" onClick={() => pick(FILM)} aria-pressed={isFilm}>
            <Glitch text="launch film" start={350} />
          </button>
        </nav>
        <figure className="preview" ref={preview}>
          <video
            ref={video}
            key={isFilm ? 'film' : 'take'}
            src={src}
            poster={poster}
            muted={!isFilm}
            loop={!isFilm}
            controls={isFilm}
            playsInline
            preload="metadata"
            aria-label={isFilm ? 'scriptcam launch film' : `${take?.name} take`}
          />
          <figcaption>
            <span>{caption}</span>
            <span className="counter" aria-hidden="true">
              <span className="tc">{clock(time)}</span> / {clock(length)}
            </span>
          </figcaption>
        </figure>
        {!isFilm && (
          <div className="script">
            <p className="mute">The script that filmed it</p>
            <ScriptBox text={scripts[active]} label={`${take?.file}, the script that filmed this take`} />
          </div>
        )}
      </section>

      <section className="index" aria-label="Takes filmed by scriptcam">
        <p className="mute">Takes, filmed by scriptcam</p>
        {groups.map((g) => (
          <div key={g.title} className="group">
            <h2>{g.title}</h2>
            <ol>
              {g.takes.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    className="row"
                    aria-current={active === t.id ? 'true' : undefined}
                    onMouseEnter={() => setActive(t.id)}
                    onFocus={() => setActive(t.id)}
                    onClick={() => pick(t.id)}
                  >
                    <span className="n">{String(allTakes.indexOf(t) + 1).padStart(2, '0')}</span>
                    <span className="t">
                      <img src={`/icons/${t.id}.png`} alt="" width={14} height={14} />
                      {active === t.id ? <Glitch key={`on-${t.id}`} text={t.name} step={8} /> : t.name}
                    </span>
                    <span className="lead" aria-hidden="true" />
                    <span className="d">{t.does}</span>
                    <span className="s">{formatSeconds(t.seconds)}</span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        ))}
        <div className="group">
          <ol>
            <li className="row yours">
              <span className="n">{String(allTakes.length + 1).padStart(2, '0')}</span>
              <span className="t">Your app</span>
              <span className="lead" aria-hidden="true" />
              <span className="d">
                <code>npx scriptcam record app.take.ts</code>
              </span>
              <span className="s" />
            </li>
          </ol>
        </div>

        <div className="group outputs">
          <h2>Every take writes</h2>
          <dl>
            {outputs.map(([file, what]) => (
              <div key={file}>
                <dt>
                  <code>{file}</code>
                </dt>
                <span className="lead" aria-hidden="true" />
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
          <p className="mute">A 28-second video renders in about 4 seconds on a 10-core Mac.</p>
        </div>

        <div className="group outputs agent">
          <h2>Or let your agent film it</h2>
          <dl>
            {agent.map(([what, how, href]) => (
              <div key={what}>
                <dt>
                  <a href={href} target="_blank" rel="noopener noreferrer">
                    <code>{what}</code>
                  </a>
                </dt>
                <span className="lead" aria-hidden="true" />
                <dd>{how}</dd>
              </div>
            ))}
          </dl>
          <p className="mute">
            The skill ships in the npm package. For Claude Code, copy{' '}
            <code>
              node_modules/
              <wbr />
              scriptcam/
              <wbr />
              skills/
              <wbr />
              scriptcam
            </code>{' '}
            into <code>.claude/skills/</code>. <code>direct</code> needs Claude API access.
          </p>
        </div>

        <footer className="foot mute">
          v0.4.0 · MIT · needs Node 22.18+ and FFmpeg ·{' '}
          <a href={GITHUB} target="_blank" rel="noopener noreferrer">
            github.com/intincrab/scriptcam
          </a>
        </footer>
      </section>
    </main>
  );
}
