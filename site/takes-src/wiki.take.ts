import { defineTake } from 'scriptcam';
export default defineTake(
  {
    baseURL: 'https://en.wikipedia.org',
    url: '/wiki/Main_Page',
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
    await pause(600);
    mark('Search');
    const box = page.getByRole('searchbox').first();
    await box.click();
    await page.keyboard.type('Video tape', {
      delay: 70,
    });
    await page.keyboard.press('Enter');
    await page.waitForLoadState('domcontentloaded');
    await pause(900);
    mark('Read');
    await scroll(600);
    await pause(900);
  },
);
