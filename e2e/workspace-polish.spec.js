import { test, expect } from './fixtures/connected.js';

async function openWorkspace(context, extensionId) {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/html/dashboard.html`);
  await expect(page.locator('#p_solved')).toHaveText('3');
  return page;
}

test('contribution tooltip renders real activity and keyboard focus', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  await connectedPopup.worker.evaluate(async () =>
    chrome.storage.local.set({
      'leetogit_activity_v1:test': {
        repo: 'mock-owner/leetogit-test',
        at: new Date().toISOString(),
        kind: 'success',
        problem: '0001-two-sum',
        language: 'Java',
        runtime: '2 ms',
      },
    }),
  );
  const page = await openWorkspace(context, extensionId);
  const cell = page.locator('#overviewHeat .heat-cell[data-level="1"]');
  await expect(cell).toHaveCount(1);
  await cell.hover();
  await expect(page.getByRole('tooltip')).toContainText('1 problem active');
  await expect(page.getByRole('tooltip')).toContainText('0001 two sum');
  await cell.click();
  await expect(page.locator('#overviewHeat .heat-detail')).toContainText('Java');
  await page.locator('#refresh-counts').focus();
  await cell.focus();
  await expect(page.getByRole('tooltip')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
});

test('repository switch with idle LeetCode tab verifies access, resets legacy cache, preserves history', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  const page = await openWorkspace(context, extensionId);
  const idleTab = await context.newPage();
  await idleTab.route('https://leetcode.com/**', route =>
    route.fulfill({ contentType: 'text/html', body: '<html><body>Idle LeetCode</body></html>' }),
  );
  await idleTab.goto('https://leetcode.com/problems/two-sum/');
  await connectedPopup.worker.evaluate(async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async (input, opts) => {
      const path = new URL(typeof input === 'string' ? input : input.url).pathname;
      const json = (data, status = 200) =>
        new Response(JSON.stringify(data), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });
      if (path === '/user/installations')
        return json({
          installations: [
            {
              id: 1,
              suspended_at: null,
              permissions: { contents: 'write' },
            },
          ],
        });

      if (path === '/user/installations/1/repositories')
        return json({
          repositories: [
            {
              full_name: 'mock-owner/next',
              permissions: { push: true },
              archived: false,
              disabled: false,
            },
          ],
        });

      if (path === '/repos/mock-owner/denied') return json({ message: 'Forbidden' }, 403);
      if (path === '/repos/mock-owner/next')
        return json({
          id: 100002,
          full_name: 'mock-owner/next',
          default_branch: 'main',
          permissions: { push: true },
        });
      if (path === '/repos/mock-owner/next/git/trees/main')
        return json({ sha: 'next-tree', truncated: false, tree: [] });
      return original(input, opts);
    };
    await chrome.storage.local.set({
      'leetogit_activity_v1:old': {
        repo: 'mock-owner/leetogit-test',
        at: new Date().toISOString(),
        kind: 'success',
        problem: '0001-two-sum',
      },
    });
  });
  await page.getByRole('button', { name: 'Repositories', exact: true }).click();
  await page.locator('#new-repository').fill('mock-owner/denied');
  await page.locator('#switch-repository').click();
  await expect(page.locator('#switch-status')).toContainText('HTTP 403');
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.getByRole('button', { name: 'Got it' }).click();
  await expect(page.locator('#repos [data-repo]')).toHaveText('mock-owner/LeetoGit-Test');
  await page.locator('#new-repository').fill('mock-owner/next');
  await page.locator('#switch-repository').click();
  await expect(page.locator('#switch-status')).toContainText('Future uploads');
  await expect(page.locator('#repos [data-repo]')).toHaveText('mock-owner/next');
  await expect(page.locator('#p_solved')).toHaveText('0');
  const data = await page.evaluate(() =>
    chrome.storage.local.get(['leethub_hook', 'stats', 'leetogit_activity_v1:old']),
  );
  expect(data.leethub_hook).toBe('mock-owner/next');
  expect(data.stats.shas).toEqual({});
  expect(data['leetogit_activity_v1:old'].problem).toBe('0001-two-sum');
});

test('repository switch is blocked only during a reserved synchronization', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  const page = await openWorkspace(context, extensionId);
  const leetcode = await context.newPage();
  await leetcode.route('https://leetcode.com/**', route =>
    route.fulfill({ contentType: 'text/html', body: '<html><body>LeetCode test</body></html>' }),
  );
  await leetcode.goto('https://leetcode.com/problems/two-sum/');
  // Simulate a held reservation in trusted background session storage.
  await connectedPopup.worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://leetcode.com/problems/two-sum/*' });
    await chrome.storage.session.set({
      leetogit_sync_lease_v1: {
        id: 'test-lease',
        tabId: tab.id,
        documentId: 'test-document',
        repo: 'mock-owner/LeetoGit-Test',
        generation: null,
      },
    });
  });
  await page.getByRole('button', { name: 'Repositories', exact: true }).click();
  await page.locator('#new-repository').fill('mock-owner/next');
  await page.locator('#switch-repository').click();
  await expect(page.locator('#switch-status')).toContainText('submission or upload is in progress');
  await expect(page.getByRole('alertdialog')).toContainText('Synchronization in progress');
  await page.getByRole('button', { name: 'Got it' }).click();
  await expect(page.locator('#new-repository')).toHaveValue('mock-owner/next');
  await expect(page.locator('#repos [data-repo]')).toHaveText('mock-owner/LeetoGit-Test');
  await leetcode.close();
});
