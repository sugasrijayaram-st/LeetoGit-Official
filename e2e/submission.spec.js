import { test, expect, solutionPath, problemReadme, initialCode } from './fixtures/submission.js';

test('accepted submission synchronizes solution and README files', async ({
  submissionApp: app,
}) => {
  await app.submit();

  await expect(app.notice).toContainText('Solution synchronized', { timeout: 15000 });

  expect(app.writes.map(write => write.path)).toEqual([problemReadme, solutionPath, 'README.md']);

  expect(app.queries).toEqual(['submissionDetails', 'questionDetail']);

  expect(Buffer.from(app.files.get(solutionPath).content, 'base64').toString('utf8')).toBe(
    initialCode,
  );

  expect(Buffer.from(app.files.get(problemReadme).content, 'base64').toString('utf8')).toContain(
    '<h3>Easy</h3>',
  );

  expect(Buffer.from(app.files.get('README.md').content, 'base64').toString('utf8')).toContain(
    '0001-two-sum',
  );

  await expect(app.notice).toHaveAttribute('role', 'status');
});

test('rejected submission never writes to GitHub', async ({ submissionApp: app }) => {
  app.configure({ status: 11 });

  await app.submit();

  await expect(app.notice).toContainText('Submission not accepted', { timeout: 15000 });

  expect(app.writes).toHaveLength(0);
  expect(app.files.size).toBe(0);
  expect(app.queries).toEqual(['submissionDetails']);

  await expect(app.notice).toHaveAttribute('role', 'alert');
});

test('identical accepted code does not create redundant commits', async ({
  submissionApp: app,
}) => {
  await app.submit();

  await expect(app.notice).toContainText('Solution synchronized', { timeout: 15000 });

  const originalWriteCount = app.writes.length;
  const originalSha = app.files.get(solutionPath).sha;

  await app.dismiss();

  app.configure({ id: 100002 });

  await app.submit();

  await expect(app.notice).toContainText('Already synchronized', { timeout: 15000 });

  expect(app.writes).toHaveLength(originalWriteCount);
  expect(app.files.get(solutionPath).sha).toBe(originalSha);
});

test('modified accepted code updates only the solution file', async ({ submissionApp: app }) => {
  await app.submit();

  await expect(app.notice).toContainText('Solution synchronized', { timeout: 15000 });

  const originalWriteCount = app.writes.length;
  const originalSha = app.files.get(solutionPath).sha;

  await app.dismiss();

  const modifiedCode = initialCode + '\n// improved solution';

  app.configure({
    id: 100002,
    code: modifiedCode,
  });

  await app.submit();

  await expect(app.notice).toContainText('Solution updated', { timeout: 15000 });

  const newWrites = app.writes.slice(originalWriteCount);

  expect(newWrites).toHaveLength(1);
  expect(newWrites[0].path).toBe(solutionPath);
  expect(newWrites[0].sha).toBe(originalSha);

  expect(Buffer.from(app.files.get(solutionPath).content, 'base64').toString('utf8')).toBe(
    modifiedCode,
  );
});

test('duplicate automatic submission event is ignored', async ({ submissionApp: app }) => {
  await app.submit();

  await expect(app.notice).toContainText('Solution synchronized', { timeout: 15000 });

  const originalWriteCount = app.writes.length;
  const originalQueryCount = app.queries.length;

  await app.dismiss();

  // Return exactly the same submission ID.
  await app.submit();

  // Observe beyond the application's one-second polling cycle.
  await app.page.waitForTimeout(2500);

  expect(app.writes).toHaveLength(originalWriteCount);
  expect(app.queries).toHaveLength(originalQueryCount);

  await expect(app.notice).toHaveCount(0);
});

test('failed solution write reports incomplete synchronization', async ({ submissionApp: app }) => {
  app.configure({ failFile: solutionPath });

  await app.submit();

  await expect(app.notice).toContainText('Synchronization incomplete', { timeout: 15000 });

  expect(app.writes.map(write => write.path)).toEqual([problemReadme, solutionPath]);

  expect(app.files.has(problemReadme)).toBe(true);
  expect(app.files.has(solutionPath)).toBe(false);
  expect(app.files.has('README.md')).toBe(false);

  await expect(app.notice).toHaveAttribute('role', 'alert');
});

test('verification API failure prevents repository writes', async ({ submissionApp: app }) => {
  app.configure({ failVerification: true });

  await app.submit();

  await expect(app.notice).toContainText('Submission not verified', { timeout: 15000 });

  expect(app.writes).toHaveLength(0);
  expect(app.files.size).toBe(0);
});

test('failed submission synchronization can be retried', async ({ submissionApp: app }) => {
  app.configure({ failFile: solutionPath });

  await app.submit();

  await expect(app.notice).toContainText('Synchronization incomplete', { timeout: 15000 });

  await app.dismiss();

  const previousWrites = app.writes.length;

  app.configure({ failFile: null });

  // Retry the same submission ID.
  await app.submit();

  await expect(app.notice).toContainText('Solution synchronized', { timeout: 15000 });

  expect(app.writes.slice(previousWrites).map(write => write.path)).toEqual([
    solutionPath,
    'README.md',
  ]);

  expect(app.files.has(solutionPath)).toBe(true);
  expect(app.files.has('README.md')).toBe(true);
});
