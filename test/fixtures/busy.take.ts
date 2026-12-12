import { defineTake } from '../../src/index.ts';

export default defineTake(
  { serve: './app', url: '/busy.html', viewport: { width: 960, height: 600 }, clock: 'virtual', tail: 300 },
  async ({ page, pause, mark }) => {
    await pause(800);
    mark('before go');
    await page.locator('#go').click();
    await pause(500);
    mark('after pause');
  },
);
