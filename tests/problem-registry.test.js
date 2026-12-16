import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const core = fs.readFileSync(new URL('../src/js/problem-registry.js', import.meta.url), 'utf8');
const background = fs.readFileSync(new URL('../src/js/background.js', import.meta.url), 'utf8');
const ctx = vm.createContext({ atob });
vm.runInContext(core, ctx);
const api = ctx.LeetoGitRegistry;
const plain = value => JSON.parse(JSON.stringify(value));
const blob = (path, sha = 'easy') => ({ type: 'blob', path, sha });
const folder = (path, sha = 'easy', file = path.split('/').pop() + '.java') => [
  blob(path + '/README.md', sha),
  blob(path + '/' + file),
];
const tree = (...items) => ({ sha: 'tree1', truncated: false, tree: items.flat() });
const read = async sha => ({ encoding: 'base64', content: btoa(`<h3>${sha}</h3>`) });
const build = (...items) => api.buildRegistry(tree(...items), read);
test('registry counts unique problem IDs and difficulties', async () => {
  const r = await build(
    folder('0001-two-sum'),
    folder('0015-3sum', 'medium'),
    folder('0042-trapping', 'hard'),
  );
  assert.deepEqual(plain(r.counts), { solved: 3, easy: 1, medium: 1, hard: 1 });
});
test('registry deduplicates languages, folders and padded IDs', async () => {
  const r = await build(
    folder('0001-two-sum'),
    folder('Python/Easy/1-two-sum', 'easy', '1-two-sum.py'),
  );
  assert.equal(r.counts.solved, 1);
});
test('registry excludes README-only and code-only folders', async () => {
  const r = await build(blob('0001-two-sum/README.md'), blob('0002-add/0002-add.java'));
  assert.equal(r.counts.solved, 0);
});
test('registry excludes unrelated extensions and mismatched IDs', async () => {
  const r = await build(
    folder('0001-two-sum', 'easy', '0001-two-sum.txt'),
    folder('0002-add', 'easy', '0003-other.java'),
  );
  assert.equal(r.counts.solved, 0);
});
test('registry counts timestamped solution files once', async () => {
  const r = await build(
    folder('0001-two-sum', 'easy', '0001-two-sum-12-11-2026.java'),
    blob('0001-two-sum/0001-two-sum.py'),
  );
  assert.equal(r.counts.solved, 1);
});
test('registry refuses incomplete trees', async () => {
  await assert.rejects(api.buildRegistry({ ...tree(), truncated: true }, read), /Incomplete/);
});
test('registry refuses conflicting difficulties', async () => {
  await assert.rejects(
    build(folder('0001-two-sum'), folder('Java/0001-two-sum', 'hard')),
    /Conflicting/,
  );
});
test('registry refuses unknown difficulty or unsupported README', async () => {
  await assert.rejects(build(folder('0001-two-sum', 'unknown')), /difficulty/);
  await assert.rejects(
    api.buildRegistry(tree(folder('0001-two-sum')), async () => ({ encoding: 'none' })),
    /encoding/,
  );
});
test('registry keys isolate repositories and branches', () => {
  assert.equal(api.storageKey('Owner/Repo', 'main'), api.storageKey('owner/repo', 'main'));
  assert.notEqual(api.storageKey('owner/repo', 'main'), api.storageKey('owner/other', 'main'));
  assert.notEqual(api.storageKey('owner/repo', 'main'), api.storageKey('owner/repo', 'dev'));
});
function fixture({ fail = false, change = false } = {}) {
  const handlers = [];
  let requests = 0,
    active = 0,
    peak = 0;
  const data = {
    leethub_token: 'test-token',
    leethub_hook: 'owner/repo',
    leetogit_auth_attempt: 'generation-1',
    stats: { solved: 9, shas: {} },
  };
  const c = vm.createContext({
    atob,
    AbortSignal,
    chrome: {
      runtime: {
        id: 'test-id',
        getURL: path => 'chrome-extension://test-id/' + path,
        onInstalled: { addListener() {} },
        onStartup: { addListener() {} },
        onMessage: {
          addListener(fn) {
            handlers.push(fn);
          },
        },
      },
      storage: {
        local: {
          async setAccessLevel() {},
          async get(keys) {
            return Object.fromEntries(keys.map(k => [k, data[k]]));
          },
          async set(values) {
            Object.assign(data, values);
          },
        },
      },
    },
    fetch: async url => {
      requests++;
      active++;
      peak = Math.max(peak, active);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      if (fail) return { ok: false, status: 403 };
      let result = url.includes('/git/trees/')
        ? tree(folder('0001-two-sum'))
        : url.includes('/git/blobs/')
          ? await read('easy')
          : { id: 98765, full_name: 'owner/repo', default_branch: 'main' };
      if (change && url.includes('/git/blobs/')) data.leethub_hook = 'owner/other';
      return { ok: true, json: async () => result };
    },
  });
  c.LeetoGitCredentialManager = {
    create: () => ({
      ready: async () => {},
      getIdentity: async () => ({
        connected: true,
        connectionGeneration: data.leetogit_auth_attempt,
        accountLogin: 'owner',
        accountId: 123,
      }),
      authorizedFetch: async (url, options) => c.fetch(url, options),
      changeConnection: async (generation, values) => {
        Object.assign(data, values, { leetogit_auth_attempt: generation });
      },
      disconnect: async values => Object.assign(data, values),
    }),
  };
  c.LeetoGitGitHubAppConfig = { clientId: 'test-client-id' };
  c.importScripts = () => {
    vm.runInContext(core, c);
    for (const name of [
      'sync-coordinator.js',
      'github-operations.js',
      'github-message-policy.js',
      'github-request-policy.js',
      'github-dispatch.js',
    ]) {
      vm.runInContext(fs.readFileSync(new URL('../src/js/' + name, import.meta.url), 'utf8'), c);
    }
  };
  vm.runInContext(background, c);
  return {
    data,
    get requests() {
      return requests;
    },
    get peak() {
      return peak;
    },
    send: () =>
      new Promise(resolve => {
        const results = handlers.map(handler =>
          handler({ action: 'leetogitRefreshRegistry' }, { id: 'test-id' }, resolve),
        );
        assert.equal(results.filter(result => result === true).length, 1);
      }),
  };
}
test('background refresh stores separate snapshot without changing legacy stats', async () => {
  const f = fixture();
  const r = await f.send();
  assert.equal(r.ok, true);
  assert.equal(r.registry.counts.solved, 1);
  assert.equal(f.data.stats.solved, 9);
  assert.equal(f.data[api.storageKey('owner/repo', 'main')].counts.solved, 1);
});
test('background errors preserve previous registry and stats', async () => {
  const f = fixture({ fail: true });
  const key = api.storageKey('owner/repo', 'main');
  f.data[key] = { previous: true };
  assert.equal((await f.send()).ok, false);
  assert.deepEqual(f.data[key], { previous: true });
  assert.equal(f.data.stats.solved, 9);
});
test('background refuses to save when connection changes', async () => {
  const f = fixture({ change: true });
  assert.equal((await f.send()).ok, false);
  assert.equal(f.data[api.storageKey('owner/repo', 'main')], undefined);
});
test('background queues concurrent registry refreshes', async () => {
  const f = fixture();
  const results = await Promise.all([f.send(), f.send()]);
  assert.ok(results.every(r => r.ok));
  assert.equal(f.peak, 1);
  assert.equal(f.requests, 5); // Second scan reuses the verified README SHA classification.
});

test('background publishes shared active counts without writing legacy counters', async () => {
  const f = fixture();
  await f.send();
  assert.equal(f.data.leetogit_registry_active.repo, 'owner/repo');
  assert.equal(f.data.leetogit_registry_active.counts.solved, 1);
  assert.equal(f.data.stats.solved, 9);
});
test('registry reuses unchanged README difficulty and reads changed README', async () => {
  const first = await build(folder('0001-two-sum'));
  let reads = 0;
  const second = await api.buildRegistry(
    tree(folder('0001-two-sum'), folder('0015-3sum', 'medium')),
    async sha => {
      reads++;
      return read(sha);
    },
    first.readmeDifficulties,
  );
  assert.equal(reads, 1);
  assert.equal(second.counts.solved, 2);
});

test('registry exposes only solution paths from verified problem folders for history', async () => {
  const r = await build(
    folder('0001-two-sum'),
    blob('0001-two-sum/0001-two-sum.py'),
    blob('0002-add/0002-add.java'),
    blob('0003-other/README.md'),
  );
  assert.deepEqual(plain(r.solutionPaths), [
    '0001-two-sum/0001-two-sum.java',
    '0001-two-sum/0001-two-sum.py',
  ]);
});
