import { defineTake } from '../../../src/index.ts';

export default defineTake({ url: process.env.EVAL_URL! }, async ({ page, pause }) => {
  await pause(1000);
  await page.getByRole('button', { name: 'Book a demo' }).click();
  const w = page.frameLocator('iframe[title="Booking"]');
  await w.getByRole('radio', { name: '30 min' }).click();
  await w.getByRole('button', { name: 'Next month' }).click();
  await w.getByRole('button', { name: 'Thursday, March 18' }).click();
  await w.getByRole('button', { name: '2:30 PM' }).waitFor();
  await pause(1300);
  await w.getByRole('button', { name: '2:30 PM' }).click();
  await w.getByLabel('Full name').pressSequentially('Ada Park', { delay: 80 });
  await w.getByLabel('Work email').pressSequentially('ada@example.com', { delay: 70 });
  await pause(1000);
  await w.getByRole('button', { name: 'Confirm booking' }).click();
  await w.getByText("You're booked").waitFor();
  await pause(2500);
});
