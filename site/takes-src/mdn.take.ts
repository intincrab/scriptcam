import { defineTake } from 'scriptcam';
export default defineTake(
  {
    baseURL: 'https://developer.mozilla.org',
    url: '/en-US/docs/Web/HTML/Element/video',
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
    mark('Read the docs');
    await scroll(700);
    await pause(800);
    await scroll(700);
    await pause(900);
  },
);
