import { defineTake } from '../../../src/index.ts';

export default defineTake({ url: process.env.EVAL_URL! }, async ({ page, pause }) => {
  await pause(800);
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project name').pressSequentially('Launch site', { delay: 80 });
  await pause(900);
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('button', { name: 'Share project' }).click();
  await page.getByLabel('Email').pressSequentially('ada@example.com', { delay: 70 });
  await page.getByLabel('Role').selectOption('Editor');
  await pause(1200);
  await page.getByRole('button', { name: 'Send invite' }).click();
  await page.getByText('Pending').waitFor();
  await pause(2200);
});
