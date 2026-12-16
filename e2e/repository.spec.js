import { test, expect } from './fixtures/connected.js';

test('legacy repository settings redirect to unified workspace', async ({
  connectedPopup: _connectedPopup,
  context,
  extensionId,
}) => {
  const page = await context.newPage();

  await page.goto(`chrome-extension://${extensionId}/src/html/welcome.html`);

  await expect(page).toHaveURL(`chrome-extension://${extensionId}/src/html/dashboard.html#repos`);

  await expect(page.locator('#repos')).toBeVisible();

  await expect(page.locator('#repos [data-repo]')).toHaveText('mock-owner/LeetoGit-Test');

  await expect(page.locator('#p_solved')).toHaveText('3');
});

test('popup repository settings link opens unified workspace', async ({
  connectedPopup,
  extensionId,
}) => {
  const { popup } = connectedPopup;

  await expect(popup.locator('#welcome_URL')).toHaveAttribute(
    'href',
    `chrome-extension://${extensionId}/src/html/dashboard.html#repos`,
  );

  await expect(popup.locator('#hook_URL')).toHaveAttribute(
    'href',
    `chrome-extension://${extensionId}/src/html/dashboard.html#repos`,
  );
});

test('disconnected repository workspace allows fresh authentication', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();

  await page.goto(`chrome-extension://${extensionId}/src/html/dashboard.html#repos`);

  await expect(page.locator('#connected-account')).toHaveText('No GitHub account connected');

  await expect(page.locator('#repo-link')).toBeHidden();

  await expect(page.locator('#switch-repository')).toBeDisabled();

  await page.locator('#reconnect-github').click();

  await expect(page).toHaveURL(`chrome-extension://${extensionId}/src/html/device-auth.html`);
});
