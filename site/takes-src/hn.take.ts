import { defineTake } from 'scriptcam';
export default defineTake(
  {
    baseURL: 'https://news.ycombinator.com',
    url: '/',
    slowMo: 200,
    viewport: { width: 1280, height: 720 },
    look: {
      padding: 0,
      radius: 0,
      shadow: false,
      labels: false,
      accent: '#ff4a00',
    },
  },
  async ({ page, mark, pause, scroll }) => {
    await pause(700);
    mark('Front page');
    await scroll(500);
    await pause(500);
    mark('Show HN');
    await page
      .getByRole('link', { name: 'show', exact: true })
      .first()
      .click();
    await page.waitForLoadState('domcontentloaded');
    await pause(1200);
  },
);
