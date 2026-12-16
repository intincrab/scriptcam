import { CopyCommand } from './CopyCommand';
import { Glitch } from './Glitch';
import { TakeIndex } from './TakeIndex';
import { ThemeToggle } from './ThemeToggle';
import { allTakes } from './takes';

export default function Home() {
  return (
    <>
      {/* The first take's poster is the largest thing on the first screen; fetch it ahead of the scripts. */}
      <link rel="preload" as="image" href={`/takes/${allTakes[0].id}.jpg`} fetchPriority="high" />
      <TakeIndex
        intro={
          <>
            <div className="top">
              <p className="name">
                <span className="dot" aria-hidden="true">
                  ●
                </span>{' '}
                <Glitch text="scriptcam" start={0} step={14} />
              </p>
              <ThemeToggle />
            </div>
            <p>
              <Glitch text="VHS for web apps. Write a" start={100} step={3} />{' '}
              <img className="inline-icon" src="/icons/playwright.png" alt="" width={16} height={16} />
              <Glitch
                text="Playwright script, like a test, and get a finished product video of your real app."
                start={180}
                step={3}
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
    </>
  );
}
