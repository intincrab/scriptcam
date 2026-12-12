import type { Locator, Page } from 'playwright';
import { defineTake } from '../../src/index.ts';
import type { Box } from '../../src/types.ts';

/** What Playwright itself measured, for the test to compare the track against. */
export interface Expected {
  name: string;
  box: Box;
  /** Node clock just before and just after the action, epoch ms. */
  before: number;
  after: number;
}
export const expected: Expected[] = [];

async function act(name: string, locator: Locator, action: () => Promise<unknown>): Promise<void> {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${name} is not visible`);
  const before = Date.now();
  await action();
  expected.push({ name, box, before, after: Date.now() });
}

async function scrollBy(page: Page, dy: number): Promise<void> {
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, dy / 5);
}

export default defineTake(
  { serve: './app', url: '/', viewport: { width: 960, height: 600 }, slowMo: 50, tail: 300 },
  async ({ page, mark }) => {
    mark('start');
    const note = page.getByPlaceholder('Write a note');
    await act('note', note, () => note.click());
    await note.pressSequentially('hello', { delay: 30 });
    await note.press('Enter');
    const agree = page.getByLabel('I agree');
    await act('agree', agree, () => agree.check());
    const go = page.getByRole('button', { name: 'Go' });
    await act('go', go, () => go.click());
    await page.waitForTimeout(1200); // long enough for the camera to hold a shot
    await page.mouse.move(400, 300);
    await scrollBy(page, 600);
    await page.waitForTimeout(800);
    await page.getByRole('link', { name: 'Next page' }).click();
    await page.waitForLoadState('load');
    mark('end');
  },
);
