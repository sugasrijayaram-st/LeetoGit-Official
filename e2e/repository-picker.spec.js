import { test, expect } from './fixtures/connected.js';

async function prepare(worker, mode = 'normal') {
  await worker.evaluate(mode => {
    const original = globalThis.fetch;

    globalThis.__pickerRequests = [];
    globalThis.__pickerMode = mode;

    globalThis.fetch = async (input, options) => {
      const url = new URL(typeof input === 'string' ? input : input.url);

      const json = (body, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });

      const path = url.pathname;

      if (path.startsWith('/user/installations')) {
        globalThis.__pickerRequests.push(path + url.search);
      }

      if (path === '/user/installations') {
        if (globalThis.__pickerMode === 'failure') {
          return json({ message: 'Unavailable' }, 503);
        }

        if (globalThis.__pickerMode === 'empty') {
          return json({ installations: [] });
        }

        return json({
          installations: [
            {
              id: 1,
              suspended_at: null,
              permissions: { contents: 'write' },
            },
            {
              id: 2,
              suspended_at: null,
              permissions: { contents: 'read' },
            },
            {
              id: 3,
              suspended_at: new Date().toISOString(),
              permissions: { contents: 'write' },
            },
          ],
        });
      }

      if (path === '/user/installations/1/repositories') {
        const page = url.searchParams.get('page');

        const repo = (name, extra = {}) => ({
          full_name: `mock-owner/${name}`,
          private: true,
          permissions: { push: true },
          archived: false,
          disabled: false,
          ...extra,
        });

        if (page === '1') {
          return json({
            repositories: [
              repo('LeetoGit-Test'),
              repo('archived', { archived: true }),
              repo('disabled', { disabled: true }),
              ...Array.from({ length: 97 }, (_, i) =>
                repo(`readonly-${i}`, {
                  permissions: { push: false },
                }),
              ),
            ],
          });
        }

        return json({
          repositories: [repo('next', { private: false })],
        });
      }

      if (path === '/repos/mock-owner/unauthorized') {
        return json({
          id: 100001,
          full_name: 'mock-owner/unauthorized',
          default_branch: 'main',
          permissions: { push: true },
          archived: false,
          disabled: false,
        });
      }

      if (path === '/repos/mock-owner/next') {
        return json({
          id: 100002,
          full_name: 'mock-owner/next',
          default_branch: 'main',
          permissions: { push: true },
        });
      }

      if (path === '/repos/mock-owner/next/git/trees/main') {
        return json({
          sha: 'next-tree',
          truncated: false,
          tree: [],
        });
      }

      return original(input, options);
    };
  }, mode);
}

async function openRepositories(context, extensionId) {
  const page = await context.newPage();

  await page.goto(`chrome-extension://${extensionId}/src/html/dashboard.html#repos`);

  return page;
}

test('picker filters permissions, paginates and switches repository', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  const { worker } = connectedPopup;

  await prepare(worker);

  const page = await openRepositories(context, extensionId);

  await expect(page.locator('#repository-list-status')).toHaveText(
    '2 writable repositories found.',
  );

  const select = page.locator('#authorized-repositories');

  await expect(select.locator('option')).toHaveCount(3);

  expect(
    await select.locator('option').evaluateAll(options => options.map(option => option.value)),
  ).toEqual(['', 'mock-owner/LeetoGit-Test', 'mock-owner/next']);

  const requests = await worker.evaluate(() => globalThis.__pickerRequests);

  const paginationRequests = [
    '/user/installations?per_page=100&page=1',
    '/user/installations/1/repositories?per_page=100&page=1',
    '/user/installations/1/repositories?per_page=100&page=2',
  ];

  expect([...requests].sort()).toEqual([...paginationRequests, ...paginationRequests].sort());

  await select.selectOption('mock-owner/next');

  await expect(page.locator('#new-repository')).toHaveValue('mock-owner/next');

  await page.locator('#switch-repository').click();

  await expect(page.locator('#switch-status')).toContainText('Future uploads');

  await expect(page.locator('#repos [data-repo]')).toHaveText('mock-owner/next');

  await expect(page.locator('#p_solved')).toHaveText('0');
});

test('picker handles no authorized installations', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  await prepare(connectedPopup.worker, 'empty');

  const page = await openRepositories(context, extensionId);

  await page.locator('#refresh-repositories').click();

  await expect(page.locator('#repository-list-status')).toContainText(
    'No writable repositories found',
  );

  await expect(page.locator('#authorized-repositories')).toBeDisabled();

  await expect(page.locator('#repos [data-repo]')).toHaveText('mock-owner/LeetoGit-Test');
});

test('picker handles API failure and permits retry', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  const { worker } = connectedPopup;

  await prepare(worker, 'failure');

  const page = await openRepositories(context, extensionId);

  await page.locator('#refresh-repositories').click();

  await expect(page.locator('#repository-list-status')).toContainText('HTTP 503');
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.getByRole('button', { name: 'Got it' }).click();

  await expect(page.locator('#authorized-repositories')).toBeDisabled();

  await expect(page.locator('#refresh-repositories')).toBeEnabled();

  await worker.evaluate(() => {
    globalThis.__pickerMode = 'normal';
  });

  await page.locator('#refresh-repositories').click();

  await expect(page.locator('#repository-list-status')).toHaveText(
    '2 writable repositories found.',
  );
});

test('manual repository entry cannot bypass installation permissions', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  await prepare(connectedPopup.worker);

  const page = await openRepositories(context, extensionId);

  await page.locator('#new-repository').fill('mock-owner/unauthorized');

  await page.locator('#switch-repository').click();

  await expect(page.locator('#switch-status')).toContainText(
    'Repository is not authorized for LeetoGit',
  );

  const data = await page.evaluate(() =>
    chrome.storage.local.get(['leethub_hook', 'leetogit_credentials_v1', 'leethub_token']),
  );

  expect(data.leethub_hook).toBe('mock-owner/LeetoGit-Test');

  expect(data.leetogit_credentials_v1.accessToken).toBe('mock-test-token');
  expect(data.leethub_token).toBeUndefined();
});

test('repository access revoked after loading prevents switching', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  const { worker } = connectedPopup;

  await prepare(worker);

  const page = await openRepositories(context, extensionId);

  await page.locator('#refresh-repositories').click();

  await expect(page.locator('#repository-list-status')).toHaveText(
    '2 writable repositories found.',
  );

  await page.locator('#authorized-repositories').selectOption('mock-owner/next');

  await worker.evaluate(() => {
    globalThis.__pickerMode = 'empty';
  });

  await page.locator('#switch-repository').click();

  await expect(page.locator('#switch-status')).toContainText(
    'Repository is not authorized for LeetoGit',
  );

  const data = await page.evaluate(() => chrome.storage.local.get('leethub_hook'));

  expect(data.leethub_hook).toBe('mock-owner/LeetoGit-Test');
});

test('installation API failure prevents repository switching', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  await prepare(connectedPopup.worker, 'failure');

  const page = await openRepositories(context, extensionId);

  await page.locator('#new-repository').fill('mock-owner/next');

  await page.locator('#switch-repository').click();

  await expect(page.locator('#switch-status')).toContainText('HTTP 503');

  await expect(page.locator('#repos [data-repo]')).toHaveText('mock-owner/LeetoGit-Test');
});
