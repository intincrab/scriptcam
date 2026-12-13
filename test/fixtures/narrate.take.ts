import { defineTake } from '../../src/index.ts';

export default defineTake(
  { serve: './app', url: '/people.html', viewport: { width: 900, height: 560 }, slowMo: 50, tail: 300, voice: { voice: 'Samantha', speed: 1.15 } },
  async ({ page, say, mark, callout }) => {
    mark('Team');
    await say('This is everyone on the team.');
    mark('Invite');
    await callout(page.getByRole('button', { name: 'Invite' }), 'Add someone', { wait: false, ms: 2600 });
    await say('To add someone, click Invite. They get an email with a link to sign in, and they can start right away.');
    await page.getByRole('button', { name: 'Invite' }).click();
  },
);
