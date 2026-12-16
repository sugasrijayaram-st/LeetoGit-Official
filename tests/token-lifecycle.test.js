import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../src/js/leetcode.js', import.meta.url), 'utf8');
const uploadSource = source.slice(
  source.indexOf('const upload ='),
  source.indexOf('const getAndInitializeStats ='),
);

function fixture(backgroundError) {
  const operations = [];
  const state = { stats: { shas: { problem: {} } } };
  let fetchCalls = 0;
  const context = vm.createContext({
    constructGitHubParts: () => ['problem', 'solution.js'],
    basePath: '',
    difficulty: 'Easy',
    console: { log() {} },
    fetch: async () => {
      fetchCalls++;
      throw Error('Content scripts must not send GitHub requests directly.');
    },
    githubOperation: async operation => {
      operations.push(operation);
      if (backgroundError) throw backgroundError;
      return { sha: 'verified-sha' };
    },
    getAndInitializeStats: async () => state.stats,
    LeetoGitContentStorage: {
      get: async () => ({ stats: state.stats }),
      set: async values => Object.assign(state, values),
    },
    LeetoGitSyncClient: { assertCurrent: async () => {} },
  });
  const upload = vm.runInContext(uploadSource + '; upload', context);
  return {
    operations,
    state,
    get fetchCalls() {
      return fetchCalls;
    },
    run: () => upload('Y29kZQ==', 'problem', 'solution.js', undefined, 'Test upload'),
  };
}

test('solution upload uses the background GitHub operation without exposing credentials', async () => {
  const f = fixture();
  await f.run();
  assert.equal(f.operations.length, 1);
  assert.equal(f.operations[0].operation, 'writeFile');
  assert.deepEqual(Array.from(f.operations[0].parts), ['problem', 'solution.js']);
  assert.equal(f.operations[0].payload.content, 'Y29kZQ==');
  assert.equal(f.operations[0].payload.message, 'Test upload');
  assert.equal(JSON.stringify(f.operations).includes('token'), false);
  assert.equal(f.fetchCalls, 0);
});

test('only a confirmed background write updates the SHA cache', async () => {
  const f = fixture();
  await f.run();
  assert.equal(f.state.stats.shas.problem['solution.js'], 'verified-sha');
});

for (const status of [401, 403, 429, 503]) {
  test(`background GitHub HTTP ${status} failure propagates without a direct request`, async () => {
    const f = fixture(Error(String(status)));
    await assert.rejects(f.run(), new RegExp(String(status)));
    assert.equal(f.fetchCalls, 0);
    assert.deepEqual(f.state.stats.shas.problem, {});
  });
}
