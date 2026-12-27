import { defineTake } from '../../../src/index.ts';

export default defineTake({ url: process.env.EVAL_URL! }, async ({ page, pause }) => {
  await pause(1200);
  const from = (await page.getByText('Fix login timeout').boundingBox())!;
  const to = (await page.getByRole('region', { name: 'Done' }).boundingBox())!;
  await page.mouse.move(from.x + 40, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(to.x + 80, to.y + 220, { steps: 6 });
  await page.mouse.up();
  await pause(2500);
});
