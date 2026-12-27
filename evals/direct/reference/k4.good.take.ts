import { defineTake } from '../../../src/index.ts';

export default defineTake({ url: process.env.EVAL_URL!, look: { speedUpIdle: false } }, async ({ page, pause, scroll }) => {
  await pause(1000);
  await page.getByRole('link', { name: /^Growth 4/ }).click();
  await page.getByRole('button', { name: 'Add chart' }).click();
  await page.getByRole('combobox', { name: 'Measure' }).click();
  await page.getByRole('combobox', { name: 'Measure' }).pressSequentially('sign', { delay: 90 });
  await page.getByRole('option', { name: 'Signups' }).click();
  await page.getByRole('combobox', { name: 'Break down by' }).click();
  await page.getByRole('option', { name: 'Country' }).click();
  await page.getByRole('radio', { name: '30 days' }).click();
  await page.getByRole('button', { name: 'Add to dashboard' }).hover();
  await page.getByRole('dialog').getByText('United States').waitFor();
  await pause(1500);
  await page.getByRole('button', { name: 'Add to dashboard' }).click();
  await page.getByText('Chart added to Growth').waitFor();
  await scroll(700);
  await page.getByRole('region', { name: 'Signups by country' }).getByText('United States').waitFor();
  await pause(2500);
});
