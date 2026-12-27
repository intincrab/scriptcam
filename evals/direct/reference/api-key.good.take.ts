import { defineTake } from '../../../src/index.ts';

export default defineTake({ url: process.env.EVAL_URL!, redact: ['#secret'], redactStyle: 'block' }, async ({ page, pause }) => {
  await pause(800);
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('tab', { name: 'Developers' }).click();
  await page.getByRole('button', { name: 'Create key' }).click();
  await page.getByLabel('Key name').pressSequentially('Deploy', { delay: 80 });
  await page.getByLabel('Expires').selectOption('90 days');
  await pause(1000);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByText('Your new key').waitFor();
  await pause(1500);
  await page.getByRole('button', { name: "I've saved it" }).click();
  await pause(2200);
});
