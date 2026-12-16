import { test, expect } from './fixtures/submission.js';

test('submit click shows progress before a submission ID and reuses the notice', async ({
  submissionApp: app,
}) => {
  app.configure({ status: 11 });
  await app.page.locator('[data-e2e-locator="console-submit-button"]').click();
  await expect(app.notice).toContainText('Waiting for LeetCode results');
  await expect(app.notice.locator('[data-leetogit-loading="circle"]')).toHaveCount(1);
  await expect(app.notice.locator('progress')).toHaveCount(0);
  await expect
    .poll(() =>
      app.notice
        .locator('[data-leetogit-loading="circle"]')
        .evaluate(node =>
          node.getAnimations().some(animation => animation.playState === 'running'),
        ),
    )
    .toBe(true);
  expect(app.queries).toHaveLength(0);
  expect(app.writes).toHaveLength(0);
  await app.notice.evaluate(node => {
    node.dataset.testIdentity = 'original';
  });
  await app.submit();
  await expect(app.notice).toContainText('Submission not accepted', { timeout: 15000 });
  await expect(app.notice).toHaveAttribute('data-test-identity', 'original');
  await expect(app.notice.locator('[data-leetogit-loading="circle"]')).toHaveCount(0);
  expect(app.writes).toHaveLength(0);
});
