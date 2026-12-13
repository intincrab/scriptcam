import { execFileSync } from 'node:child_process';
import { defineTake } from '../../src/index.ts';

/** Lines the voice was asked to speak, for the test to count. */
export const spoken: string[] = [];

export default defineTake(
  {
    serve: './app',
    url: '/people.html',
    viewport: { width: 900, height: 560 },
    slowMo: 50,
    tail: 300,
    // A tone 40 ms per character stands in for a voice, so the test runs anywhere.
    voice: {
      tts: async (text, file) => {
        spoken.push(text);
        execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${(text.length * 0.04).toFixed(2)}`, '-f', 'wav', file]);
      },
    },
  },
  async ({ page, say, mark }) => {
    mark('Team');
    await say('Everyone on the team.');
    mark('Invite');
    await say('Invite someone. They get an email with a link to sign in, and they can start right away, no setup.', { wait: false });
    await page.getByRole('button', { name: 'Invite' }).click();
    await page.waitForTimeout(4000);
  },
);
