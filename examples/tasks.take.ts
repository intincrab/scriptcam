import { defineTake } from '../src/index.ts';

// About 30 seconds of a small task app: add a task, tick some off, filter,
// scroll the list, then change a setting on a second page.
export default defineTake({ serve: './demo-app', url: '/', slowMo: 400 }, async ({ page, mark, pause }) => {
  const scroll = async (dy: number) => {
    for (let i = 0; i < 10; i++) {
      await page.mouse.wheel(0, dy / 10);
      await page.waitForTimeout(40);
    }
  };

  await pause(1000);
  mark('Add a task');
  const input = page.getByPlaceholder('Add a task');
  await input.click();
  await input.pressSequentially('Film the launch video', { delay: 90 });
  await page.getByRole('button', { name: 'Add' }).click();
  await pause(1200);
  await input.pressSequentially('Send it to the team', { delay: 90 });
  await input.press('Enter');
  await pause(1500);

  mark('Finish two tasks');
  await page.getByRole('checkbox', { name: 'Draft the release notes' }).check();
  await pause(500);
  await page.getByRole('checkbox', { name: 'Fix login redirect on Safari' }).check();
  await pause(1500);

  mark('Filter and scroll');
  await page.getByLabel('Filter tasks').selectOption('open');
  await pause(1500);
  await page.mouse.move(640, 520);
  await scroll(900);
  await pause(1500);
  await scroll(-900);
  await pause(800);
  await page.getByLabel('Filter tasks').selectOption('all');
  await pause(1200);

  mark('Change a setting');
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.waitForLoadState('load');
  await pause(1000);
  const name = page.getByLabel('Workspace name');
  await name.click();
  await name.press('Meta+A');
  await name.pressSequentially('Acme Labs', { delay: 90 });
  await page.getByLabel('Theme').selectOption('dark');
  await page.getByLabel('Email me a weekly digest').check();
  await pause(600);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await pause(2500);
});
