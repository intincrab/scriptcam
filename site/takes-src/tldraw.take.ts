import { defineTake } from 'scriptcam';
export default defineTake(
  {
    baseURL: 'https://www.tldraw.com',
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
  async ({ page, mark, pause }) => {
    await pause(1200);
    const drag = async (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) => {
      await page.mouse.move(x1, y1);
      await page.mouse.down();
      await page.mouse.move(x2, y2, { steps: 16 });
      await page.mouse.up();
    };
    mark('Draw');
    await page.keyboard.press('o');
    await drag(420, 260, 620, 460);
    await page.keyboard.press('r');
    await drag(700, 280, 900, 440);
    await page.keyboard.press('Escape');
    await pause(1200);
  },
);
