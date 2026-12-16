import { enableBrowserCoverage } from './coverage.js';
import { test as base, chromium } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const extensionPath = path.resolve(
  process.env.LEETOGIT_EXTENSION_PATH ?? fileURLToPath(new URL('../../', import.meta.url)),
);
const browserChannel = process.env.LEETOGIT_BROWSER_CHANNEL ?? 'chromium';

export const test = base.extend({
  context: async ({ browserName: _browserName }, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: browserChannel,
      headless: true,
      args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
    });

    const collectCoverage =
      process.env.LEETOGIT_COVERAGE === '1' ? await enableBrowserCoverage(context) : async () => {};

    try {
      await context.route(/^https?:\/\//, route => route.abort());
      await use(context);
    } finally {
      try {
        await collectCoverage();
      } finally {
        await context.close();
      }
    }
  },

  extensionId: async ({ context }, use) => {
    let worker = context
      .serviceWorkers()
      .find(worker => worker.url().startsWith('chrome-extension://'));

    if (!worker) {
      worker = await context.waitForEvent('serviceworker', {
        predicate: worker => worker.url().startsWith('chrome-extension://'),
      });
    }

    await use(new URL(worker.url()).hostname);
  },

  popup: async ({ context, extensionId }, use) => {
    const page = await context.newPage();

    await page.goto(`chrome-extension://${extensionId}/src/html/popup.html`);

    await use(page);
  },
});

export { expect } from '@playwright/test';
