import { test, expect } from './fixtures/connected.js';

async function openRepositories(context, extensionId) {
  const page = await context.newPage();

  await page.goto(`chrome-extension://${extensionId}/src/html/dashboard.html#repos`);

  await expect(page.locator('#repos')).toBeVisible();

  return page;
}

test('disconnect clears connection but preserves preferences and history', async ({
  connectedPopup: _connectedPopup,
  context,
  extensionId,
}) => {
  const page = await openRepositories(context, extensionId);

  await page.evaluate(() =>
    chrome.storage.local.set({
      useDifficultyFolder: true,
      leethub_username: 'mock-owner',
      'leetogit_activity_v1:disconnect-test': {
        repo: 'mock-owner/leetogit-test',
        at: new Date().toISOString(),
        kind: 'success',
        problem: '0001-two-sum',
      },
    }),
  );

  page.once('dialog', dialog => dialog.accept());

  await page.locator('#disconnect-github').click();

  await expect(page.locator('#connection-action-status')).toContainText('Disconnected locally');

  const data = await page.evaluate(() =>
    chrome.storage.local.get([
      'leetogit_credentials_v1',
      'leethub_token',
      'leethub_username',
      'leethub_hook',
      'leetogit_token_expires_at',
      'leetogit_registry_active',
      'useDifficultyFolder',
      'leetogit_activity_v1:disconnect-test',
    ]),
  );

  expect(data.leetogit_credentials_v1).toBeUndefined();
  expect(data.leethub_token).toBeUndefined();
  expect(data.leethub_username).toBeNull();
  expect(data.leethub_hook).toBeNull();
  expect(data.leetogit_token_expires_at).toBeUndefined();
  expect(data.leetogit_registry_active).toBeNull();
  expect(data.useDifficultyFolder).toBe(true);

  expect(data['leetogit_activity_v1:disconnect-test'].problem).toBe('0001-two-sum');
});

test('reconnect clears old local credentials before authentication', async ({
  connectedPopup: _connectedPopup,
  context,
  extensionId,
}) => {
  const page = await openRepositories(context, extensionId);

  page.once('dialog', dialog => dialog.accept());

  await page.locator('#reconnect-github').click();

  await expect(page).toHaveURL(/device-auth\.html$/);

  const data = await page.evaluate(() =>
    chrome.storage.local.get(['leetogit_credentials_v1', 'leethub_token', 'leethub_hook']),
  );

  expect(data.leetogit_credentials_v1).toBeUndefined();
  expect(data.leethub_token).toBeUndefined();
  expect(data.leethub_hook).toBeNull();

  await expect(page.locator('#start-auth')).toBeEnabled();
});

test('disconnect is allowed with an idle LeetCode tab', async ({
  connectedPopup: _connectedPopup,
  context,
  extensionId,
}) => {
  const page = await openRepositories(context, extensionId);
  const leetcode = await context.newPage();

  await leetcode.route('https://leetcode.com/**', route =>
    route.fulfill({
      contentType: 'text/html',
      body: '<html><body>LeetCode test</body></html>',
    }),
  );

  await leetcode.goto('https://leetcode.com/problems/two-sum/');

  page.once('dialog', dialog => dialog.accept());

  await page.locator('#disconnect-github').click();

  await expect(page.locator('#connection-action-status')).toContainText('Disconnected locally');

  const data = await page.evaluate(() =>
    chrome.storage.local.get(['leetogit_credentials_v1', 'leethub_token']),
  );

  expect(data.leetogit_credentials_v1).toBeUndefined();
  expect(data.leethub_token).toBeUndefined();

  await leetcode.close();
});

test('cancelling disconnect preserves the existing connection', async ({
  connectedPopup: _connectedPopup,
  context,
  extensionId,
}) => {
  const page = await openRepositories(context, extensionId);

  page.once('dialog', dialog => dialog.dismiss());

  await page.locator('#disconnect-github').click();

  const data = await page.evaluate(() =>
    chrome.storage.local.get(['leetogit_credentials_v1', 'leethub_token', 'leethub_hook']),
  );

  expect(data.leetogit_credentials_v1.accessToken).toBe('mock-test-token');
  expect(data.leethub_token).toBeUndefined();
  expect(data.leethub_hook).toBe('mock-owner/LeetoGit-Test');
});
