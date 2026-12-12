import { defineTake } from '../../src/index.ts';

// Squoosh (squoosh.app): open a sample photo, switch the codec, lower the quality,
// and compare the two sides.
export default defineTake({ baseURL: 'https://squoosh.app', url: '/', slowMo: 300, look: { background: '../backgrounds/tiger.jpg' } }, async ({ page, mark, pause }) => {
  await pause(800);
  mark('Open a sample photo');
  await page.getByRole('button', { name: /Large photo/ }).click();
  await page.getByRole('slider', { name: /Quality/ }).waitFor();
  await pause(1500);

  mark('Switch to WebP');
  await page.getByRole('combobox').nth(1).selectOption('WebP');
  await pause(2000);

  mark('Lower the quality');
  const quality = page.getByRole('spinbutton').last();
  await quality.click();
  await quality.press('Meta+A');
  await quality.pressSequentially('40', { delay: 120 });
  await quality.press('Enter');
  await pause(2500);

  mark('Compare the sides');
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width / 2, height / 2);
  await page.mouse.down();
  await page.mouse.move(width * 0.25, height / 2, { steps: 25 });
  await page.mouse.move(width * 0.7, height / 2, { steps: 35 });
  await page.mouse.up();
  await pause(1500);
});
