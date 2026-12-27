import { defineTake } from '../../../src/index.ts';

export default defineTake({ url: process.env.EVAL_URL! }, async ({ page, pause }) => {
  await pause(1000);
  await page.getByRole('link', { name: 'Charged twice for March' }).click();
  await page.getByRole('button', { name: /Priority/ }).click();
  await page.getByRole('option', { name: 'Urgent' }).click();
  await page.getByText('Reply due within the hour').waitFor();
  await pause(1500);
  await page.getByRole('tab', { name: 'Internal note' }).click();
  const box = page.getByRole('textbox', { name: 'Message' });
  await box.click();
  await box.pressSequentially('@Maya', { delay: 90 });
  await page.getByRole('option', { name: 'Maya Chen' }).click();
  await page.keyboard.type('please check the refund', { delay: 70 });
  await pause(1300);
  await page.getByRole('button', { name: 'Add note' }).click();
  await page.locator('.card', { hasText: 'please check the refund' }).waitFor();
  await pause(2500);
});
