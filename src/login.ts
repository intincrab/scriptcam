import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

/** How often the session is saved while the window is open, ms. */
const SAVE_EVERY_MS = 1000;

/**
 * Opens a browser window at `url` for you to sign in by hand, and saves the
 * session (cookies and local storage) to `file` until you close the window.
 * A take reads it back with `storageState`, so it starts signed in.
 * The file holds live session tokens: keep it out of version control.
 */
export async function login(url: string, file: string): Promise<{ file: string; cookies: number }> {
  const out = path.resolve(file);
  await mkdir(path.dirname(out), { recursive: true });
  let cookies = 0;
  const browser = await chromium.launch({ headless: false });
  // A page that won't load, or anything else that throws, must not leave the window open.
  try {
    const context = await browser.newContext({ viewport: null });
    const page = await context.newPage();
    await page.goto(url);
    const save = async (): Promise<void> => {
      const state = await context.storageState();
      cookies = state.cookies.length;
      await writeFile(out, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
    };
    // The window can close at any moment, so keep the file current while it is open.
    const closed = new Promise<void>((resolve) => {
      browser.on('disconnected', () => resolve());
      context.on('page', (p) => p.on('close', () => void (context.pages().length === 0 && resolve())));
      page.on('close', () => void (context.pages().length === 0 && resolve()));
    });
    for (let done = false; !done; ) {
      await save().catch(() => {});
      done = await Promise.race([closed.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), SAVE_EVERY_MS))]);
    }
  } finally {
    await browser.close().catch(() => {});
  }
  return { file: out, cookies };
}
