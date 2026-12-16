import { test, expect } from './fixtures/extension.js';

const repoName = 'mock-user/my-solutions';

async function openAuth(context, extensionId, options = {}) {
  const page = await context.newPage();
  const requests = [];

  await context.route('https://github.com/login/device/code', async route => {
    requests.push('device');

    await route.fulfill({
      status: options.deviceFailure ? 500 : 200,
      json: options.deviceFailure
        ? { error: 'server_error' }
        : {
            device_code: 'mock-device-code',
            user_code: requests.filter(r => r === 'device').length > 1 ? 'TEST-5678' : 'TEST-1234',
            expires_in: options.expiresIn ?? 900,
            interval: 5,
          },
    });
  });

  await context.route('https://github.com/login/oauth/access_token', async route => {
    requests.push('token');

    await route.fulfill({
      status: 200,
      json: options.denied
        ? { error: 'access_denied' }
        : {
            access_token: 'mock-access-token',
            token_type: 'bearer',
            expires_in: 28800,
            refresh_token: 'mock-refresh-token',
            refresh_token_expires_in: 86400,
          },
    });
  });

  await context.route('https://api.github.com/user', async route => {
    requests.push('user');

    await route.fulfill({
      status: 200,
      json: {
        login: 'mock-user',
        id: 12345,
      },
    });
  });

  await context.route(/^https:\/\/api\.github\.com\/user\/installations\?/, async route => {
    requests.push('installations');

    await route.fulfill({
      json: {
        installations: [
          {
            id: 1,
            suspended_at: null,
            permissions: { contents: 'write' },
          },
        ],
      },
    });
  });

  await context.route(
    /^https:\/\/api\.github\.com\/user\/installations\/1\/repositories\?/,
    async route => {
      requests.push('repositories');

      await route.fulfill({
        json: {
          repositories: options.empty
            ? []
            : [
                {
                  full_name: repoName,
                  private: true,
                  archived: false,
                  disabled: false,
                  permissions: { push: true },
                },
              ],
        },
      });
    },
  );

  await context.route(`https://api.github.com/repos/${repoName}`, async route => {
    requests.push('repo');

    await route.fulfill({
      status: options.repoFailure ? 403 : 200,
      json: options.repoFailure
        ? { message: 'Forbidden' }
        : {
            full_name: repoName,
            html_url: `https://github.com/${repoName}`,
            default_branch: 'main',
            private: true,
            archived: false,
            permissions: {
              push: !options.readOnly,
            },
          },
    });
  });

  await page.goto(`chrome-extension://${extensionId}/src/html/device-auth.html`);

  return { page, requests };
}

async function selectRepository(page) {
  const select = page.locator('#repository-name');

  await expect(select).toBeEnabled({ timeout: 15000 });

  await select.selectOption(repoName);

  await page.locator('#confirm-repository').click();
}

test('device authentication page renders', async ({ context, extensionId }) => {
  const { page } = await openAuth(context, extensionId);

  await expect(
    page.getByRole('heading', {
      name: 'Connect your GitHub account',
    }),
  ).toBeVisible();

  await expect(page.locator('#start-auth')).toBeEnabled();
  await expect(page.locator('#device-info')).toBeHidden();
});

