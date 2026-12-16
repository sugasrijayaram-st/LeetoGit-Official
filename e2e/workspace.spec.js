import { test, expect } from './fixtures/connected.js';

test('workspace opens from popup and shows verified counts', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  const { popup } = connectedPopup;
  const link = popup.locator('#open-workspace');
  await expect(link).toBeVisible();
  const [page] = await Promise.all([context.waitForEvent('page'), link.click()]);
  await page.bringToFront();
  await expect(page).toHaveURL(`chrome-extension://${extensionId}/src/html/dashboard.html`);
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
  await expect(page.locator('#p_solved')).toHaveText('3');
  await expect(page.locator('#p_solved_easy')).toHaveText('1');
  await expect(page.locator('#p_solved_medium')).toHaveText('1');
  await expect(page.locator('#p_solved_hard')).toHaveText('1');
  await expect(page.locator('#recent-activity')).toContainText('No qualifying GitHub activity', {
    timeout: 10000,
  });
});

test('refresh counts keeps same-repository history request valid and shares imported activity across dashboards', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  const { worker } = connectedPopup;
  const day = new Date(Date.now() - 60_000).toISOString();
  const commits = [
    {
      sha: 'a'.repeat(40),
      commit: {
        committer: { date: day },
        author: { date: '2000-01-01T00:00:00Z' },
        message: 'LeetHub: Accepted',
      },
    },
    {
      sha: 'b'.repeat(40),
      commit: {
        committer: { date: day },
        author: { date: '2000-01-01T00:00:00Z' },
        message: 'Update solution',
      },
    },
    {
      sha: 'c'.repeat(40),
      commit: {
        committer: { date: day },
        author: { date: '2000-01-01T00:00:00Z' },
        message: 'LeetoGit: sync',
      },
    },
  ];
  await worker.evaluate(
    ({ commits, day }) => {
      globalThis.__testHistoryCommits = commits;
      globalThis.__testHistoryDelay = 500;
      globalThis.__testHistoryDetails = {
        [commits[0].sha]: {
          sha: commits[0].sha,
          commit: { committer: { date: day } },
          files: [{ filename: '0001-two-sum/0001-two-sum.py', status: 'modified' }],
        },
        [commits[1].sha]: {
          sha: commits[1].sha,
          commit: { committer: { date: day } },
          files: [{ filename: 'Java/Easy/0001-two-sum/TwoSum.java', status: 'modified' }],
        },
        [commits[2].sha]: {
          sha: commits[2].sha,
          commit: { committer: { date: day } },
          files: [{ filename: '0002-add-two-numbers/0002-add-two-numbers.py', status: 'modified' }],
        },
      };
    },
    { commits, day },
  );

  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/html/dashboard.html`);
  await expect
    .poll(() => worker.evaluate(() => globalThis.__testHistoryListRequests))
    .toBeGreaterThan(0);
  await page.locator('#refresh-counts').click();
  await expect(page.locator('#registry-status')).toContainText(
    'Verified 3 unique repository problems.',
  );
  await expect(page.locator('[data-history-status]').first()).toContainText('GitHub history', {
    timeout: 10000,
  });
  await expect(page.locator('[data-history-status]').first()).not.toContainText(
    'Repository changed',
  );
  await expect(page.locator('#overviewHeat .heat-summary strong').first()).toHaveText('2');
  await page.getByRole('button', { name: 'Analytics', exact: true }).click();
  await expect(page.locator('#analyticsHeat .heat-summary strong').first()).toHaveText('2');
  await page.getByRole('button', { name: 'Sync activity', exact: true }).click();
  await expect(page.locator('#activity-body tr')).toHaveCount(2);
  await expect(page.locator('#activity-body')).toContainText('GitHub activity');
});

test('popup, Overview, and Analytics share current streak from imported activity', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  const { popup, worker } = connectedPopup;
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const twoDaysAgo = new Date(yesterday);
  twoDaysAgo.setDate(twoDaysAgo.getDate() - 1);
  const commits = [
    { path: '0001-two-sum/0001-two-sum.py', date: twoDaysAgo },
    { path: '0002-add-two-numbers/0002-add-two-numbers.py', date: yesterday },
    { path: '0067-add-binary/0067-add-binary.js', date: yesterday },
    { path: '0094-binary-tree-inorder-traversal/solution.py', date: yesterday },
    { path: '0242-valid-anagram/0242-valid-anagram.py', date: yesterday },
    { path: '1290-convert-binary-number-in-a-linked-list-to-integer/solution.py', date: yesterday },
    { path: 'Java/Easy/0002-add-two-numbers/TwoNumbers.java', date: yesterday },
  ].map((item, index) => ({
    sha: String(index + 1).padStart(40, '0'),
    date: item.date.toISOString(),
    path: item.path,
  }));
  await worker.evaluate(commits => {
    globalThis.__testHistoryCommits = commits.map(commit => ({
      sha: commit.sha,
      commit: { committer: { date: commit.date }, author: { date: commit.date } },
    }));
    globalThis.__testHistoryDetails = Object.fromEntries(
      commits.map(commit => [
        commit.sha,
        {
          sha: commit.sha,
          commit: { committer: { date: commit.date } },
          files: [{ filename: commit.path, status: 'modified' }],
        },
      ]),
    );
  }, commits);

  await popup.reload();
  await expect(popup.locator('#popup-streak')).toHaveText('2 days', { timeout: 10000 });

  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/html/dashboard.html`);
  await expect(page.locator('[data-history-status]').first()).toContainText('GitHub history', {
    timeout: 10000,
  });
  await expect(page.locator('#overviewHeat .heat-summary strong').nth(1)).toHaveText('2 days');
  await page.getByRole('button', { name: 'Analytics', exact: true }).click();
  await expect(page.locator('#analyticsHeat .heat-summary strong').nth(1)).toHaveText('2 days');
  await expect(page.locator('#analyticsHeat .heat-summary strong').nth(2)).toHaveText('2 days');
});

