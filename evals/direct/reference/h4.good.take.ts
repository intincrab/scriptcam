import { defineTake } from '../../../src/index.ts';

export default defineTake({ url: process.env.EVAL_URL!, look: { speedUpIdle: false } }, async ({ page, pause }) => {
  await pause(1000);
  await page.getByRole('link', { name: 'New checkout', exact: true }).click();
  await page.getByRole('button', { name: /Environment/ }).click();
  await page.getByRole('menuitem', { name: 'Production' }).click();
  await page.locator('ui-slider [aria-valuenow="10"]').waitFor();
  const slider = page.getByRole('slider', { name: 'Rollout percentage' });
  await slider.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await pause(1300);
  await page.getByRole('button', { name: 'Review changes' }).click();
  await page.getByLabel('to confirm').pressSequentially('new-checkout', { delay: 80 });
  await pause(1000);
  await page.getByRole('button', { name: 'Publish' }).click();
  await page.getByText('Rollout complete').waitFor();
  await pause(2500);
});
