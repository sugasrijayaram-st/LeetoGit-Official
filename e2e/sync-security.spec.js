import { test, expect, solutionPath } from './fixtures/submission.js';

test('LeetCode isolated content scripts cannot read stored GitHub credentials', async ({
  submissionApp: app,
}) => {
  const result = await app.worker.evaluate(async () => {
    const stored = await chrome.storage.local.get('leetogit_credentials_v1');
    const [tab] = await chrome.tabs.query({ url: 'https://leetcode.com/problems/two-sum/*' });
    const [probe] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: async () => {
        try {
          await chrome.storage.local.get('leetogit_credentials_v1');
          return { readable: true };
        } catch {
          return { readable: false };
        }
      },
    });
    return {
      trustedToken: stored.leetogit_credentials_v1?.accessToken,
      isolatedWorld: probe.result,
    };
  });

  expect(result.trustedToken).toBe('mock-test-token');
  expect(result.isolatedWorld).toEqual({ readable: false });
});

test('manual push uploads latest submission while automatic sync is paused', async ({
  submissionApp: app,
}) => {
  const capturedIds = [];

  app.page.on('request', request => {
    if (request.url() !== 'https://leetcode.com/graphql/' || request.method() !== 'POST') return;

    const body = request.postDataJSON();

    if (body?.operationName === 'submissionDetails') {
      capturedIds.push(String(body.variables.submissionId));
    }
  });

  await app.submit();

  await expect(app.notice).toContainText('Solution synchronized', { timeout: 15000 });

  await app.dismiss();

  const initialWrites = app.writes.length;

  await app.worker.evaluate(() =>
    chrome.storage.local.set({
      leetogit_sync_enabled: false,
    }),
  );

  const updatedCode = 'function twoSum(nums, target) { return [1, 0]; }';

  app.configure({
    id: 100002,
    code: updatedCode,
  });

  await app.submit();

  await app.page.waitForTimeout(1500);

  expect(app.writes.length).toBe(initialWrites);
  expect(capturedIds).toEqual(['100001']);

  await app.page.locator('#manualGitSubmit').click();

  await expect(app.notice).toContainText('Solution updated', { timeout: 15000 });

  expect(capturedIds).toEqual(['100001', '100002']);

  const saved = app.files.get(solutionPath);

  expect(Buffer.from(saved.content, 'base64').toString('utf8')).toBe(updatedCode);

  const settings = await app.worker.evaluate(() =>
    chrome.storage.local.get('leetogit_sync_enabled'),
  );

  expect(settings.leetogit_sync_enabled).toBe(false);
});

test('expired credentials prevent automatic uploads', async ({ submissionApp: app }) => {
  await app.worker.evaluate(async () => {
    const { leetogit_credentials_v1: credentials } =
      await chrome.storage.local.get('leetogit_credentials_v1');
    await chrome.storage.local.set({
      leetogit_credentials_v1: {
        ...credentials,
        accessTokenExpiresAt: Date.now() - 1000,
        refreshTokenExpiresAt: Date.now() - 1000,
      },
    });
  });

  await app.submit();

  await expect(app.notice).toContainText('Reconnect GitHub', { timeout: 15000 });

  expect(app.writes).toHaveLength(0);
  expect(app.files.size).toBe(0);

  const state = await app.worker.evaluate(() =>
    chrome.storage.local.get(['leetogit_credentials_v1', 'leethub_token', 'leethub_hook', 'stats']),
  );

  expect(state.leetogit_credentials_v1.accessToken).toBe('mock-test-token');
  expect(state.leethub_token).toBeUndefined();

  expect(state.leethub_hook).toBe('mock-owner/LeetoGit-Test');

  expect(state.stats.solved).toBe(0);
});

test('manual push cannot bypass expired authorization', async ({ submissionApp: app }) => {
  await app.worker.evaluate(async () => {
    const { leetogit_credentials_v1: credentials } =
      await chrome.storage.local.get('leetogit_credentials_v1');
    await chrome.storage.local.set({
      leetogit_sync_enabled: false,
      leetogit_credentials_v1: {
        ...credentials,
        accessTokenExpiresAt: Date.now() - 1000,
        refreshTokenExpiresAt: Date.now() - 1000,
      },
    });
  });

  await app.submit();

  await app.page.waitForTimeout(1500);

  expect(app.writes).toHaveLength(0);

  await app.page.locator('#manualGitSubmit').click();

  await expect(app.notice).toContainText('Reconnect GitHub', { timeout: 15000 });

  expect(app.writes).toHaveLength(0);
  expect(app.files.size).toBe(0);
});

for (const scenario of [
  {
    status: 401,
    message: 'Reconnect GitHub',
  },
  {
    status: 403,
    message: 'GitHub denied access',
  },
  {
    status: 429,
    message: 'GitHub API rate limit reached',
  },
]) {
  test(`GitHub HTTP ${scenario.status} produces actionable notification`, async ({
    submissionApp: app,
  }) => {
    app.configure({ githubStatus: scenario.status });

    await app.submit();

    await expect(app.notice).toContainText(scenario.message, { timeout: 15000 });

    expect(app.writes).toHaveLength(0);

    const data = await app.worker.evaluate(() =>
      chrome.storage.local.get(['leetogit_credentials_v1', 'leethub_token', 'leethub_hook']),
    );

    expect(data.leetogit_credentials_v1.accessToken).toBe('mock-test-token');
    expect(data.leethub_token).toBeUndefined();

    expect(data.leethub_hook).toBe('mock-owner/LeetoGit-Test');
  });
}
