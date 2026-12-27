import { defineTake } from '../../../src/index.ts';

export default defineTake({ url: process.env.EVAL_URL!, look: { speedUpIdle: false } }, async ({ page, pause }) => {
  await pause(1000);
  await page.getByRole('button', { name: 'Edit price of Margherita' }).click();
  const price = page.getByRole('textbox', { name: 'Price of Margherita' });
  await price.pressSequentially('14.50', { delay: 90 });
  await price.press('Enter');
  await page.getByText('was $12.50').waitFor();
  await page.getByRole('switch', { name: 'Tiramisu available' }).hover();
  await pause(1200);
  await page.getByRole('switch', { name: 'Tiramisu available' }).click();
  await page.getByText('2 unpublished changes').waitFor();
  await page.getByRole('button', { name: 'Publish' }).hover();
  await pause(1200);
  await page.getByRole('button', { name: 'Publish' }).click();
  await page.getByText('Guests see the latest menu').waitFor();
  await page.getByRole('link', { name: 'View guest menu' }).hover();
  await pause(1200);
  await page.getByRole('link', { name: 'View guest menu' }).click();
  await page.getByRole('heading', { name: 'Osteria Lume' }).waitFor();
  await pause(2500);
});
