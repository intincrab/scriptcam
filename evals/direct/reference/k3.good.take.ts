import { defineTake } from '../../../src/index.ts';

export default defineTake({ url: process.env.EVAL_URL!, look: { speedUpIdle: false } }, async ({ page, pause }) => {
  await pause(1000);
  await page.getByRole('link', { name: 'Import' }).click();
  await page.getByRole('button', { name: 'Use march-leads.csv' }).click();
  await page.getByLabel('Field for Cell').selectOption('Phone');
  await page.getByLabel('Field for Internal notes').selectOption("Don't import");
  await page.getByRole('button', { name: 'Continue' }).hover();
  await pause(1500);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('radio', { name: 'Skip them' }).check();
  await page.getByRole('button', { name: 'Start import' }).hover();
  await pause(1300);
  await page.getByRole('button', { name: 'Start import' }).click();
  await page.getByText('Import finished').waitFor();
  await pause(2500);
});
