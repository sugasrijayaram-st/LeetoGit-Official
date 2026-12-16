import { test, expect, solutionPath, problemReadme, initialCode } from './fixtures/submission.js';

const githubBase = 'https://api.github.com/repos/mock-owner/LeetoGit-Test/contents';

test('LeetCode page scripts cannot access extension storage', async ({ submissionApp: app }) => {
  const canReadExtensionStorage = await app.page.evaluate(
    () => typeof globalThis.chrome?.storage?.local?.get === 'function',
  );

  expect(canReadExtensionStorage).toBe(false);
});

test('GitHub credentials are not sent to LeetCode', async ({ submissionApp: app }) => {
  const leetcodeRequests = [];
  const githubRequests = [];

  await app.page.route('https://leetcode.com/graphql/', async route => {
    const request = route.request();

    leetcodeRequests.push({
      headers: await request.allHeaders(),
      body: request.postData(),
    });

    return route.fallback();
  });

  await app.context.route(`${githubBase}/**`, async route => {
    githubRequests.push({
      headers: await route.request().allHeaders(),
      method: route.request().method(),
    });

    return route.fallback();
  });

  await app.submit();

  await expect(app.notice).toContainText('Solution synchronized', { timeout: 15000 });

  expect(leetcodeRequests).toHaveLength(2);
  expect(githubRequests.length).toBeGreaterThan(0);

  for (const request of leetcodeRequests) {
    expect(JSON.stringify(request)).not.toContain('mock-test-token');
  }

  for (const request of githubRequests) {
    expect(request.headers.authorization).toBe('Bearer mock-test-token');
  }

  expect(githubRequests.filter(request => request.method === 'PUT')).toHaveLength(3);
});

test('GitHub verification access failure prevents all writes', async ({ submissionApp: app }) => {
  let deniedRequests = 0;

  await app.context.route(`${githubBase}/${problemReadme}`, async route => {
    if (route.request().method() !== 'GET') {
      return route.fallback();
    }

    deniedRequests++;

    return route.fulfill({
      status: 403,
      json: { message: 'Forbidden' },
    });
  });

  await app.submit();

  await expect(app.notice).toContainText('Synchronization incomplete', { timeout: 15000 });

  expect(deniedRequests).toBe(1);
  expect(app.writes).toHaveLength(0);
  expect(app.files.size).toBe(0);

  await expect(app.notice).toHaveAttribute('role', 'alert');
});

test('invalid remote file metadata prevents repository writes', async ({ submissionApp: app }) => {
  let invalidResponses = 0;

  await app.context.route(`${githubBase}/${problemReadme}`, async route => {
    if (route.request().method() !== 'GET') {
      return route.fallback();
    }

    invalidResponses++;

    return route.fulfill({
      status: 200,
      json: {
        type: 'file',
        sha: 'mock-sha',
        encoding: 'unsupported',
        content: 'invalid-content',
      },
    });
  });

  await app.submit();

  await expect(app.notice).toContainText('Synchronization incomplete', { timeout: 15000 });

  expect(invalidResponses).toBe(1);
  expect(app.writes).toHaveLength(0);
  expect(app.files.size).toBe(0);
});

test('SHA conflict retries with latest remote file version', async ({ submissionApp: app }) => {
  await app.submit();

  await expect(app.notice).toContainText('Solution synchronized', { timeout: 15000 });

  const originalSha = app.files.get(solutionPath).sha;
  const previousWrites = app.writes.length;
  const latestSha = 'f'.repeat(40);

  const attemptedShas = [];

  await app.dismiss();

  await app.context.route(`${githubBase}/${solutionPath}`, async route => {
    if (route.request().method() !== 'PUT') {
      return route.fallback();
    }

    const payload = route.request().postDataJSON();

    attemptedShas.push(payload.sha);

    if (attemptedShas.length === 1) {
      app.files.set(solutionPath, {
        type: 'file',
        encoding: 'base64',
        content: Buffer.from('// concurrent remote edit').toString('base64'),
        sha: latestSha,
      });

      return route.fulfill({
        status: 409,
        json: { message: 'SHA conflict' },
      });
    }

    return route.fallback();
  });

  const modifiedCode = initialCode + '\n// updated after conflict';

  app.configure({
    id: 100002,
    code: modifiedCode,
  });

  await app.submit();

  await expect(app.notice).toContainText('Solution updated', { timeout: 15000 });

  expect(attemptedShas).toEqual([originalSha, latestSha]);

  expect(app.writes.slice(previousWrites)).toHaveLength(1);

  expect(Buffer.from(app.files.get(solutionPath).content, 'base64').toString('utf8')).toBe(
    modifiedCode,
  );
});

test('unknown submission status never uploads code', async ({ submissionApp: app }) => {
  app.configure({ status: 999 });

  await app.submit();

  await expect(app.notice).toContainText('Submission not verified', { timeout: 20000 });

  expect(app.writes).toHaveLength(0);
  expect(app.files.size).toBe(0);

  expect(app.queries).toHaveLength(10);

  expect(app.queries.every(query => query === 'submissionDetails')).toBe(true);

  await expect(app.notice).toHaveAttribute('role', 'alert');
});
