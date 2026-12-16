import { test, expect } from './fixtures/extension.js';

async function seedCredentials(
  popup,
  { token = 'mock-test-token', repository, mode = 'hook', renewable = true } = {},
) {
  const generation = 'e2e-auth-generation';
  const credentials = {
    schemaVersion: 1,
    accountLogin: 'leetogit-test-user',
    accountId: 12345,
    connectionGeneration: generation,
    accountGeneration: generation,
    credentialRevision: 'e2e-auth-credential',
    accessToken: token,
    accessTokenExpiresAt: Date.now() + 3600000,
    refreshToken: 'mock-refresh-token',
    refreshTokenExpiresAt: renewable ? Date.now() + 86400000 : Date.now() - 1000,
    tokenType: 'bearer',
    renewalState: 'ready',
    updatedAt: Date.now(),
  };
  await popup.evaluate(
    ({ credentials, generation, repository, mode }) =>
      chrome.storage.local.set({
        leetogit_credentials_v1: credentials,
        leetogit_auth_attempt: generation,
        leethub_hook: repository ?? null,
        mode_type: mode,
      }),
    { credentials, generation, repository, mode },
  );
}

test('authenticated user without repository sees setup screen', async ({ popup, context }) => {
  let requests = 0;

  await context.route('https://api.github.com/user', async route => {
    requests++;

    await route.fulfill({
      status: 200,
      json: {
        login: 'leetogit-test-user',
        id: 12345,
      },
    });
  });

  await seedCredentials(popup);

  await popup.reload();

  await expect(popup.locator('#hook_mode')).toBeVisible();
  await expect(popup.locator('#auth_mode')).toBeHidden();
  await expect(popup.locator('#commit_mode')).toBeHidden();

  await expect(popup.getByRole('link', { name: 'Set up repository' })).toBeVisible();

  expect(requests).toBe(0);
});

test('invalid GitHub token prompts authentication without bypassing the connection lock', async ({
  popup,
  context,
}) => {
  let requests = 0;

  await context.route('https://api.github.com/user', async route => {
    requests++;

    await route.fulfill({
      status: 401,
      json: {
        message: 'Bad credentials',
      },
    });
  });

  await seedCredentials(popup, {
    token: 'invalid-mock-token',
    repository: 'mock-owner/LeetoGit-Test',
    mode: 'commit',
    renewable: false,
  });

  await popup.reload();

  await expect(popup.locator('#commit_mode')).toBeVisible();
  await expect(popup.locator('#hook_mode')).toBeHidden();
  await expect(popup.locator('#auth_mode')).toBeHidden();
  await expect(popup.locator('#refresh-status')).toContainText(
    'GitHub authorization is invalid or revoked',
  );

  const stored = await popup.evaluate(async () => {
    return chrome.storage.local.get(['leetogit_credentials_v1', 'leethub_token']);
  });

  expect(stored.leetogit_credentials_v1.accessToken).toBe('invalid-mock-token');
  expect(stored.leethub_token).toBeUndefined();
  expect(requests).toBe(1);
});

test('popup operates without jQuery', async ({ popup }) => {
  await expect(popup.locator('#auth_mode')).toBeVisible();

  const libraries = await popup.evaluate(() => ({
    jquery: typeof window.jQuery,
    dollar: typeof window.$,
  }));

  expect(libraries.jquery).toBe('undefined');
  expect(libraries.dollar).toBe('undefined');

  await expect(popup.locator('script[src*="jquery"]')).toHaveCount(0);
});

for (const status of [403, 429, 503]) {
  test(`popup remains usable after GitHub HTTP ${status}`, async ({ popup, context }) => {
    await context.route('https://api.github.com/user', route =>
      route.fulfill({
        status,
        json: {
          message: 'Simulated API failure',
        },
      }),
    );

    await seedCredentials(popup, {
      repository: 'mock-owner/LeetoGit-Test',
      mode: 'commit',
    });

    await popup.reload();

    await expect(popup.locator('#commit_mode')).toBeVisible();

    await expect(popup.locator('#refresh-status')).toContainText(`HTTP ${status}`);

    await expect(popup.locator('#open-workspace')).toBeVisible();

    const saved = await popup.evaluate(() =>
      chrome.storage.local.get(['leetogit_credentials_v1', 'leethub_token', 'leethub_hook']),
    );

    expect(saved.leetogit_credentials_v1.accessToken).toBe('mock-test-token');
    expect(saved.leethub_token).toBeUndefined();

    expect(saved.leethub_hook).toBe('mock-owner/LeetoGit-Test');
  });
}

test('popup remains usable during GitHub network failure', async ({ popup, context }) => {
  await context.route('https://api.github.com/user', route => route.abort('failed'));

  await seedCredentials(popup, {
    repository: 'mock-owner/LeetoGit-Test',
    mode: 'commit',
  });

  await popup.reload();

  await expect(popup.locator('#commit_mode')).toBeVisible();

  await expect(popup.locator('#refresh-status')).toContainText('GitHub unavailable');

  await expect(popup.locator('#open-workspace')).toBeVisible();

  const saved = await popup.evaluate(() =>
    chrome.storage.local.get(['leetogit_credentials_v1', 'leethub_token']),
  );

  expect(saved.leetogit_credentials_v1.accessToken).toBe('mock-test-token');
  expect(saved.leethub_token).toBeUndefined();
});
