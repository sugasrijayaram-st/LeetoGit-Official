import { test, expect, solutionPath, problemReadme } from './fixtures/submission.js';

test('paused synchronization prevents GitHub writes and resume restores uploads', async ({
  submissionApp: app,
}) => {
  await app.worker.evaluate(() =>
    chrome.storage.local.set({
      leetogit_sync_enabled: false,
    }),
  );

  await app.submit();

  await app.page.waitForTimeout(3000);

  expect(app.writes).toHaveLength(0);
  expect(app.queries).toHaveLength(0);
  expect(app.files.size).toBe(0);

  await expect(app.notice).toHaveCount(0);

  await app.worker.evaluate(() =>
    chrome.storage.local.set({
      leetogit_sync_enabled: true,
    }),
  );

  app.configure({ id: 100002 });

  await app.submit();

  await expect(app.notice).toContainText('Solution synchronized', { timeout: 15000 });

  expect(app.writes.map(write => write.path)).toEqual([problemReadme, solutionPath, 'README.md']);
});

test('synchronization preference persists across extension pages', async ({
  submissionApp: app,
  context,
  extensionId,
}) => {
  const page = await context.newPage();

  await page.goto(`chrome-extension://${extensionId}/src/html/dashboard.html#settings`);

  const toggle = page.getByRole('checkbox', {
    name: 'Automatic synchronization',
    exact: true,
  });

  await expect(toggle).toBeChecked();

  await toggle.uncheck();

  await expect
    .poll(() =>
      app.worker.evaluate(async () => {
        const data = await chrome.storage.local.get('leetogit_sync_enabled');

        return data.leetogit_sync_enabled;
      }),
    )
    .toBe(false);

  await page.reload();

  await expect(toggle).not.toBeChecked();

  await app.submit();

  await app.page.waitForTimeout(3000);

  expect(app.writes).toHaveLength(0);

  await toggle.check();

  await expect
    .poll(() =>
      app.worker.evaluate(async () => {
        const data = await chrome.storage.local.get('leetogit_sync_enabled');

        return data.leetogit_sync_enabled;
      }),
    )
    .toBe(true);

  app.configure({ id: 100002 });

  await app.submit();

  await expect(app.notice).toContainText('Solution synchronized', { timeout: 15000 });

  expect(app.files.has(solutionPath)).toBe(true);
});
