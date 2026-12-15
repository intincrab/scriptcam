import { defineTake } from 'scriptcam';

// Excalidraw: two coloured boxes, a red arrow
// between them, large labels.
export default defineTake(
  {
    baseURL: 'https://excalidraw.com',
    url: '/',
    slowMo: 250,
    viewport: { width: 1280, height: 720 },
    look: {
      padding: 0,
      radius: 0,
      shadow: false,
      labels: false,
      accent: '#ff4a00',
      camera: false,
    },
  },
  async ({ page, mark, pause }) => {
    const drag = async (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) => {
      await page.mouse.move(x1, y1);
      await page.mouse.down();
      await page.mouse.move(x2, y2, { steps: 18 });
      await page.mouse.up();
    };
    const paint = async (
      stroke: string,
      fill: string,
    ) => {
      await page
        .getByTestId(`color-top-pick-${stroke}`)
        .click();
      await page
        .getByTestId(`color-top-pick-${fill}`)
        .click();
      await page.getByTitle('Solid').first().click();
    };
    const label = async (
      x: number,
      y: number,
      text: string,
      color: string,
    ) => {
      await page.mouse.click(x, y - 50);
      await page
        .getByTestId(`color-top-pick-${color}`)
        .click();
      await page.mouse.dblclick(x, y);
      await page.keyboard.type(text, { delay: 80 });
      await page.keyboard.press('Escape');
    };

    await pause(800);
    mark('Draw two boxes');
    await page.getByTitle(/^Rectangle/).click();
    await drag(280, 290, 580, 470);
    await paint('#f08c00', '#ffec99');
    await page.getByTitle(/^Rectangle/).click();
    await drag(760, 290, 1060, 470);
    await paint('#1971c2', '#a5d8ff');
    await pause(600);

    mark('Connect them');
    await page.getByTitle(/^Arrow/).click();
    await drag(590, 380, 750, 380);
    await page
      .getByTestId('color-top-pick-#e03131')
      .click();
    await page
      .getByTitle('Bold', { exact: true })
      .click();
    await pause(600);

    mark('Label them');
    await page.getByTitle(/^Text/).click();
    await page
      .getByTitle('Large', { exact: true })
      .click();
    await page.keyboard.press('Escape');
    await label(430, 380, 'Script', '#f08c00');
    await label(910, 380, 'Video', '#1971c2');
    await page.mouse.click(660, 680);
    await pause(1500);
  },
);
