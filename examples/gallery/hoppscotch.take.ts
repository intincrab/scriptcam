import { defineTake } from '../../src/index.ts';

// Hoppscotch (hoppscotch.io): send a GET to a public API and read the response.
export default defineTake({ baseURL: 'https://hoppscotch.io', url: '/', slowMo: 300, look: { background: '../backgrounds/peacock.jpg' } }, async ({ page, mark, pause, scroll }) => {
  await pause(800);
  mark('Enter a URL');
  const url = page.getByRole('textbox', { name: 'Enter a URL or paste a cURL command' });
  await url.click();
  await page.keyboard.press('Meta+A');
  await page.keyboard.type('https://api.github.com/repos/microsoft/playwright', { delay: 45 });
  await pause(400);

  mark('Send it');
  await page.getByRole('button').filter({ hasText: /^Send$/ }).first().click();
  await page.getByText('200').first().waitFor({ timeout: 15000 }).catch(() => {});
  await pause(1500);

  mark('Read the response');
  await scroll(720, { at: { x: 900, y: 600 } });
  await pause(1500);
});