test('successful device authorization connects repository', async ({ context, extensionId }) => {
  const { page, requests } = await openAuth(context, extensionId);

  await page.locator('#start-auth').click();

  await expect(page.locator('#user-code')).toHaveText('TEST-1234');

  await expect(page.locator('#device-info')).toBeVisible();

  await selectRepository(page);

  await expect(page.locator('#status')).toHaveText('Successfully connected as mock-user!', {
    timeout: 15000,
  });

  await expect(page.locator('#start-auth')).toHaveText('Connected');

  await expect(page.locator('#continue-workspace')).toBeVisible();

  await expect(page.locator('#continue-workspace')).toHaveAttribute('href', 'dashboard.html');

  await expect(page.locator('#device-info')).toBeHidden();

  const stored = await page.evaluate(async () =>
    chrome.storage.local.get([
      'leetogit_credentials_v1',
      'leethub_token',
      'leethub_username',
      'leethub_hook',
      'mode_type',
    ]),
  );

  expect(stored.leetogit_credentials_v1.accessToken).toBe('mock-access-token');
  expect(stored.leetogit_credentials_v1.refreshToken).toBe('mock-refresh-token');
  expect(stored.leethub_token).toBeUndefined();
  expect(stored.leethub_username).toBe('mock-user');
  expect(stored.leethub_hook).toBe(repoName);
  expect(stored.mode_type).toBe('commit');
  expect(stored.leetogit_credentials_v1.accessTokenExpiresAt).toBeGreaterThan(Date.now());

  expect(requests).toEqual([
    'device',
    'token',
    'user',
    'installations',
    'repositories',
    'installations',
    'repositories',
    'user',
    'repo',
    'installations',
    'repositories',
  ]);
});

test('denied authorization does not save token', async ({ context, extensionId }) => {
  const { page, requests } = await openAuth(context, extensionId, { denied: true });

  await page.locator('#start-auth').click();

  await expect(page.locator('#status')).toContainText('access_denied', { timeout: 15000 });

  await expect(page.locator('#start-auth')).toBeEnabled();
  await expect(page.locator('#device-info')).toBeHidden();

  const stored = await page.evaluate(async () => chrome.storage.local.get('leethub_token'));

  expect(stored.leethub_token).toBeUndefined();
  expect(requests).toEqual(['device', 'token']);
});

test('device code request failure permits retry', async ({ context, extensionId }) => {
  const { page, requests } = await openAuth(context, extensionId, { deviceFailure: true });

  await page.locator('#start-auth').click();

  await expect(page.locator('#status')).toContainText('Authentication failed');

  await expect(page.locator('#start-auth')).toBeEnabled();
  await expect(page.locator('#device-info')).toBeHidden();

  const stored = await page.evaluate(async () => chrome.storage.local.get('leethub_token'));

  expect(stored.leethub_token).toBeUndefined();
  expect(requests).toEqual(['device']);
});

test('repository access failure prevents connection', async ({ context, extensionId }) => {
  const { page, requests } = await openAuth(context, extensionId, { repoFailure: true });

  await page.locator('#start-auth').click();

  await selectRepository(page);

  await expect(page.locator('#status')).toContainText('GitHub returned HTTP 403', {
    timeout: 15000,
  });

  await expect(page.locator('#start-auth')).toBeEnabled();

  const stored = await page.evaluate(async () =>
    chrome.storage.local.get(['leethub_token', 'leethub_hook', 'mode_type']),
  );

  expect(stored.leethub_token).toBeUndefined();
  expect(stored.leethub_hook).toBeUndefined();
  expect(stored.mode_type).toBeUndefined();

  expect(requests).toEqual([
    'device',
    'token',
    'user',
    'installations',
    'repositories',
    'installations',
    'repositories',
    'user',
    'repo',
  ]);
});

test('authentication starts without manual repository entry', async ({ context, extensionId }) => {
  const { page, requests } = await openAuth(context, extensionId);

  await expect(page.locator('#repository-selection')).toBeHidden();

  await page.locator('#start-auth').click();

  await expect(page.locator('#device-info')).toBeVisible();

  expect(requests).toEqual(['device']);

  await page.locator('#cancel-authorization').click();

  await expect(page.locator('#status')).toContainText('Authorization cancelled');
});

test('read-only repository cannot be connected', async ({ context, extensionId }) => {
  const { page } = await openAuth(context, extensionId, { readOnly: true });

  await page.locator('#start-auth').click();

  await selectRepository(page);

  await expect(page.locator('#status')).toContainText('writable, non-archived repository', {
    timeout: 15000,
  });

  const stored = await page.evaluate(async () =>
    chrome.storage.local.get(['leethub_token', 'leethub_hook']),
  );

  expect(stored.leethub_token).toBeUndefined();
  expect(stored.leethub_hook).toBeUndefined();

  await expect(page.locator('#repository-selection')).toBeHidden();

  await expect(page.locator('#start-auth')).toBeEnabled();
});

