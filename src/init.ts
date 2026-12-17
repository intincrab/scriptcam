import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CONFIG_NAMES } from './config.ts';
import { findPlaywrightConfig } from './spec.ts';

export interface InitOptions {
  /** The project folder. */
  dir: string;
  /** The page to film. Its origin becomes the base URL; default https://example.com. */
  url?: string;
}

export interface InitResult {
  /** Files written, relative to the folder. */
  written: string[];
  /** Files left as they were, because they were already there. */
  skipped: string[];
  /** Set when `out/` was added to .gitignore. */
  gitignore?: string;
  /** The take to film first. */
  take: string;
  /** Set when the project has a Playwright config: its specs can be filmed as they are. */
  playwrightConfig?: string;
  /** Set when scriptcam isn't in the project's package.json. */
  install?: string;
}

const DEFAULT_URL = 'https://example.com';

/**
 * `scriptcam init`: a scriptcam.config.ts with the base URL and a look, and a first
 * take beside it that films without changes. Files already there are kept.
 */
export async function init(opts: InitOptions): Promise<InitResult> {
  const dir = path.resolve(opts.dir);
  let url: URL;
  try {
    url = new URL(opts.url ?? DEFAULT_URL);
  } catch {
    throw new Error(`${opts.url} isn't a URL: give one like http://localhost:3000`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`${opts.url} isn't a web page: give an http:// or https:// URL`);

  const written: string[] = [];
  const skipped: string[] = [];
  const write = async (rel: string, content: string): Promise<void> => {
    const file = path.join(dir, rel);
    if (existsSync(file)) {
      skipped.push(rel);
      return;
    }
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
    written.push(rel);
  };

  const existingConfig = CONFIG_NAMES.find((n) => existsSync(path.join(dir, n)));
  if (existingConfig) skipped.push(existingConfig);
  else await write('scriptcam.config.ts', configFile(url.origin));
  const take = path.join('takes', 'hello.take.ts');
  await write(take, takeFile(url.pathname + url.search + url.hash));

  let gitignore: string | undefined;
  const ignoreFile = path.join(dir, '.gitignore');
  const ignore = await readFile(ignoreFile, 'utf8').catch(() => undefined);
  if (ignore !== undefined ? !/^\/?out\/?\s*$/m.test(ignore) : existsSync(path.join(dir, '.git'))) {
    await appendFile(ignoreFile, `${ignore && !ignore.endsWith('\n') ? '\n' : ''}# scriptcam's videos and recordings\nout/\n`);
    gitignore = '.gitignore';
  }

  const pkg = await readFile(path.join(dir, 'package.json'), 'utf8')
    .then((s) => JSON.parse(s) as { dependencies?: object; devDependencies?: object; name?: string })
    .catch(() => undefined);
  const has = pkg && (pkg.name === 'scriptcam' || 'scriptcam' in (pkg.dependencies ?? {}) || 'scriptcam' in (pkg.devDependencies ?? {}));
  const playwrightConfig = findPlaywrightConfig(dir);

  return {
    written,
    skipped,
    ...(gitignore ? { gitignore } : {}),
    take,
    ...(playwrightConfig ? { playwrightConfig: path.relative(dir, playwrightConfig) } : {}),
    ...(has ? {} : { install: 'npm install --save-dev scriptcam && npx playwright install chromium' }),
  };
}

export function formatInit(r: InitResult): string {
  const lines: string[] = [];
  for (const f of r.written) lines.push(`  wrote  ${f}`);
  for (const f of r.skipped) lines.push(`  kept   ${f} (already there)`);
  if (r.gitignore) lines.push(`  added  out/ to ${r.gitignore}`);
  lines.push('', 'Next:');
  let n = 1;
  if (r.install) lines.push(`  ${n++}. ${r.install}`);
  lines.push(`  ${n++}. npx scriptcam doctor`);
  lines.push(`  ${n++}. npx scriptcam record ${r.take}`);
  if (r.playwrightConfig) lines.push('', `This project has ${r.playwrightConfig}: film a test from it as it is, with`, '  npx scriptcam record tests/example.spec.ts --grep "test title"');
  return lines.join('\n');
}

function configFile(origin: string): string {
  return `import { defineConfig } from 'scriptcam';

// Settings every take in this project shares. A take's own settings win.
export default defineConfig({
  // Where the takes' relative URLs go: your app, such as http://localhost:3000.
  baseURL: '${origin}',
  viewport: { width: 1280, height: 800 },
  // CSS selectors to blur before anything reaches a frame, such as '.email'.
  redact: [],
  look: {
    background: ['#7b8cf5', '#c07fd6'],
  },
});
`;
}

function takeFile(start: string): string {
  return `import { defineTake } from 'scriptcam';

export default defineTake({ url: '${start.replace(/'/g, "\\'")}' }, async ({ mark, pause, scroll }) => {
  mark('The page');
  await pause(1000);
  await scroll(600);
  await pause(800);
  await scroll(-600);
  await pause(500);

  // Take \`page\` above and act the way a person would; the camera follows what you touch:
  // await page.getByRole('button', { name: 'Sign up' }).click();
  // await page.getByLabel('Email').fill('ada@example.com');
});
`;
}
