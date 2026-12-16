import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const s = fs.readFileSync(new URL('../src/js/leetcode.js', import.meta.url), 'utf8');
const b64 = x => Buffer.from(x).toString('base64');
const pathHelper = s.slice(
  s.indexOf('function constructGitHubParts('),
  s.indexOf('const parseCustomCommitMessage'),
);
const topicFunction = s.slice(
  s.indexOf('async function updateReadmeTopicTagsWithProblem('),
  s.indexOf('/* Main function for uploading code'),
);
function fixture(
  result = 'created',
  error,
  preferences = { useDifficultyFolder: false, useLanguageFolder: false },
  language = '',
) {
  const operations = [];
  const run = vm.runInNewContext(
    pathHelper + '\n' + topicFunction + '; updateReadmeTopicTagsWithProblem',
    {
      basePath: 'LeetCode',
      difficulty: 'Easy',
      last_language: language,
      LeetoGitContentStorage: {
        get: async () => preferences,
      },
      githubOperation: async operation => {
        operations.push(operation);
        if (error) throw error;
        return result;
      },
    },
  );
  return {
    operations,
    run: topics => run(topics ?? [{ name: 'Array' }], 'two-sum'),
  };
}
function constructGitHubParts(basePath, difficulty, problem, filename, useDifficultyFolder) {
  return [
    ...(basePath ? basePath.split('/') : []),
    ...(useDifficultyFolder ? [difficulty] : []),
    ...(problem ? [problem] : []),
    ...(filename ? [filename] : []),
  ];
}
test('problem topics are sent to the authorized structured update operation', async () => {
  const f = fixture('updated');
  assert.equal(await f.run(), 'updated');
  assert.deepEqual(JSON.parse(JSON.stringify(f.operations)), [
    {
      operation: 'updateTopics',
      problem: 'two-sum',
      parts: ['LeetCode', 'two-sum'],
      difficulty: 'Easy',
      topics: ['Array'],
    },
  ]);
});

test('empty problem topics do not request a repository write', async () => {
  const f = fixture();
  assert.equal(await f.run([]), 'skipped');
  assert.equal(f.operations.length, 0);
});

test('topic updates retain the selected difficulty directory layout', async () => {
  const f = fixture('updated', undefined, {
    useDifficultyFolder: true,
    useLanguageFolder: false,
  });
  await f.run();
  assert.deepEqual(JSON.parse(JSON.stringify(f.operations[0].parts)), [
    'LeetCode',
    'Easy',
    'two-sum',
  ]);
});

test('topic updates retain the selected language directory layout', async () => {
  const f = fixture(
    'updated',
    undefined,
    { useDifficultyFolder: false, useLanguageFolder: true },
    'Java',
  );
  await f.run();
  assert.deepEqual(JSON.parse(JSON.stringify(f.operations[0].parts)), ['Java', 'two-sum']);
});

test('structured topic update failures propagate without fallback writes', async () => {
  const f = fixture(undefined, Error('403'));
  await assert.rejects(f.run(), /403/);
  assert.equal(f.operations.length, 1);
});
const helper = s.slice(
  s.indexOf('async function uploadLeetoGitChangedFile('),
  s.indexOf('function uploadGit('),
);
for (const exists of [true, false])
  test(
    exists ? 'existing problem README preserved' : 'missing problem README created',
    async () => {
      const writes = [];
      const run = vm.runInNewContext(helper + '; uploadLeetoGitChangedFile', {
        constructGitHubParts,
        basePath: 'LeetCode',
        difficulty: 'Easy',
        last_language: '',
        atob,
        console: { log() {} },
        githubOperation: async request => {
          assert.equal(request.operation, 'readFile');
          return exists
            ? {
                type: 'file',
                sha: 'x',
                encoding: 'base64',
                content: b64('custom'),
              }
            : null;
        },
        LeetoGitSyncClient: { assertCurrent: async () => {} },
        LeetoGitContentStorage: {
          get: async () => ({}),
          set: async () => {},
        },
        getAndInitializeStats: async () => ({ shas: { p: {} } }),
        upload: async (...a) => writes.push(a),
      });
      await run(b64('statement'), 'p', 'README.md', 'msg', undefined, false, false);
      assert.equal(writes.length, exists ? 0 : 1);
    },
  );

test('root README returns actual create/update/skip outcomes', async () => {
  assert.equal(await fixture('created').run(), 'created');
  assert.equal(await fixture('updated').run(), 'updated');
});
