import { defineTake } from '../../src/index.ts';

// Private things a take must keep out of its video and files; see leaks.test.ts.
export default defineTake(
  { serve: './app', url: '/private.html', viewport: { width: 800, height: 480 }, redact: ['.email'], redactStyle: 'block', slowMo: 0 },
  async ({ page, pause }) => {
    await pause(500);
    await page.click('#route');
    await pause(300);
    await page.click('#reset');
    await page.waitForURL(/next/);
    await pause(300);
  },
);
