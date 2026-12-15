import { defineTake } from 'scriptcam';
export default defineTake(
  {
    baseURL: 'https://www.openstreetmap.org',
    url: '/#map=12/28.6139/77.2090',
    slowMo: 150,
    viewport: { width: 1280, height: 720 },
    look: {
      padding: 0,
      radius: 0,
      shadow: false,
      labels: false,
      accent: '#ff4a00',
    },
  },
  async ({ page, mark, pause }) => {
    await pause(1500);
    mark('Pan the map');
    await page.mouse.move(800, 420);
    await page.mouse.down();
    await page.mouse.move(560, 360, { steps: 20 });
    await page.mouse.up();
    await pause(400);
    mark('Zoom in');
    await page.mouse.move(700, 400);
    await page.mouse.wheel(0, -500);
    await pause(1200);
  },
);
