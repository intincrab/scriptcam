import { defineTake } from '../../src/index.ts';

export default defineTake(
  {
    serve: './app',
    url: '/people.html',
    viewport: { width: 900, height: 560 },
    slowMo: 100,
    tail: 300,
    redact: ['.email', '[data-secret]', '#team'],
  },
  async ({ page, pause }) => {
    await page.locator('.email').first().click();
    await page.locator('#key').click();
    await page.selectOption('#team', 'Project Falcon');
    await pause(300);
  },
);
