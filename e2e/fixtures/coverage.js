import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function enableBrowserCoverage(context) {
  const pages = new Set();
  const collected = new WeakMap();
  let collecting = null;
  const originalNewPage = context.newPage.bind(context);

  async function collectPage(page) {
    if (collected.get(page) || page.isClosed()) return [];
    const coverage = await page.coverage.stopJSCoverage();
    collected.set(page, true);
    return coverage;
  }

  context.newPage = async (...args) => {
    const page = await originalNewPage(...args);

    await page.coverage.startJSCoverage({
      resetOnNavigation: false,
    });

    pages.add(page);

    const originalClose = page.close.bind(page);
    page.close = async (...closeArgs) => {
      if (!collected.get(page) && !page.isClosed()) {
        await collectPage(page);
      }
      return originalClose(...closeArgs);
    };

    return page;
  };

  async function collectAll() {
    if (collecting) return collecting;
    collecting = (async () => {
      const entries = [];

      for (const page of pages) {
        let coverage;
        try {
          coverage = await collectPage(page);
        } catch {
          if (!page.isClosed()) throw new Error('Coverage collection failed');
          continue;
        }

        for (const entry of coverage) {
          if (
            !entry.url.startsWith('chrome-extension://') ||
            !entry.url.includes('/src/js/') ||
            entry.url.includes('/static/')
          ) {
            continue;
          }

          const sourcePath = new URL(entry.url).pathname.slice(1);

          entries.push({
            ...entry,
            url: pathToFileURL(resolve(sourcePath)).href,
          });
        }
      }

      if (entries.length) {
        await mkdir('coverage-data', { recursive: true });

        await writeFile(`coverage-data/${randomUUID()}.json`, JSON.stringify(entries));
      }
    })();
    return collecting;
  }

  return collectAll;
}
