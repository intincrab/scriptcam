import { defineTake } from '../../src/index.ts';

export default defineTake(
  { serve: './app', url: '/people.html', viewport: { width: 900, height: 560 }, slowMo: 50, tail: 300, redact: ['.email'] },
  async ({ page, callout, spotlight, pause }) => {
    await callout(page.getByRole('button', { name: 'Invite' }), 'Add someone to the team', { ms: 1500 });
    await spotlight(page.locator('#people'), { ms: 1500, text: 'Everyone with access' });
    await callout(page.locator('.email').first(), 'Their sign-in address', { ms: 1200 });
    await pause(200);
  },
);
