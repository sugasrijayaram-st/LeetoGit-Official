import { test, expect, solutionPath, problemReadme } from './fixtures/submission.js';

test('XMLHttpRequest submission synchronizes successfully', async ({ submissionApp: app }) => {
  const result = await app.page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();

        xhr.open('POST', '/problems/two-sum/submit/');
        xhr.setRequestHeader('Content-Type', 'application/json');

        xhr.onload = () => {
          if (xhr.status !== 200) {
            reject(new Error(`HTTP ${xhr.status}`));
            return;
          }

          resolve(JSON.parse(xhr.responseText));
        };

        xhr.onerror = () => reject(new Error('XHR submission failed'));

        xhr.send(
          JSON.stringify({
            lang: 'javascript',
          }),
        );
      }),
  );

  expect(result.submission_id).toBe(100001);

  await expect(app.notice).toContainText('Solution synchronized', { timeout: 15000 });

  expect(app.writes.map(write => write.path)).toEqual([problemReadme, solutionPath, 'README.md']);
});

test('accepted submission without result DOM is verified by server', async ({
  submissionApp: app,
}) => {
  await app.page
    .locator('[data-e2e-locator="submission-result"]')
    .evaluate(element => element.remove());

  await app.submit();

  await expect(app.notice).toContainText('Solution synchronized', { timeout: 20000 });

  expect(app.files.has(solutionPath)).toBe(true);

  expect(app.queries).toEqual(['submissionDetails', 'questionDetail']);

  expect(app.writes).toHaveLength(3);
});

test('rejected submission without result DOM never uploads', async ({ submissionApp: app }) => {
  await app.page
    .locator('[data-e2e-locator="submission-result"]')
    .evaluate(element => element.remove());

  app.configure({ status: 11 });

  await app.submit();

  await expect(app.notice).toContainText('Submission not accepted', { timeout: 20000 });

  expect(app.queries).toEqual(['submissionDetails']);
  expect(app.writes).toHaveLength(0);
  expect(app.files.size).toBe(0);
});

test('root README failure reports incomplete synchronization and permits retry', async ({
  submissionApp: app,
}) => {
  app.configure({ failFile: 'README.md' });

  await app.submit();

  await expect(app.notice).toContainText('Synchronization incomplete', { timeout: 15000 });

  expect(app.files.has(problemReadme)).toBe(true);
  expect(app.files.has(solutionPath)).toBe(true);
  expect(app.files.has('README.md')).toBe(false);

  const previousWrites = app.writes.length;
  const originalSha = app.files.get(solutionPath).sha;

  await app.dismiss();

  app.configure({ failFile: null });

  await app.submit();

  await expect(app.notice).toContainText('Repository files updated', { timeout: 15000 });

  expect(app.files.has('README.md')).toBe(true);

  expect(app.files.get(solutionPath).sha).toBe(originalSha);

  expect(app.writes.slice(previousWrites).map(write => write.path)).toEqual(['README.md']);
});

test('missing problem README is restored without rewriting solution', async ({
  submissionApp: app,
}) => {
  await app.submit();

  await expect(app.notice).toContainText('Solution synchronized', { timeout: 15000 });

  const originalSha = app.files.get(solutionPath).sha;
  const previousWrites = app.writes.length;

  await app.dismiss();

  app.files.delete(problemReadme);

  app.configure({ id: 100002 });

  await app.submit();

  await expect(app.notice).toContainText('Synchronization repaired', { timeout: 15000 });

  expect(app.files.has(problemReadme)).toBe(true);

  expect(app.files.get(solutionPath).sha).toBe(originalSha);

  expect(app.writes.slice(previousWrites).map(write => write.path)).toEqual([problemReadme]);
});

test('success notification automatically disappears', async ({ submissionApp: app }) => {
  await app.submit();

  await expect(app.notice).toContainText('Solution synchronized', { timeout: 15000 });

  await expect(app.notice).toHaveCount(0, { timeout: 10000 });

  expect(app.files.has(solutionPath)).toBe(true);
});

test('concurrent duplicate submissions are processed once', async ({ submissionApp: app }) => {
  await Promise.all([app.submit(), app.submit(), app.submit()]);

  await expect(app.notice).toContainText('Solution synchronized', { timeout: 15000 });

  expect(app.queries).toEqual(['submissionDetails', 'questionDetail']);

  expect(app.writes.map(write => write.path)).toEqual([problemReadme, solutionPath, 'README.md']);
});

test('pending submission is verified before GitHub upload', async ({ submissionApp: app }) => {
  let verificationRequests = 0;

  await app.page.route('https://leetcode.com/graphql/', async route => {
    const body = route.request().postDataJSON();

    if (body.operationName !== 'submissionDetails') {
      return route.fallback();
    }

    verificationRequests++;

    if (verificationRequests === 1) {
      expect(app.writes).toHaveLength(0);

      return route.fulfill({
        status: 200,
        json: {
          data: {
            submissionDetails: {
              statusCode: 0,
            },
          },
        },
      });
    }

    expect(app.writes).toHaveLength(0);

    return route.fallback();
  });

  await app.submit();

  await expect(app.notice).toContainText('Solution synchronized', { timeout: 15000 });

  expect(verificationRequests).toBe(2);
  expect(app.writes).toHaveLength(3);
  expect(app.files.has(solutionPath)).toBe(true);
});
