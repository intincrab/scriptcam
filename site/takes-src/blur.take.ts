import { defineTake } from 'scriptcam';

// Plausible's public live demo with its numbers
// hidden: redact blurs them in the page before a
// frame is taken.
export default defineTake(
  {
    baseURL: 'https://plausible.io',
    url: '/plausible.io',
    slowMo: 300,
    redact: [
      '#top-stats-container p',
      '[data-testid="metric-value"]',
    ],
    viewport: { width: 1280, height: 720 },
    look: {
      padding: 0,
      radius: 0,
      shadow: false,
      labels: false,
      accent: '#ff4a00',
    },
  },
  async ({ page, pause, callout }) => {
    await pause(1200);
    await callout(
      page.locator('#top-stats-container'),
      'Numbers stay private',
      { ms: 2600 },
    );
    await pause(800);
  },
);
