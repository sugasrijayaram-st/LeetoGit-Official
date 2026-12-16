import { test, expect } from './fixtures/connected.js';

async function prepare(worker, mode = 'normal') {
  await worker.evaluate(mode => {
    globalThis.__connectionMode = mode;
    globalThis.__connectionChecks = 0;
  }, mode);
}

async function openWorkspace(context, extensionId) {
  const page = await context.newPage();

  await page.goto(`chrome-extension://${extensionId}/src/html/dashboard.html#repos`);

  await expect(page.locator('#refresh-connection')).toBeEnabled();

  return page;
}

async function connectionState(page) {
  return page.evaluate(() =>
    chrome.storage.local.get([
      'leetogit_credentials_v1',
      'leethub_hook',
      'leethub_username',
      'stats',
      'leetogit_sync_enabled',
    ]),
  );
}

test('refresh verifies connection without modifying saved data', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  await prepare(connectedPopup.worker);

  const page = await openWorkspace(context, extensionId);
  const before = await connectionState(page);

  await page.locator('#refresh-connection').click();

  await expect(page.locator('#connection-verification-status')).toContainText(
    'Verified as mock-owner. Repository is writable.',
  );

  expect(await connectionState(page)).toEqual(before);
});

test('expired token requires reconnect without API request', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  const { worker } = connectedPopup;

  await prepare(worker);

  await worker.evaluate(async () => {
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

  const page = await openWorkspace(context, extensionId);
  const before = await connectionState(page);

  await page.locator('#refresh-connection').click();

  await expect(page.locator('#connection-verification-status')).toContainText(
    'GitHub authorization must be renewed',
  );

  expect(await worker.evaluate(() => globalThis.__connectionChecks)).toBe(0);

  expect(await connectionState(page)).toEqual(before);
});

for (const scenario of [
  {
    mode: 'revoked',
    name: 'revoked token requests reconnection',
    message: 'GitHub authorization is invalid or revoked',
  },
  {
    mode: 'removed',
    name: 'removed installation access is detected',
    message: 'Repository access has been removed',
  },
  {
    mode: 'readonly',
    name: 'read-only repository is detected',
    message: 'Repository is no longer writable',
  },
  {
    mode: 'rate-limit',
    name: 'rate limit does not disconnect existing account',
    message: 'HTTP 429',
  },
]) {
  test(scenario.name, async ({ connectedPopup, context, extensionId }) => {
    await prepare(connectedPopup.worker, scenario.mode);

    const page = await openWorkspace(context, extensionId);

    const before = await connectionState(page);

    await page.locator('#refresh-connection').click();

    await expect(page.locator('#connection-verification-status')).toContainText(scenario.message);

    await expect(page.locator('#refresh-connection')).toBeEnabled();

    expect(await connectionState(page)).toEqual(before);
  });
}

test('temporary API failure permits successful retry', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  const { worker } = connectedPopup;

  await prepare(worker, 'failure');

  const page = await openWorkspace(context, extensionId);
  const before = await connectionState(page);

  await page.locator('#refresh-connection').click();

  await expect(page.locator('#connection-verification-status')).toContainText('HTTP 503');
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.getByRole('button', { name: 'Got it' }).click();

  await expect(page.locator('#refresh-connection')).toBeEnabled();

  expect(await connectionState(page)).toEqual(before);

  await worker.evaluate(() => {
    globalThis.__connectionMode = 'normal';
  });

  await page.locator('#refresh-connection').click();

  await expect(page.locator('#connection-verification-status')).toContainText(
    'Verified as mock-owner',
  );

  expect(await connectionState(page)).toEqual(before);
});

test('credential metadata changes do not trigger repository re-verification', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  await prepare(connectedPopup.worker);

  const page = await openWorkspace(context, extensionId);

  await page.locator('#refresh-connection').click();

  await expect(page.locator('#connection-verification-status')).toContainText(
    'Verified as mock-owner',
  );

  const beforeChecks = await connectedPopup.worker.evaluate(() => globalThis.__connectionChecks);
  await page.evaluate(async () => {
    const { leetogit_credentials_v1: credentials } =
      await chrome.storage.local.get('leetogit_credentials_v1');
    await chrome.storage.local.set({
      leetogit_credentials_v1: {
        ...credentials,
        credentialRevision: 'connection-refresh-revision',
        accessTokenExpiresAt: Date.now() + 3600000,
        updatedAt: Date.now(),
      },
    });
  });

  await expect
    .poll(() => connectedPopup.worker.evaluate(() => globalThis.__connectionChecks))
    .toBe(beforeChecks);
  await expect(page.locator('#connection-verification-status')).toContainText(
    'Verified as mock-owner',
  );
});

test('connection refresh displays repository visibility and branch', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  await prepare(connectedPopup.worker);

  const page = await openWorkspace(context, extensionId);

  await expect(page.locator('#connection-repository-visibility')).toHaveText(
    'Repository visibility: Private',
  );

  await expect(page.locator('#connection-default-branch')).toHaveText('Default branch: main');

  const beforeChecks = await connectedPopup.worker.evaluate(() => globalThis.__connectionChecks);
  await page.evaluate(async () => {
    const { leetogit_credentials_v1: credentials } =
      await chrome.storage.local.get('leetogit_credentials_v1');
    await chrome.storage.local.set({
      leetogit_credentials_v1: {
        ...credentials,
        credentialRevision: 'connection-refresh-revision-2',
        accessTokenExpiresAt: Date.now() + 3600000,
        updatedAt: Date.now(),
      },
    });
  });

  await expect
    .poll(() => connectedPopup.worker.evaluate(() => globalThis.__connectionChecks))
    .toBe(beforeChecks);
  await expect(page.locator('#connection-repository-visibility')).toHaveText(
    'Repository visibility: Private',
  );
  await expect(page.locator('#connection-default-branch')).toHaveText('Default branch: main');
});
