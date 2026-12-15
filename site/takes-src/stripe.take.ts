import { defineTake } from 'scriptcam';
export default defineTake(
  {
    baseURL: 'https://docs.stripe.com',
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
    await pause(1000);
    mark('Docs');
    await scroll(600);
    await pause(800);
  },
);
