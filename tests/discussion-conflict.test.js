import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../src/js/leetcode.js', import.meta.url), 'utf8');
new vm.Script(source, { filename: 'leetcode.js' });
const extract = (start, end) => {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, 'Expected uploader functions');
  return source.slice(a, b);
};
const code =
  extract('const update = ', '// Compare remote bytes') +
  extract('function uploadGit(', '/* Gets updated GitHub data');
const addition = '[Discussion](https://leetcode.com/problems/two-sum/)\n';
const remote = (sha, text) => ({ sha, content: Buffer.from(text).toString('base64') });

function fixture(reads, errors = [], callbackError) {
  const writes = [];
  let readCount = 0;
  let callbacks = 0;
  const state = { leethub_hook: 'owner/repo', mode_type: 'commit' };
  const run = vm.runInNewContext(code + '\n uploadGit;', {
    atob,
    btoa,
    escape,
    unescape,
    encodeURIComponent,
    decodeURIComponent,
    LeetoGitContentStorage: {
      getConnection: async () => state,
      get: async () => ({ useDifficultyFolder: false, useLanguageFolder: false }),
    },
    LeetoGitSyncClient: { verify() {} },
    getUpdatedData: async () => {
      readCount++;
      const result = reads.shift();
      if (result instanceof Error) throw result;
      return result;
    },
    upload: async (...args) => {
      writes.push({ content: Buffer.from(args[0], 'base64').toString(), sha: args[3] });
      const error = errors.shift();
      if (error) throw error;
      args[5]?.();
    },
  });
  return {
    writes,
    get readCount() {
      return readCount;
    },
    get callbacks() {
      return callbacks;
    },
    run: () =>
      run(addition, '0001-two-sum', 'README.md', 'Discussion', 'update', true, () => {
        callbacks++;
        if (callbackError) throw callbackError;
      }),
  };
}

test('discussion update preserves existing UTF-8 README content', async () => {
  const f = fixture([remote('first', 'Existing தமிழ content\n')]);
  await f.run();
  assert.deepEqual(f.writes, [{ sha: 'first', content: addition + 'Existing தமிழ content\n' }]);
  assert.equal(f.callbacks, 1);
});

test('discussion conflict merges newest README and uses latest SHA', async () => {
  const f = fixture(
    [remote('old', 'Original'), remote('new', 'Concurrent edit\nOriginal')],
    [Error('409')],
  );
  await f.run();
  assert.deepEqual(f.writes, [
    { sha: 'old', content: addition + 'Original' },
    { sha: 'new', content: addition + 'Concurrent edit\nOriginal' },
  ]);
  assert.equal(f.readCount, 2);
  assert.equal(f.callbacks, 1);
});

test('second discussion conflict propagates without a third write', async () => {
  const f = fixture(
    [remote('old', 'Original'), remote('new', 'New')],
    [Error('409'), Error('409')],
  );
  await assert.rejects(f.run(), /409/);
  assert.equal(f.readCount, 2);
  assert.equal(f.writes.length, 2);
  assert.equal(f.callbacks, 0);
});

test('missing or inaccessible discussion README never writes', async () => {
  for (const status of [404, 403, 409]) {
    const f = fixture([Error(String(status))]);
    await assert.rejects(f.run(), new RegExp(String(status)));
    assert.equal(f.readCount, 1);
    assert.equal(f.writes.length, 0);
  }
});

test('failed discussion write does not retry non-conflict errors', async () => {
  const f = fixture([remote('old', 'Original')], [Error('503')]);
  await assert.rejects(f.run(), /503/);
  assert.equal(f.readCount, 1);
  assert.equal(f.writes.length, 1);
  assert.equal(f.callbacks, 0);
});

test('discussion callback failure cannot trigger duplicate writes', async () => {
  const f = fixture([remote('old', 'Original')], [], Error('409'));
  await assert.rejects(f.run(), /409/);
  assert.equal(f.readCount, 1);
  assert.equal(f.writes.length, 1);
  assert.equal(f.callbacks, 1);
});
