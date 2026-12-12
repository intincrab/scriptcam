import { defineTake } from '../../src/index.ts';
import type { Box } from '../../src/types.ts';

/** What Playwright measured inside the nested iframe, on the page's coordinates. */
export const measured: { note?: Box; go?: Box } = {};

export default defineTake(
  { serve: './app', url: '/framed.html', viewport: { width: 960, height: 600 }, tail: 300 },
  async ({ page, scroll }) => {
    const app = page.frameLocator('#outer').frameLocator('#inner');
    const note = app.getByPlaceholder('Write a note');
    measured.note = (await note.boundingBox()) ?? undefined;
    await note.click();
    await note.pressSequentially('hi', { delay: 30 });
    // Scroll the app's own document, with the pointer over it.
    await scroll(300, { at: { x: 400, y: 300 } });
    const go = app.locator('#go');
    await go.scrollIntoViewIfNeeded();
    measured.go = (await go.boundingBox()) ?? undefined;
    await go.click();
  },
);
