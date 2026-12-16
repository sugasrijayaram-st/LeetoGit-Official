import { test, expect } from './fixtures/extension.js';

const problemUrl = 'https://leetcode.com/problems/two-sum/';

const legacyConnection = {
  leethub_token: 'obsolete-mock-token',
  leethub_username: 'obsolete-owner',
  leethub_hook: 'obsolete-owner/Old-Repository',
  mode_type: 'commit',
  pipe_leethub: true,
  custom_commit_message: 'Obsolete message',
  stats: {
    solved: 999,
    easy: 999,
    medium: 0,
    hard: 0,
    shas: {},
  },
};

async function openProblem(context) {
  const page = await context.newPage();

  await page.route(problemUrl, route =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><body>Test problem</body></html>',
    }),
  );

  const injected = [];

  page.on('console', message => {
    injected.push(message.text());
  });

  await page.goto(problemUrl);

  await page.waitForLoadState('load');

  // Allow document-idle initialization and storage callbacks.
  await page.waitForTimeout(1000);

  return { page, injected };
}

test('legacy synchronized credentials cannot restore a disconnected account', async ({
  context,
  extensionId,
}) => {
  const worker = context
    .serviceWorkers()
    .find(worker => new URL(worker.url()).hostname === extensionId);

  expect(worker).toBeDefined();

  await worker.evaluate(async legacy => {
    await chrome.storage.sync.set(legacy);

    await chrome.storage.local.set({
      isSync: false,
      leethub_token: null,
      leethub_username: null,
      leethub_hook: null,
      mode_type: null,
      pipe_leethub: false,
    });
  }, legacyConnection);

  const { page } = await openProblem(context);

  const saved = await worker.evaluate(() =>
    chrome.storage.local.get([
      'leethub_token',
      'leethub_username',
      'leethub_hook',
      'mode_type',
      'pipe_leethub',
    ]),
  );

  expect(saved).toEqual({
    leethub_token: null,
    leethub_username: null,
    leethub_hook: null,
    mode_type: null,
    pipe_leethub: false,
  });

  await page.close();
});

test('legacy synchronized values cannot overwrite current local settings', async ({
  context,
  extensionId,
}) => {
  const worker = context
    .serviceWorkers()
    .find(worker => new URL(worker.url()).hostname === extensionId);

  expect(worker).toBeDefined();

  const generation = 'current-local-generation';
  const current = {
    isSync: false,
    leetogit_credentials_v1: {
      schemaVersion: 1,
      accountLogin: 'current-owner',
      accountId: 456,
      connectionGeneration: generation,
      accountGeneration: generation,
      credentialRevision: 'current-local-revision',
      accessToken: 'current-mock-token',
      accessTokenExpiresAt: Date.now() + 3600000,
      refreshToken: 'current-refresh-token',
      refreshTokenExpiresAt: Date.now() + 86400000,
      tokenType: 'bearer',
      renewalState: 'ready',
      updatedAt: Date.now(),
    },
    leethub_username: 'current-owner',
    leethub_hook: 'current-owner/Current-Repository',
    leethub_user_id: 456,
    leetogit_auth_attempt: generation,
    mode_type: 'commit',
    pipe_leethub: false,
    custom_commit_message: 'Current message',
    stats: {
      solved: 5,
      easy: 3,
      medium: 2,
      hard: 0,
      shas: {},
    },
  };

  await worker.evaluate(
    async ({ legacy, current }) => {
      await chrome.storage.sync.set(legacy);
      await chrome.storage.local.set(current);
    },
    { legacy: legacyConnection, current },
  );

  const { page } = await openProblem(context);

  const saved = await worker.evaluate(keys => chrome.storage.local.get(keys), Object.keys(current));

  expect(saved).toEqual(current);

  await page.close();
});

test('legacy cleanup removes only obsolete connection data', async ({ context, extensionId }) => {
  const worker = context
    .serviceWorkers()
    .find(worker => new URL(worker.url()).hostname === extensionId);

  expect(worker).toBeDefined();

  const result = await worker.evaluate(async () => {
    const legacy = {
      leethub_token: 'obsolete-mock-token',
      leethub_username: 'obsolete-owner',
      leethub_hook: 'obsolete-owner/Old-Repository',
      pipe_leethub: true,
      mode_type: 'commit',
    };

    const preferences = {
      custom_commit_message: 'Preserve this message',
      useDifficultyFolder: true,
    };

    const current = {
      leetogit_credentials_v1: {
        schemaVersion: 1,
        accountLogin: 'current-owner',
        accountId: 456,
        connectionGeneration: 'current-generation',
        accountGeneration: 'current-generation',
        credentialRevision: 'current-revision',
        accessToken: 'current-mock-token',
        accessTokenExpiresAt: Date.now() + 3600000,
        refreshToken: 'current-refresh-token',
        refreshTokenExpiresAt: Date.now() + 86400000,
        tokenType: 'bearer',
        renewalState: 'ready',
        updatedAt: Date.now(),
      },
      leethub_username: 'current-owner',
      leethub_hook: 'current-owner/Current-Repository',
      leethub_user_id: 456,
      leetogit_auth_attempt: 'current-generation',
      mode_type: 'commit',
    };

    await chrome.storage.sync.set({
      ...legacy,
      ...preferences,
    });

    await chrome.storage.local.set(current);

    const success = await globalThis.purgeLegacySyncedCredentials();

    const remaining = await chrome.storage.sync.get(null);

    const local = await chrome.storage.local.get(Object.keys(current));

    return {
      success,
      remaining,
      local,
      current,
    };
  });

  expect(result.success).toBe(true);

  expect(result.remaining).toEqual({
    custom_commit_message: 'Preserve this message',
    useDifficultyFolder: true,
  });

  expect(result.local).toEqual(result.current);
});

test('legacy credential cleanup is safe to repeat', async ({ context, extensionId }) => {
  const worker = context
    .serviceWorkers()
    .find(worker => new URL(worker.url()).hostname === extensionId);

  expect(worker).toBeDefined();

  const result = await worker.evaluate(async () => {
    await chrome.storage.sync.set({
      leethub_token: 'obsolete-mock-token',
      custom_commit_message: 'Keep this preference',
    });

    const first = await globalThis.purgeLegacySyncedCredentials();

    const second = await globalThis.purgeLegacySyncedCredentials();

    const remaining = await chrome.storage.sync.get(null);

    return {
      first,
      second,
      remaining,
    };
  });

  expect(result.first).toBe(true);
  expect(result.second).toBe(true);

  expect(result.remaining).toEqual({
    custom_commit_message: 'Keep this preference',
  });
});
