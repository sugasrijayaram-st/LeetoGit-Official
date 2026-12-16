import { test, expect } from './fixtures/connected.js';

test('reduced motion applies across extension pages', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  const { popup } = connectedPopup;
  const dashboard = await context.newPage();

  await dashboard.goto(`chrome-extension://${extensionId}/src/html/dashboard.html#settings`);

  const toggle = dashboard.locator('[data-pref="leetogit_reduce_motion"]');

  await expect(toggle).not.toBeChecked();

  await toggle.check();

  await expect(dashboard.locator('body')).toHaveClass(/reduce-motion/);

  await expect(popup.locator('html')).toHaveClass(/reduce-motion/);

  for (const name of ['device-auth', 'onboarding']) {
    const page = await context.newPage();

    await page.goto(`chrome-extension://${extensionId}/src/html/${name}.html`);

    await expect(page.locator('html')).toHaveClass(/reduce-motion/);

    await page.close();
  }

  // Legacy repository URL must redirect and preserve reduced motion.
  const legacyPage = await context.newPage();

  await legacyPage.goto(`chrome-extension://${extensionId}/src/html/welcome.html`);

  await expect(legacyPage).toHaveURL(
    `chrome-extension://${extensionId}/src/html/dashboard.html#repos`,
  );

  await expect(legacyPage.locator('body')).toHaveClass(/reduce-motion/);

  await expect(legacyPage.locator('#repos')).toBeVisible();

  await legacyPage.close();

  await popup.reload();

  await expect(popup.locator('html')).toHaveClass(/reduce-motion/);

  await toggle.uncheck();

  await expect(dashboard.locator('body')).not.toHaveClass(/reduce-motion/);

  await expect(popup.locator('html')).not.toHaveClass(/reduce-motion/);
});

test('system reduced motion is respected independently', async ({ connectedPopup }) => {
  const { popup } = connectedPopup;

  await popup.evaluate(() =>
    chrome.storage.local.set({
      leetogit_reduce_motion: false,
    }),
  );

  await popup.emulateMedia({
    reducedMotion: 'reduce',
  });

  await popup.evaluate(() => {
    const element = document.createElement('div');

    element.id = 'motion-test';
    element.style.transition = 'opacity 1s';
    element.style.animation = 'example 1s infinite';

    document.body.append(element);
  });

  const element = popup.locator('#motion-test');

  await expect(element).toHaveCSS('transition-duration', '0s');

  await expect(element).toHaveCSS('animation-name', 'none');

  await popup.emulateMedia({
    reducedMotion: 'no-preference',
  });

  await expect(element).toHaveCSS('transition-duration', '1s');

  await popup.evaluate(() =>
    chrome.storage.local.set({
      leetogit_reduce_motion: true,
    }),
  );

  await expect(element).toHaveCSS('transition-duration', '0s');

  await expect(element).toHaveCSS('animation-name', 'none');
});