test('cancelled authorization permits a fresh code', async ({ context, extensionId }) => {
  const { page, requests } = await openAuth(context, extensionId);

  await page.locator('#start-auth').click();

  await expect(page.locator('#device-info')).toBeVisible();

  await page.locator('#cancel-authorization').click();

  await expect(page.locator('#status')).toContainText('Authorization cancelled');

  await expect(page.locator('#device-info')).toBeHidden();
  await expect(page.locator('#start-auth')).toBeEnabled();

  const stored = await page.evaluate(() => chrome.storage.local.get('leethub_token'));

  expect(stored.leethub_token).toBeUndefined();
  expect(requests).toEqual(['device']);

  await page.locator('#start-auth').click();

  await expect(page.locator('#user-code')).toHaveText('TEST-5678');

  await selectRepository(page);

  await expect(page.locator('#status')).toHaveText('Successfully connected as mock-user!', {
    timeout: 15000,
  });
});

test('shorter GitHub expiry prevents token polling', async ({ context, extensionId }) => {
  const { page, requests } = await openAuth(context, extensionId, { expiresIn: 2 });

  await page.locator('#start-auth').click();

  await expect(page.locator('#status')).toContainText('Authorization window expired', {
    timeout: 10000,
  });

  await expect(page.locator('#start-auth')).toHaveText('Generate new code');

  await expect(page.locator('#start-auth')).toBeEnabled();

  expect(requests).toEqual(['device']);

  const stored = await page.evaluate(() => chrome.storage.local.get('leethub_token'));

  expect(stored.leethub_token).toBeUndefined();
});

test('local authorization expires after three minutes', async ({ context, extensionId }) => {
  const { page, requests } = await openAuth(context, extensionId);

  await page.clock.install();

  await page.locator('#start-auth').click();

  await expect(page.locator('#device-info')).toBeVisible();

  await page.clock.fastForward(181000);

  await expect(page.locator('#status')).toContainText('Authorization window expired');

  await expect(page.locator('#device-info')).toBeHidden();
  await expect(page.locator('#start-auth')).toBeEnabled();

  expect(requests).toEqual(['device']);

  const stored = await page.evaluate(() => chrome.storage.local.get('leethub_token'));

  expect(stored.leethub_token).toBeUndefined();
});

test('temporary token is not persisted before confirmation', async ({ context, extensionId }) => {
  const { page } = await openAuth(context, extensionId);

  await page.locator('#start-auth').click();

  await expect(page.locator('#repository-name')).toBeEnabled({ timeout: 15000 });

  const data = await page.evaluate(() =>
    chrome.storage.local.get(['leethub_token', 'leethub_hook', 'leethub_username', 'mode_type']),
  );

  expect(data.leethub_token).toBeUndefined();
  expect(data.leethub_hook).toBeUndefined();
  expect(data.leethub_username).toBeUndefined();
  expect(data.mode_type).toBeUndefined();

  await selectRepository(page);

  await expect(page.locator('#status')).toHaveText('Successfully connected as mock-user!');
});

test('cancelling repository selection does not save credentials', async ({
  context,
  extensionId,
}) => {
  const { page } = await openAuth(context, extensionId);

  await page.locator('#start-auth').click();

  await expect(page.locator('#repository-name')).toBeEnabled({ timeout: 15000 });

  await page.locator('#cancel-repository-selection').click();

  await expect(page.locator('#status')).toContainText('Authorization cancelled');

  await expect(page.locator('#repository-selection')).toBeHidden();

  await expect(page.locator('#start-auth')).toBeEnabled();

  const data = await page.evaluate(() => chrome.storage.local.get('leethub_token'));

  expect(data.leethub_token).toBeUndefined();
});

