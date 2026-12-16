import { test, expect } from './fixtures/extension.js';

test('extension service worker starts correctly', async ({ context, extensionId }) => {
  const worker = context
    .serviceWorkers()
    .find(worker => new URL(worker.url()).hostname === extensionId);

  expect(worker).toBeDefined();

  const manifest = await worker.evaluate(() => chrome.runtime.getManifest());

  expect(manifest.name).toBe('LeetoGit');
  expect(manifest.manifest_version).toBe(3);
  expect(manifest.background.service_worker).toBe('src/js/background.js');
});

test('popup renders LeetoGit branding', async ({ popup }) => {
  await expect(popup).toHaveTitle('LeetoGit');

  await expect(
    popup.getByRole('heading', {
      name: 'LeetoGit',
      exact: true,
    }),
  ).toBeVisible();

  await expect(
    popup.getByText('Solve. Sync. Grow.', {
      exact: true,
    }),
  ).toBeVisible();
});

test('fresh installation requires authentication', async ({ popup }) => {
  await expect(popup.locator('#auth_mode')).toBeVisible();

  await expect(
    popup.getByRole('button', {
      name: 'Connect GitHub',
      exact: true,
    }),
  ).toBeVisible();

  await expect(popup.locator('#hook_mode')).toBeHidden();
  await expect(popup.locator('#commit_mode')).toBeHidden();
});

test('popup has no uncaught JavaScript errors', async ({ popup }) => {
  const errors = [];

  popup.on('pageerror', error => {
    errors.push(error.message);
  });

  await popup.reload();

  await expect(popup.locator('#auth_mode')).toBeVisible();

  expect(errors).toEqual([]);
});
