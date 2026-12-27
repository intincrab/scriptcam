import { defineTake } from '../../../src/index.ts';

export default defineTake({ url: process.env.EVAL_URL!, look: { speedUpIdle: false } }, async ({ page, pause }) => {
  await pause(1000);
  for (const name of ['Dinner', 'Hotel', 'Train']) await page.getByRole('checkbox', { name: `March receipt – ${name}` }).check();
  // The pointer waits on the next button, here and below: nothing scored may depend on what it covers.
  await page.getByRole('button', { name: 'Move to…' }).hover();
  await pause(1200);
  await page.getByRole('button', { name: 'Move to…' }).click();
  await page.getByRole('treeitem', { name: 'Finance' }).click();
  await page.getByRole('treeitem', { name: '2027' }).click();
  await page.getByRole('button', { name: 'Move', exact: true }).hover();
  await pause(1200);
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await page.getByText('3 files moved to').waitFor();
  await page.getByRole('link', { name: 'Open folder' }).hover();
  await pause(1200);
  await page.getByRole('link', { name: 'Open folder' }).click();
  await page.getByRole('heading', { name: 'Finance / 2027' }).waitFor();
  await pause(2500);
});
