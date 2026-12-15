import { defineTake } from 'scriptcam';
export default defineTake(
  {
    baseURL: 'https://github.com',
    url: '/microsoft/playwright',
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
    await pause(900);
    mark('Open the repo');
    await page
      .getByRole('link', { name: /Releases/ })
      .first()
      .hover();
    await pause(600);
    mark('Read the README');
    await scroll(900);
    await pause(1000);
  },
);
