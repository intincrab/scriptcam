import { defineTake } from '../../../src/index.ts';

export default defineTake({ url: process.env.EVAL_URL! }, async ({ page, pause }) => {
  await pause(1000);
  await page.getByRole('button', { name: /Status/ }).click();
  await page.getByLabel('Overdue').check();
  await page.getByRole('button', { name: 'Apply' }).click();
  await page.getByText('16 invoices').waitFor();
  await page.getByRole('button', { name: 'Amount' }).click();
  await page.getByText('Scroll for more').waitFor();
  await page.getByRole('button', { name: 'Amount' }).click();
  await page.getByText('Northpass Freight').waitFor();
  await pause(1500);
  await page.getByRole('row', { name: 'Northpass Freight' }).click();
  await page.getByRole('button', { name: 'Send reminder…' }).click();
  await pause(1500);
  await page.getByRole('dialog').getByRole('button', { name: 'Send reminder' }).click();
  await page.getByText('Reminder sent to').waitFor();
  await pause(2500);
});