test('partial GitHub history does not display a verified zero streak', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  const { worker, popup } = connectedPopup;
  await expect
    .poll(() =>
      worker.evaluate(async () => {
        const data = await chrome.storage.local.get(['leethub_hook', 'leetogit_registry_active']);
        const active = data.leetogit_registry_active;
        if (!data.leethub_hook || !active?.branch) return false;
        const key = `leetogit_history_v2:${data.leethub_hook.toLowerCase()}:${encodeURIComponent(active.branch)}`;
        return (await chrome.storage.local.get(key))[key]?.partial === false;
      }),
    )
    .toBe(true);
  await worker.evaluate(async () => {
    globalThis.__testGitHubFailure = true;
    const data = await chrome.storage.local.get([
      'leethub_hook',
      'leethub_user_id',
      'leethub_username',
      'leetogit_registry_active',
    ]);
    const active = data.leetogit_registry_active;
    const repo = data.leethub_hook.toLowerCase();
    const key = `leetogit_history_v2:${repo}:${encodeURIComponent(active.branch)}`;
    await chrome.storage.local.set({
      [key]: {
        repo,
        repositoryId: active.repositoryId,
        accountId: data.leethub_user_id,
        accountLogin: data.leethub_username,
        branch: active.branch,
        events: [],
        partial: true,
        refreshedAt: new Date().toISOString(),
      },
    });
  });
  await popup.reload();
  await expect(popup.locator('#popup-streak')).toHaveText('—');
  await expect(popup.locator('#popup-history-status')).toContainText('History unavailable');

  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/html/dashboard.html`);
  await expect(page.locator('[data-history-status]').first()).toContainText(
    'Partial GitHub history',
  );
  await expect(page.locator('#overviewHeat .heat-summary strong').nth(1)).toHaveText('—');
  await expect(page.locator('#overviewHeat .heat-summary strong').nth(2)).toHaveText('—');
});

test('history failure leaves contribution metrics unknown and retry loads the empty state', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  const { worker } = connectedPopup;
  await expect
    .poll(() =>
      worker.evaluate(async () => {
        const data = await chrome.storage.local.get(['leethub_hook', 'leetogit_registry_active']);
        const key = globalThis.LeetoGitRepositoryHistory.cacheKey(
          data.leethub_hook.toLowerCase(),
          data.leetogit_registry_active.branch,
        );
        const history = (await chrome.storage.local.get(key))[key];
        return history?.partial === false;
      }),
    )
    .toBe(true);
  await worker.evaluate(async () => {
    globalThis.__testGitHubFailure = true;
    const data = await chrome.storage.local.get(null);
    await chrome.storage.local.remove(
      Object.keys(data).filter(key => key.startsWith('leetogit_history_v2:')),
    );
  });
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/html/dashboard.html`);
  await expect(page.locator('[data-history-status]').first()).toContainText(
    'History not refreshed',
    { timeout: 10000 },
  );
  await expect(page.locator('#overviewHeat .heat-summary strong').first()).toHaveText('—');
  await expect(page.locator('#overviewHeat .heat-summary strong').nth(1)).toHaveText('—');
  await expect(page.locator('#overviewHeat .heat-summary strong').nth(2)).toHaveText('—');

  await worker.evaluate(() => {
    globalThis.__testGitHubFailure = false;
  });
  await page.locator('#retry-history').click();
  await expect(page.locator('[data-history-status]').first()).toContainText(
    'No qualifying GitHub solution activity',
    { timeout: 10000 },
  );
  await expect(page.locator('#overviewHeat .heat-summary strong').first()).toHaveText('0');
  await expect(page.locator('#overviewHeat .heat-summary strong').nth(1)).toHaveText('0 days');
  await expect(page.locator('#overviewHeat .heat-summary strong').nth(2)).toHaveText('0 days');
});

test('workspace navigation and shared preferences work', async ({
  connectedPopup: _connectedPopup,
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/html/dashboard.html`);
  await page.getByRole('button', { name: 'Analytics', exact: true }).click();
  await expect(page.locator('#analytics')).toBeVisible();
  await expect(page.locator('#analyticsHeat .heat-cell')).toHaveCount(364);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Difficulty folders', exact: true }).check();
  await expect
    .poll(() =>
      page.evaluate(
        async () => (await chrome.storage.local.get('useDifficultyFolder')).useDifficultyFolder,
      ),
    )
    .toBe(true);
  await page.reload();
  await expect(
    page.getByRole('checkbox', { name: 'Difficulty folders', exact: true }),
  ).toBeChecked();
});
