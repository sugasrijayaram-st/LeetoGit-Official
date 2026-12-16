import { test, expect } from './fixtures/connected.js';

const changedPreferences = {
  leetogit_sync_enabled: false,
  useDifficultyFolder: true,
  useLanguageFolder: true,
  useTimestampFilename: true,
  autoCommitSolutionPost: false,
  custom_commit_message: 'Custom message',
  leetogit_theme: 'dark',
  leetogit_reduce_motion: true,
};

const defaultPreferences = {
  leetogit_sync_enabled: true,
  useDifficultyFolder: false,
  useLanguageFolder: false,
  useTimestampFilename: false,
  autoCommitSolutionPost: true,
  custom_commit_message: null,
  leetogit_theme: null,
  leetogit_reduce_motion: false,
};

async function verifyReset(page) {
  await expect
    .poll(() =>
      page.evaluate(keys => chrome.storage.local.get(keys), Object.keys(defaultPreferences)),
    )
    .toEqual(defaultPreferences);

  const data = await page.evaluate(() =>
    chrome.storage.local.get([
      'leetogit_credentials_v1',
      'leethub_token',
      'leethub_hook',
      'stats',
      'leetogit_activity_v1:reset-test',
    ]),
  );

  expect(data.leetogit_credentials_v1.accessToken).toBe('mock-test-token');
  expect(data.leethub_token).toBeUndefined();
  expect(data.leethub_hook).toBe('mock-owner/LeetoGit-Test');
  expect(data.stats.solved).toBe(999);
  expect(data['leetogit_activity_v1:reset-test'].problem).toBe('0001-two-sum');
}

async function prepare(page) {
  await page.evaluate(async preferences => {
    await chrome.storage.local.set({
      ...preferences,
      'leetogit_activity_v1:reset-test': {
        repo: 'mock-owner/leetogit-test',
        at: new Date().toISOString(),
        kind: 'success',
        problem: '0001-two-sum',
      },
    });
  }, changedPreferences);
}

test('popup resets preferences without deleting connection or history', async ({
  connectedPopup,
}) => {
  const { popup } = connectedPopup;

  await prepare(popup);
  await popup.locator('#quick-preferences summary').click();

  popup.once('dialog', dialog => dialog.accept());

  await popup.locator('#reset-preferences').click();

  await expect(popup.locator('#reset-preferences-status')).toHaveText(
    'Default preferences restored.',
  );

  await verifyReset(popup);
});

test('workspace resets preferences without deleting connection or history', async ({
  connectedPopup: _connectedPopup,
  context,
  extensionId,
}) => {
  const page = await context.newPage();

  await page.goto(`chrome-extension://${extensionId}/src/html/dashboard.html#settings`);

  await prepare(page);

  await expect(
    page.getByRole('checkbox', {
      name: 'Difficulty folders',
      exact: true,
    }),
  ).toBeChecked();

  page.once('dialog', dialog => dialog.accept());

  await page.locator('#reset-preferences').click();

  await expect(page.locator('#reset-preferences-status')).toHaveText(
    'Default preferences restored.',
  );

  await expect(
    page.getByRole('checkbox', {
      name: 'Difficulty folders',
      exact: true,
    }),
  ).not.toBeChecked();

  await verifyReset(page);
});
