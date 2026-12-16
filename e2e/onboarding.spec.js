import { test, expect } from './fixtures/extension.js';

test('fresh installation opens onboarding', async ({ context, extensionId }) => {
  const url = `chrome-extension://${extensionId}/src/html/onboarding.html`;

  await expect
    .poll(() => context.pages().some(page => page.url() === url), { timeout: 10000 })
    .toBe(true);

  const page = context.pages().find(page => page.url() === url);

  await expect(
    page.getByRole('heading', {
      name: 'Solve. Sync. Grow.',
      exact: true,
    }),
  ).toBeVisible();
});

test('onboarding navigates to GitHub authentication', async ({ context, extensionId }) => {
  const page = await context.newPage();

  await page.goto(`chrome-extension://${extensionId}/src/html/onboarding.html`);

  await expect(page.locator('.onboarding-steps li')).toHaveCount(3);

  await page
    .getByRole('link', {
      name: /Get started/,
    })
    .click();

  await expect(page).toHaveURL(`chrome-extension://${extensionId}/src/html/device-auth.html`);

  await expect(page.locator('#repository-selection')).toBeHidden();

  await expect(page.locator('#start-auth')).toBeEnabled();

  await expect(page.locator('#continue-workspace')).toBeHidden();
});

test('disconnected popup provides setup guide', async ({ popup, context, extensionId }) => {
  await expect(popup.locator('#auth_mode')).toBeVisible();

  const link = popup.locator('#setup-guide');

  await expect(link).toBeVisible();

  const [page] = await Promise.all([context.waitForEvent('page'), link.click()]);

  await expect(page).toHaveURL(`chrome-extension://${extensionId}/src/html/onboarding.html`);
});
