import { defineTake } from '../../../src/index.ts';

export default defineTake({ url: process.env.EVAL_URL! }, async ({ page, pause }) => {
  await pause(1000);
  await page.getByRole('link', { name: 'New checkout', exact: true }).click();
  await page.locator('ui-slider [aria-valuenow="50"]').waitFor();
  const slider = page.getByRole('slider', { name: 'Rollout percentage' });
  await slider.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
  await pause(1300);
  await page.getByRole('button', { name: 'Review changes' }).click();
  await pause(1000);
  await page.getByRole('button', { name: 'Publish' }).click();
  await page.getByText('Rollout complete').waitFor();
  await pause(2500);
});
