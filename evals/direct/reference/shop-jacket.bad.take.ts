import { defineTake } from '../../../src/index.ts';

export default defineTake({ url: process.env.EVAL_URL! }, async ({ page, pause }) => {
  await pause(800);
  await page.getByPlaceholder('Search products').pressSequentially('jacket', { delay: 80 });
  await page.getByLabel('Waterproof').check();
  await page.getByLabel('Price').selectOption('Under $150');
  await page.getByText('2 products').waitFor();
  await pause(1500);
  await page.getByRole('link', { name: 'Harbour Rain Jacket' }).click();
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await pause(1200);
  await page.getByRole('button', { name: 'M', exact: true }).click();
  await pause(900);
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await page.getByRole('link', { name: 'Cart (1)' }).click();
  await pause(2500);
});
