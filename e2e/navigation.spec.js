import { test, expect } from './fixtures/connected.js';

test('workspace logo returns to Overview', async ({
  connectedPopup: _connectedPopup,
  context,
  extensionId,
}) => {
  const page = await context.newPage();

  await page.goto(`chrome-extension://${extensionId}/src/html/dashboard.html#settings`);

  await expect(page.locator('#settings')).toBeVisible();

  await page.locator('#workspace-home').click();

  await expect(page.locator('#overview')).toBeVisible();
  await expect(page).toHaveURL(/#overview$/);

  await expect(page.locator('[data-page="overview"]')).toHaveAttribute('aria-current', 'page');
});

test('popup logo opens workspace Overview', async ({ connectedPopup, context, extensionId }) => {
  const { popup } = connectedPopup;

  const [page] = await Promise.all([
    context.waitForEvent('page'),
    popup.locator('#popup-home').click(),
  ]);

  await expect(page).toHaveURL(
    `chrome-extension://${extensionId}/src/html/dashboard.html#overview`,
  );

  await expect(page.locator('#overview')).toBeVisible();
});

for (const name of ['device-auth', 'onboarding']) {
  test(`${name} logo opens Overview`, async ({ context, extensionId }) => {
    const page = await context.newPage();

    await page.goto(`chrome-extension://${extensionId}/src/html/${name}.html`);

    await page.locator('#auth-home').click();

    await expect(page).toHaveURL(/dashboard\.html#overview$/);
    await expect(page.locator('#overview')).toBeVisible();
  });
}
