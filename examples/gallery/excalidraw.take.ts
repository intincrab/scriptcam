import { defineTake } from '../../src/index.ts';

// Excalidraw (excalidraw.com): sketch a tiny flow, box → arrow → box, and label it.
export default defineTake({ baseURL: 'https://excalidraw.com', url: '/', slowMo: 250, look: { background: '../backgrounds/kolkata-tram.jpg' } }, async ({ page, mark, pause }) => {
  const drag = async (x1: number, y1: number, x2: number, y2: number) => {
    await page.mouse.move(x1, y1);
    await page.mouse.down();
    await page.mouse.move(x2, y2, { steps: 18 });
    await page.mouse.up();
  };
  const label = async (x: number, y: number, text: string) => {
    await page.mouse.dblclick(x, y);
    await page.keyboard.type(text, { delay: 80 });
    await page.keyboard.press('Escape');
  };

  await pause(800);
  mark('Draw two boxes');
  await page.getByTitle(/^Rectangle/).click();
  await drag(330, 330, 530, 450);
  await page.getByTitle(/^Rectangle/).click();
  await drag(760, 330, 960, 450);
  await pause(600);

  mark('Connect them');
  await page.getByTitle(/^Arrow/).click();
  await drag(540, 390, 750, 390);
  await pause(600);

  mark('Label them');
  await label(430, 390, 'Script');
  await label(860, 390, 'Video');
  await page.mouse.click(640, 640);
  await pause(1500);
});
