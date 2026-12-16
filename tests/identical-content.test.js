import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../src/js/leetcode.js', import.meta.url), 'utf8');
const helper = source.slice(
  source.indexOf('async function uploadLeetoGitChangedFile('),
  source.indexOf('function uploadGit('),
);
const b64 = s => Buffer.from(s, 'utf8').toString('base64');
const file = (text, sha = 'remote-sha') => ({
  status: 200,
  ok: true,
  json: async () => ({ type: 'file', encoding: 'base64', content: b64(text), sha }),
});
function fixture(responses, conflict = false) {
  const writes = [],
    reads = [],
    cache = { shas: { p: {} } };
  let saves = 0,
    callbacks = 0;
  const ctx = {
    constructGitHubParts: () => ['p', 'p.java'],
    basePath: '',
    difficulty: 'Easy',
    atob,
    btoa,
    console: { log() {} },
    githubOperation: async request => {
      if (request.operation !== 'readFile') throw Error('Unexpected GitHub operation');
      reads.push(request);
      const r = responses.shift();
      if (r instanceof Error) throw r;
      if (r.status === 404) return null;
      if (!r.ok) throw Error(String(r.status));
      const file = await r.json();
      if (file.type !== 'file' || file.encoding !== 'base64' || typeof file.sha !== 'string') {
        throw Error('GitHub file content could not be verified');
      }
      return file;
    },
    getAndInitializeStats: async () => cache,
    LeetoGitContentStorage: {
      set: async () => {
        saves++;
      },
    },
    LeetoGitSyncClient: { assertCurrent: async () => {} },
    upload: async (...args) => {
      writes.push(args);
      if (conflict && writes.length === 1) throw Error('409');
      args[5]?.();
    },
  };
  const run = vm.runInNewContext(helper + '; uploadLeetoGitChangedFile', ctx);
  return {
    writes,
    reads,
    cache,
    get saves() {
      return saves;
    },
    get callbacks() {
      return callbacks;
    },
    run: (text = 'hello') => run(b64(text), 'p', 'p.java', 'msg', () => callbacks++, false, false),
  };
}
test('identical remote code skips PUT and refreshes SHA cache', async () => {
  const f = fixture([file('hello')]);
  await f.run();
  assert.equal(f.writes.length, 0);
  assert.equal(f.cache.shas.p['p.java'], 'remote-sha');
  assert.equal(f.saves, 1);
  assert.equal(f.callbacks, 1);
});
test('changed code uses current remote SHA', async () => {
  const f = fixture([file('old')]);
  await f.run();
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0][3], 'remote-sha');
  assert.equal(f.writes[0][0], b64('hello'));
});
test('missing file creates a new file without SHA', async () => {
  const f = fixture([{ status: 404, ok: false }]);
  await f.run();
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0][3], undefined);
});
test('verification HTTP failure never writes', async () => {
  const f = fixture([{ status: 403, ok: false }]);
  await assert.rejects(f.run(), /403/);
  assert.equal(f.writes.length, 0);
});
test('unsupported remote content never writes', async () => {
  const f = fixture([
    { status: 200, ok: true, json: async () => ({ type: 'file', sha: 'x', encoding: 'none' }) },
  ]);
  await assert.rejects(f.run(), /could not be verified/);
  assert.equal(f.writes.length, 0);
});
test('unicode and wrapped base64 compare by bytes', async () => {
  const r = file('தமிழ்');
  const body = await r.json();
  body.content = body.content.slice(0, 4) + '\n' + body.content.slice(4);
  r.json = async () => body;
  const f = fixture([r]);
  await f.run('தமிழ்');
  assert.equal(f.writes.length, 0);
});
test('conflict rechecks content and avoids redundant retry', async () => {
  const f = fixture([file('old'), file('hello', 'new-sha')], true);
  await f.run();
  assert.equal(f.reads.length, 2);
  assert.equal(f.writes.length, 1);
  assert.equal(f.cache.shas.p['p.java'], 'new-sha');
});
test('network failure propagates without writing', async () => {
  const f = fixture([Error('network')]);
  await assert.rejects(f.run(), /network/);
  assert.equal(f.writes.length, 0);
});
test('unchanged topics README skips PUT', async () => {
  const src = source.slice(
    source.indexOf('async function updateReadmeTopicTagsWithProblem('),
    source.indexOf('/* Main function for uploading code'),
  );
  let operation;
  const ctx = {
    LeetoGitContentStorage: {
      get: async () => ({ useDifficultyFolder: false, useLanguageFolder: false }),
      getConnection: async () => ({ leethub_hook: 'r', mode_type: 'commit' }),
      set: async () => {},
    },
    basePath: '',
    readmeFilename: 'README.md',
    constructGitHubParts: () => ['p'],
    githubOperation: async request => {
      operation = request;
      return 'unchanged';
    },
    difficulty: 'Easy',
  };
  const run = vm.runInNewContext(src + '; updateReadmeTopicTagsWithProblem', ctx);
  assert.equal(await run([{ name: 'Array' }], 'p'), 'unchanged');
  assert.equal(operation.operation, 'updateTopics');
  assert.deepEqual(Array.from(operation.topics), ['Array']);
});

test('normal upload reports actual created, updated, unchanged outcomes', async () => {
  assert.equal(await fixture([{ status: 404, ok: false }]).run(), 'created');
  assert.equal(await fixture([file('old')]).run(), 'updated');
  assert.equal(await fixture([file('hello')]).run(), 'unchanged');
  assert.equal(await fixture([file('old'), file('hello', 'new-sha')], true).run(), 'unchanged');
});
test('uploadGit returns outcome without making a second PUT', async () => {
  const code = source.slice(
    source.indexOf('function uploadGit('),
    source.indexOf('/* Gets updated GitHub data'),
  );
  const state = { mode_type: 'commit', leethub_hook: 'x/y', stats: {} };
  let calls = 0;
  const run = vm.runInNewContext(code + '; uploadGit', {
    LeetoGitContentStorage: {
      getConnection: async () => state,
      get: async () => ({ useDifficultyFolder: false, useLanguageFolder: false }),
    },
    LeetoGitSyncClient: { verify() {} },
    uploadLeetoGitChangedFile: async () => {
      calls++;
      return 'updated';
    },
    upload: async () => {
      throw Error('unexpected second PUT');
    },
  });
  assert.equal(await run(b64('hello'), 'p', 'p.java', 'msg', 'upload'), 'updated');
  assert.equal(calls, 1);
});