test('empty repository list can be refreshed after granting access', async ({
  context,
  extensionId,
}) => {
  const options = { empty: true };

  const { page } = await openAuth(context, extensionId, options);

  await page.locator('#start-auth').click();

  await expect(page.locator('#auth-repository-status')).toContainText(
    'No writable repositories found',
    {
      timeout: 15000,
    },
  );

  await expect(page.locator('#repository-name')).toBeDisabled();

  await expect(page.locator('#confirm-repository')).toBeDisabled();

  options.empty = false;

  await page.locator('#refresh-auth-repositories').click();

  await expect(page.locator('#repository-name')).toBeEnabled();

  await selectRepository(page);

  await expect(page.locator('#status')).toHaveText('Successfully connected as mock-user!');
});

test('new authentication attempt invalidates older attempt', async ({ context, extensionId }) => {
  const first = await openAuth(context, extensionId);

  await first.page.locator('#start-auth').click();

  await expect(first.page.locator('#repository-name')).toBeEnabled({ timeout: 15000 });

  const second = await openAuth(context, extensionId);

  await second.page.locator('#start-auth').click();

  await expect(second.page.locator('#device-info')).toBeVisible();

  await selectRepository(first.page);

  await expect(first.page.locator('#status')).toContainText('Authentication attempt replaced');

  const data = await first.page.evaluate(() => chrome.storage.local.get('leethub_token'));

  expect(data.leethub_token).toBeUndefined();
});

test('repository access removed before confirmation prevents connection', async ({
  context,
  extensionId,
}) => {
  const options = { empty: false };

  const { page } = await openAuth(context, extensionId, options);

  await page.locator('#start-auth').click();

  await expect(page.locator('#repository-name')).toBeEnabled({ timeout: 15000 });

  options.empty = true;

  await selectRepository(page);

  await expect(page.locator('#status')).toContainText('Repository access changed');

  const data = await page.evaluate(() =>
    chrome.storage.local.get(['leethub_token', 'leethub_hook']),
  );

  expect(data.leethub_token).toBeUndefined();
  expect(data.leethub_hook).toBeUndefined();
});

test('disconnect invalidates pending authentication', async ({ context, extensionId }) => {
  const { page } = await openAuth(context, extensionId);

  await page.evaluate(async () => {
    const generation = 'existing-connection-generation';
    await chrome.storage.local.set({
      leetogit_credentials_v1: {
        schemaVersion: 1,
        accountLogin: 'mock-user',
        accountId: 12345,
        connectionGeneration: generation,
        accountGeneration: generation,
        credentialRevision: 'existing-connection-revision',
        accessToken: 'mock-existing-token',
        accessTokenExpiresAt: Date.now() + 3600000,
        refreshToken: 'mock-existing-refresh-token',
        refreshTokenExpiresAt: Date.now() + 86400000,
        tokenType: 'bearer',
        renewalState: 'ready',
        updatedAt: Date.now(),
      },
      leetogit_auth_attempt: generation,
      leethub_username: 'mock-user',
      leethub_user_id: 12345,
      leethub_hook: 'mock-user/old-repository',
      mode_type: 'commit',
      isSync: true,
    });
  });

  await page.locator('#start-auth').click();

  await expect(page.locator('#repository-name')).toBeEnabled({ timeout: 15000 });

  const dashboard = await context.newPage();

  await dashboard.goto(`chrome-extension://${extensionId}/src/html/dashboard.html#repos`);

  dashboard.once('dialog', dialog => dialog.accept());

  await dashboard.locator('#disconnect-github').click();

  await expect(dashboard.locator('#connection-action-status')).toContainText(
    'Disconnected locally',
  );

  await selectRepository(page);

  await expect(page.locator('#status')).toContainText('Authentication attempt replaced');

  const data = await page.evaluate(() =>
    chrome.storage.local.get(['leetogit_credentials_v1', 'leethub_token', 'leethub_hook']),
  );

  expect(data.leetogit_credentials_v1).toBeUndefined();
  expect(data.leethub_token).toBeUndefined();
  expect(data.leethub_hook).toBeNull();
});
