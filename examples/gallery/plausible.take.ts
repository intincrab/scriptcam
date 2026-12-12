import { defineTake } from '../../src/index.ts';

// Plausible's public live demo (plausible.io/plausible.io): change the period,
// filter by a source, and scroll to the map.
export default defineTake({ baseURL: 'https://plausible.io', url: '/plausible.io', slowMo: 300, look: { background: '../backgrounds/ladakh.jpg' } }, async ({ page, mark, pause, scroll }) => {
  await pause(1000);
  mark('Show the last 7 days');
  await page.getByRole('button', { name: 'Last 28 days' }).click();
  await page.getByRole('link', { name: /Last 7 Days/ }).click();
  await pause(2000);

  mark('Filter by a source');
  await page.getByRole('link', { name: 'Google', exact: true }).first().click();
  await pause(2500);

  mark('Scroll to the map');
  await scroll(1100, { at: { x: 640, y: 500 } });
  await pause(2000);
});
