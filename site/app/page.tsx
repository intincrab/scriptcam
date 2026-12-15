import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CopyCommand } from './CopyCommand';
import { Glitch } from './Glitch';
import { TakeIndex } from './TakeIndex';
import { ThemeToggle } from './ThemeToggle';
import { allTakes } from './takes';

// Each take's script is read at build time, so the page shows the exact file that filmed the clip.
const scripts = Object.fromEntries(
  allTakes.map((t) => [t.id, readFileSync(join(process.cwd(), 'takes-src', t.file), 'utf8').trimEnd()]),
);

export default function Home() {
  return (
    <TakeIndex
      scripts={scripts}
      intro={
        <>
          <div className="top">
            <p className="name">
              <span className="dot" aria-hidden="true">
                ●
              </span>{' '}
              <Glitch text="scriptcam" start={80} step={30} />
            </p>
            <ThemeToggle />
          </div>
          <p>
            <Glitch text="VHS for web apps. Write a" start={300} step={6} />{' '}
            <img className="inline-icon" src="/icons/playwright.png" alt="" width={16} height={16} />
            <Glitch
              text="Playwright script, like a test, and get a finished product video of your real app."
              start={460}
              step={6}
            />
          </p>
          <p className="mute">
            The camera follows each click. The cursor glides. Slow waits play six times faster. Every take prints a
            sheet of its steps.
          </p>
          <CopyCommand command="npm i -D scriptcam" />
        </>
      }
    />
  );
}
