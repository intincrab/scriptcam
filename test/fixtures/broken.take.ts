import { defineTake } from '../../src/index.ts';

export default defineTake({ serve: './app', url: '/', slowMo: 0, tail: 0 }, async ({ page }) => {
  await page.getByRole('button', { name: 'Does not exist' }).click({ timeout: 500 });
});
