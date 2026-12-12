import path from 'node:path';
import { defineTake } from '../../src/index.ts';

// A short take on the test app: a click, some typing, a checkbox, a button.
// `serve` is absolute so copies of this file elsewhere still find the app.
export default defineTake(
  { serve: path.join(import.meta.dirname, '../../test/fixtures/app'), url: '/', viewport: { width: 960, height: 600 }, tail: 300 },
  async ({ page }) => {
    await page.getByPlaceholder('Write a note').click();
    await page.getByPlaceholder('Write a note').pressSequentially('bench', { delay: 40 });
    await page.getByLabel('I agree').check();
    await page.locator('#go').click();
  },
);
