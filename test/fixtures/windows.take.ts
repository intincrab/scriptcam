import { defineTake } from '../../src/index.ts';

export default defineTake(
  { serve: './app', url: '/windows.html', label: 'Admin', viewport: { width: 960, height: 600 }, tail: 300 },
  async ({ page, window }) => {
    await page.locator('#as').fill('Ada');
    await page.locator('#sign').click();
    const customer = await window({ label: 'Customer', url: '/windows.html' });
    // Its own storage: the admin's sign-in doesn't carry over.
    const who = await customer.locator('#name').textContent();
    if (who !== 'nobody') throw new Error(`the second window shares storage: signed in as ${who}`);
    await customer.locator('#act').click();
    // Acting in the first window cuts back to it.
    await page.locator('#act').click();
  },
);
