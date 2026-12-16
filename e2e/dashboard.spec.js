import { test, expect } from './fixtures/connected.js';

test('connected repository displays correctly', async ({ connectedPopup }) => {
  const { popup } = connectedPopup;

  await expect(popup.locator('#commit_mode')).toBeVisible();
  await expect(popup.locator('#auth_mode')).toBeHidden();
  await expect(popup.locator('#hook_mode')).toBeHidden();

  await expect(popup.locator('#repo_url a')).toHaveText('mock-owner/LeetoGit-Test');

  await expect(popup.locator('#repo_url a')).toHaveAttribute(
    'href',
    'https://github.com/mock-owner/LeetoGit-Test',
  );
});

test('dashboard calculates unique verified problems', async ({ connectedPopup }) => {
  const { popup } = connectedPopup;

  await expect(popup.locator('#p_solved')).toHaveText('3');
  await expect(popup.locator('#p_solved_easy')).toHaveText('1');
  await expect(popup.locator('#p_solved_medium')).toHaveText('1');
  await expect(popup.locator('#p_solved_hard')).toHaveText('1');

  const stored = await popup.evaluate(async () =>
    chrome.storage.local.get(['stats', 'leetogit_registry_active']),
  );

  expect(stored.leetogit_registry_active.counts).toEqual({
    solved: 3,
    easy: 1,
    medium: 1,
    hard: 1,
  });

  expect(stored.stats.solved).toBe(999);
});

test('failed refresh preserves verified statistics', async ({ connectedPopup }) => {
  const { popup, worker } = connectedPopup;

  await worker.evaluate(() => {
    globalThis.__testGitHubFailure = true;
  });

  await popup
    .getByRole('button', {
      name: 'Refresh repository counts',
    })
    .click();

  await expect(popup.locator('#refresh-status')).toContainText('Counts not refreshed');

  await expect(popup.locator('#p_solved')).toHaveText('3');
  await expect(popup.locator('#p_solved_easy')).toHaveText('1');
  await expect(popup.locator('#p_solved_medium')).toHaveText('1');
  await expect(popup.locator('#p_solved_hard')).toHaveText('1');

  await expect(popup.locator('#refresh-counts')).toBeEnabled();
});
