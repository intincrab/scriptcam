import { defineTake } from '../../src/index.ts';

export default defineTake(
  { serve: './app', url: '/tabs.html', viewport: { width: 960, height: 600 }, tail: 300 },
  async ({ page, scroll }) => {
    const [help] = await Promise.all([page.waitForEvent('popup'), page.locator('#open').click()]);
    await help.waitForLoadState('load');
    await help.locator('#got-it').click();
    // scroll() follows the video to the help tab.
    await scroll(400, { at: { x: 480, y: 300 } });
    await help.close();
    await page.locator('#done').click();
  },
);
