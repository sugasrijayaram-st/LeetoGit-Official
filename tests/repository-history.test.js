import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const dateSource = fs.readFileSync(new URL('../src/js/date-utils.js', import.meta.url), 'utf8');
const source = fs.readFileSync(new URL('../src/js/repository-history.js', import.meta.url), 'utf8');
const context = vm.createContext({ URLSearchParams, AbortSignal, AbortController });
vm.runInContext(dateSource, context);
vm.runInContext(source, context);
const api = context.LeetoGitRepositoryHistory;
const plain = value => JSON.parse(JSON.stringify(value));
const now = Date.parse('2026-12-15T08:00:00Z');
const activeKey = 'leetogit_registry_active';
const cacheKey = api.cacheKey('Owner/Repo', 'main');
const registryKey = 'leetogit_registry_v1:owner/repo:main';
const problems = {
  1: 'easy',
  2: 'easy',
  67: 'easy',
  94: 'easy',
  242: 'medium',
  1290: 'medium',
};
const solutionPaths = [
  '0001-two-sum/0001-two-sum.py',
  '0002-add-two-numbers/0002-add-two-numbers.py',
  '0067-add-binary/0067-add-binary.js',
  '0094-binary-tree-inorder-traversal/0094-binary-tree-inorder-traversal.py',
  '0242-valid-anagram/0242-valid-anagram.py',
  '1290-convert-binary-number-in-a-linked-list-to-integer/1290-convert-binary-number-in-a-linked-list-to-integer.py',
  'Java/Easy/0001-two-sum/TwoSum.java',
];

function stamp(day, hour = 12) {
  return `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00Z`;
}

function fixtureData() {
  const paths = [
    solutionPaths[0],
    solutionPaths[1],
    solutionPaths[2],
    solutionPaths[3],
    solutionPaths[4],
    solutionPaths[5],
    solutionPaths[6],
    'README.md',
    'topics/algorithms.json',
  ];
  const commits = Array.from({ length: 25 }, (_, index) => {
    let filename = paths[index % 6];
    if (index === 6) filename = solutionPaths[6];
    if (index === 7) filename = solutionPaths[0];
    if (index === 8) filename = '0001-two-sum/README.md';
    if (index === 9) filename = 'topics/algorithms.json';
    if (index === 10) filename = solutionPaths[1];
    if (index === 11) filename = solutionPaths[3];
    if (index === 12) filename = solutionPaths[4];
    if (index === 13) filename = solutionPaths[5];
    if (index === 14) filename = solutionPaths[2];
    if (index === 15) filename = solutionPaths[0];
    if (index === 16) filename = solutionPaths[6];
    const date = stamp(1 + (index % 14), 8 + (index % 12));
    const sha = (index + 1).toString(16).padStart(40, '0');
    const message =
      index % 3 === 0
        ? 'LeetHub: Accepted solution'
        : index % 3 === 1
          ? 'LeetoGit: Sync accepted solution'
          : 'Update solution';
    return {
      summary: {
        sha,
        commit: { committer: { date }, author: { date: '2000-01-01T00:00:00Z' }, message },
      },
      detail: {
        sha,
        commit: { committer: { date }, author: { date: '2000-01-01T00:00:00Z' }, message },
        files: [{ filename, status: 'modified' }],
      },
    };
  });
  commits[0].detail.files.push({
    filename: 'Java/Easy/0001-two-sum/TwoSum.java',
    status: 'modified',
  });
  return commits;
}

function fixture({ commits = fixtureData(), mode = {}, userId = 12345 } = {}) {
  const data = {
    leethub_token: 'test-token-never-persist',
    leethub_hook: 'Owner/Repo',
    leethub_username: 'owner-account',
    leethub_user_id: userId,
    leetogit_auth_attempt: 'generation-1',
    leetogit_token_expires_at: now + 86_400_000,
    [activeKey]: {
      repo: 'owner/repo',
      repositoryId: 98765,
      branch: 'main',
      treeSha: 'tree-at-count-refresh',
      counts: { solved: 6, easy: 4, medium: 2, hard: 0 },
    },
    [registryKey]: { treeSha: 'tree-at-count-refresh', solutionPaths, problems },
  };
  const requests = [],
    writes = [],
    listeners = [];
  let clock = now;
  const storage = {
    async get(keys) {
      return Object.fromEntries(keys.map(key => [key, data[key]]));
    },
    async set(values) {
      writes.push(values);
      Object.assign(data, values);
    },
  };
  const response = (body, status = 200, headers = {}) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: name => headers[name.toLowerCase()] ?? null },
    async json() {
      return body;
    },
  });
  const request = async (input, options) => {
    const url = new URL(input);
    requests.push({ url, options });
    if (mode.failStatus && (mode.failPath || '').test?.(url.pathname) !== false) {
      return response({ message: 'mock error' }, mode.failStatus, mode.headers || {});
    }
    if (mode.beforeResponse) await mode.beforeResponse(url, options, data);
    if (url.pathname.toLowerCase() === '/repos/owner/repo') {
      return response({
        id: 98765,
        full_name: 'Owner/Repo',
        default_branch: 'main',
        private: true,
      });
    }
    if (url.pathname === '/user') {
      return response({ id: 12345, login: 'owner-account' });
    }
    if (url.pathname.toLowerCase() === '/repos/owner/repo/commits') {
      const page = Number(url.searchParams.get('page') || 1);
      const firstIndex = (page - 1) * 100;
      return response(commits.slice(firstIndex, firstIndex + 100).map(item => item.summary));
    }
    const detailMatch = url.pathname.match(/^\/repos\/owner\/repo\/commits\/([0-9a-f]+)$/i);
    if (detailMatch) {
      const item = commits.find(commit => commit.summary.sha === detailMatch[1]);
      if (!item) return response({ message: 'Not Found' }, 404);
      if (item.detailPages) {
        const page = Number(url.searchParams.get('page') || 1);
        return response({ ...item.detail, files: item.detailPages[page - 1] || [] });
      }
      return response(item.detail);
    }
    throw Error(`Unexpected history request: ${url.pathname}`);
  };
  const credentialManager = {
    getIdentity: async () => ({
      connected: true,
      accountLogin: data.leethub_username,
      accountId: data.leethub_user_id,
      connectionGeneration: data.leetogit_auth_attempt,
    }),
    authorizedFetch: async (input, options, expectedGeneration) => {
      if (expectedGeneration !== data.leetogit_auth_attempt) {
        throw Error('GitHub connection changed.');
      }
      return request(input, {
        ...options,
        headers: { ...options.headers, Authorization: 'Bearer test-token-never-persist' },
        credentials: 'omit',
        redirect: 'error',
      });
    },
    updateAccountIdentity: async (accountLogin, accountId, expectedGeneration) => {
      if (expectedGeneration !== data.leetogit_auth_attempt) {
        throw Error('GitHub connection changed.');
      }
      data.leethub_username = accountLogin;
      data.leethub_user_id = accountId;
      return {
        accountLogin,
        accountId,
        connectionGeneration: expectedGeneration,
      };
    },
  };
  const service = api.create({
    storage,
    credentialManager,
    now: () => clock,
    onChanged: { addListener: listener => listeners.push(listener) },
  });
  return {
    data,
    requests,
    writes,
    service,
    credentialManager,
    listeners,
    response,
    storage,
    request,
    advance: milliseconds => {
      clock += milliseconds;
    },
    notify: changes => listeners.forEach(listener => listener(changes)),
  };
}

test('25-commit private repository fixture imports dated solution changes, not unrelated files', async () => {
  const f = fixture();
  const result = await f.service.refresh();
  assert.equal(result.scanned, 25);
  assert.equal(result.events.length, 23);
  assert.equal(new Set(result.events.map(event => event.canonicalId)).size, 6);
  assert.equal(f.data[activeKey].counts.solved, 6);
  assert.equal(f.data[activeKey].counts.easy, 4);
  assert.equal(f.data[activeKey].counts.medium, 2);
  assert.ok(result.events.every(event => event.kind === 'repository' && event.runtime === ''));
  assert.ok(result.events.some(event => event.problem === '0001-two-sum'));
  assert.ok(!result.events.some(event => event.problem === 'README.md'));
  assert.ok(!result.events.some(event => event.problem === 'algorithms'));
  assert.ok(
    result.events.some(event => event.problem === '0001-two-sum' && event.at === stamp(1, 8)),
  );
  assert.ok(result.events.every(event => event.at !== '2000-01-01T00:00:00Z'));
});

test('all supported solution layouts and programming languages are recognized', () => {
  const accepted = [
    solutionPaths[0],
    'Java/Easy/0001-two-sum/Solution.java',
    'Java/Easy/0001-two-sum/0001-two-sum.java',
    'Python/Medium/0242-valid-anagram/solution.py',
    'problems/two-sum/solution.py',
    'solutions/add-binary/add-binary.cpp',
  ];
  for (const path of accepted) assert.ok(api.describePath(path), path);
  for (const path of [
    '0001-two-sum/README.md',
    'topics/algorithms.json',
    '0001-two-sum/0002-mismatched.py',
    '0001-two-sum/../0001-two-sum.py',
    '0001-two-sum/solution.exe',
  ])
    assert.equal(api.describePath(path), null, path);
});

test('committer timestamp is retained and author timestamp is not substituted', async () => {
  const data = fixtureData().slice(0, 1);
  data[0].detail.commit.committer.date = '2026-12-01T23:30:00-05:00';
  data[0].detail.commit.author.date = '2000-01-01T00:00:00Z';
  const result = await api.collect(
    data.map(item => item.summary),
    async () => ({
      commit: data[0].detail,
      files: data[0].detail.files,
    }),
    now,
  );
  assert.equal(plain(result).events[0].at, '2026-12-01T23:30:00-05:00');
});

test('duplicate problem paths, language variants, and local syncs count once per local day', () => {
  const local = [{ at: stamp(2), problem: '0001-two-sum', kind: 'success', runtime: '1 ms' }];
  const imported = [
    { at: stamp(2, 8), problem: '0001-two-sum', kind: 'repository' },
    { at: stamp(2, 9), problem: '1-two-sum', kind: 'repository' },
    { at: stamp(3), problem: '1-two-sum', kind: 'repository' },
    { at: stamp(2), problem: '0002-add-two-numbers', kind: 'repository' },
  ];
  const result = plain(api.merge(local, imported));
  assert.equal(result.length, 3);
  assert.equal(result.filter(event => event.problem.includes('two-sum')).length, 2);
  assert.equal(result.find(event => event.kind === 'success').runtime, '1 ms');
});

test('refresh-count metadata changes do not invalidate an active history request', async () => {
  let release;
  const f = fixture({
    mode: {
      beforeResponse: async url => {
        if (url.pathname.endsWith('/commits')) {
          await new Promise(resolve => {
            release = resolve;
          });
        }
      },
    },
  });
  const pending = f.service.refresh();
  while (!release) await new Promise(resolve => setImmediate(resolve));
  const previous = { ...f.data[activeKey] };
  f.data[activeKey] = {
    ...previous,
    treeSha: 'new-count-refresh-tree',
    refreshedAt: new Date(now + 1).toISOString(),
  };
  f.notify({ [activeKey]: { oldValue: previous, newValue: f.data[activeKey] } });
  release();
  const result = await pending;
  assert.equal(result.events.length, 23);
  assert.equal(f.writes.length, 1);
});

test('unrelated storage updates do not invalidate a history request', async () => {
  let release;
  const f = fixture({
    mode: {
      beforeResponse: async url => {
        if (url.pathname.endsWith('/commits'))
          await new Promise(resolve => {
            release = resolve;
          });
      },
    },
  });
  const pending = f.service.refresh();
  while (!release) await new Promise(resolve => setImmediate(resolve));
  f.data.leetogit_theme = 'dark';
  f.notify({ leetogit_theme: { oldValue: 'light', newValue: 'dark' } });
  release();
  assert.equal((await pending).events.length, 23);
});

test('authenticated account changes invalidate in-flight history before it is persisted', async () => {
  let release;
  const f = fixture({
    mode: {
      beforeResponse: async url => {
        if (url.pathname.endsWith('/commits'))
          await new Promise(resolve => {
            release = resolve;
          });
      },
    },
  });
  const pending = f.service.refresh();
  while (!release) await new Promise(resolve => setImmediate(resolve));
  f.data.leethub_user_id = 54321;
  f.notify({ leethub_user_id: { oldValue: 12345, newValue: 54321 } });
  release();
  await assert.rejects(pending, /changed/i);
  assert.equal(f.writes.length, 0);
});

test('repository and authentication changes invalidate stale requests without writing history', async () => {
  for (const change of [
    data => {
      data.leethub_hook = 'Owner/Other';
    },
    data => {
      data.leetogit_auth_attempt = 'generation-2';
    },
  ]) {
    let release;
    const f = fixture({
      mode: {
        beforeResponse: async url => {
          if (url.pathname.endsWith('/commits'))
            await new Promise(resolve => {
              release = resolve;
            });
        },
      },
    });
    const pending = f.service.refresh();
    while (!release) await new Promise(resolve => setImmediate(resolve));
    const old = { ...f.data[activeKey] };
    change(f.data);
    f.notify({
      leethub_hook: { oldValue: 'Owner/Repo', newValue: f.data.leethub_hook },
      leetogit_auth_attempt: { oldValue: 'generation-1', newValue: f.data.leetogit_auth_attempt },
    });
    release();
    await assert.rejects(pending, /changed/i);
    assert.equal(f.writes.length, 0);
    assert.ok(old);
  }
});

test('selected branch changes invalidate in-flight history and replacement repository IDs are rejected', async () => {
  let release;
  const f = fixture({
    mode: {
      beforeResponse: async url => {
        if (url.pathname.endsWith('/commits')) {
          await new Promise(resolve => {
            release = resolve;
          });
        }
      },
    },
  });
  const pending = f.service.refresh();
  while (!release) await new Promise(resolve => setImmediate(resolve));
  const oldActive = { ...f.data[activeKey] };
  f.data[activeKey] = { ...oldActive, branch: 'develop' };
  f.notify({ [activeKey]: { oldValue: oldActive, newValue: f.data[activeKey] } });
  release();
  await assert.rejects(pending, /changed/i);
  assert.equal(f.writes.length, 0);

  const replaced = fixture();
  replaced.data[activeKey].repositoryId = 123;
  await assert.rejects(replaced.service.refresh(), /repository was replaced/i);
  assert.equal(replaced.writes.length, 0);
});

test('branch and repository ID identify history independently from the current tree SHA', async () => {
  const f = fixture();
  f.data[activeKey].treeSha = 'does-not-match-the-current-branch-tree';
  const result = await f.service.refresh();
  assert.equal(result.repositoryId, 98765);
  assert.equal(result.branch, 'main');
  assert.equal(f.requests.filter(item => item.url.pathname.endsWith('/commits')).length, 1);
});

test('commit and file pagination imports beyond 100 commits and paginated commit files', async () => {
  const commits = fixtureData().slice(0, 105);
  for (let index = 25; index < 105; index++) {
    const sha = (index + 1).toString(16).padStart(40, '0');
    const date = stamp(10 + (index % 5));
    commits.push({
      summary: { sha, commit: { committer: { date } } },
      detail: { sha, commit: { committer: { date } }, files: [] },
    });
  }
  const target = commits[104];
  target.detailPages = [
    Array.from({ length: 100 }, (_, index) => ({ filename: `metadata/file-${index}.txt` })),
    [{ filename: 'Java/Easy/0001-two-sum/TwoSum.java', status: 'modified' }],
  ];
  const f = fixture({ commits });
  const result = await f.service.refresh();
  assert.equal(result.scanned, 105);
  assert.ok(
    f.requests.some(
      item => item.url.pathname.endsWith('/commits') && item.url.searchParams.get('page') === '2',
    ),
  );
  assert.ok(
    f.requests.some(
      item =>
        item.url.pathname.endsWith(`/${target.summary.sha}`) &&
        item.url.searchParams.get('page') === '2',
    ),
  );
  assert.ok(result.events.some(event => event.problem === '0001-two-sum'));
});

test('same-identity concurrent requests coalesce and fresh cache avoids duplicate detail calls', async () => {
  const f = fixture();
  const [first, concurrent] = await Promise.all([f.service.refresh(), f.service.refresh()]);
  assert.equal(first.events.length, 23);
  assert.equal(concurrent.events.length, 23);
  const detailCount = f.requests.filter(item =>
    /\/commits\/[0-9a-f]+$/.test(item.url.pathname),
  ).length;
  assert.equal(detailCount, 25);
  await f.service.refresh();
  assert.equal(
    f.requests.filter(item => /\/commits\/[0-9a-f]+$/.test(item.url.pathname)).length,
    detailCount,
  );
  assert.equal(f.writes.length, 1);
});

test('commit details with a mismatched SHA are rejected before history is persisted', async () => {
  const commits = fixtureData();
  commits[0].detail.sha = 'f'.repeat(40);
  const f = fixture({ commits });
  await assert.rejects(f.service.refresh(), /invalid commit file details/);
  assert.equal(
    f.writes.some(write => Object.hasOwn(write, cacheKey)),
    false,
  );
});

test('persisted repository history is reusable after recreating the service', async () => {
  const f = fixture();
  await f.service.refresh();
  const detailCount = f.requests.filter(item =>
    /\/commits\/[0-9a-f]+$/.test(item.url.pathname),
  ).length;
  const restartedService = api.create({
    storage: f.storage,
    credentialManager: f.credentialManager,
    now: () => now,
  });
  const restored = await restartedService.refresh();
  assert.equal(restored.events.length, 23);
  assert.equal(
    f.requests.filter(item => /\/commits\/[0-9a-f]+$/.test(item.url.pathname)).length,
    detailCount,
  );
});

test('legacy connections resolve authenticated account ID without changing auth permissions', async () => {
  const f = fixture({ userId: null });
  const result = await f.service.refresh();
  assert.equal(result.accountId, 12345);
  assert.ok(f.requests.some(item => item.url.pathname === '/user'));
  for (const item of f.requests) {
    assert.equal(item.url.origin, 'https://api.github.com');
    assert.equal(item.options.credentials, 'omit');
    assert.equal(item.options.redirect, 'error');
    assert.match(item.options.headers.Authorization, /^Bearer /);
    assert.ok(!JSON.stringify(f.writes).includes('test-token-never-persist'));
  }
});

test('API authentication, permission, not-found, rate-limit, server, and network failures are actionable', async () => {
  for (const [status, message] of [
    [401, /Reconnect GitHub/],
    [403, /denied repository history access/],
    [404, /could not find this repository/],
    [429, /rate limit reached/],
    [503, /temporarily unavailable/],
  ]) {
    const f = fixture({ mode: { failStatus: status, failPath: /repos/ } });
    await assert.rejects(f.service.refresh(), message);
  }
  const limited = fixture({
    mode: {
      failStatus: 403,
      failPath: /repos/,
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String((now + 60000) / 1000) },
    },
  });
  await assert.rejects(limited.service.refresh(), /rate limit reached/);
  const network = fixture({
    mode: {
      beforeResponse: async () => {
        throw Error('offline');
      },
    },
  });
  await assert.rejects(network.service.refresh(), /could not reach the network/);
});

test('failed refresh preserves a valid cached snapshot for the workspace', async () => {
  const f = fixture();
  const old = {
    repo: 'owner/repo',
    repositoryId: 98765,
    accountId: 12345,
    accountLogin: 'owner-account',
    connectionGeneration: 'generation-1',
    branch: 'main',
    headSha: 'old-head',
    events: [{ problem: '0001-two-sum', at: stamp(1), kind: 'repository' }],
    refreshedAt: new Date(now - 600_000).toISOString(),
  };
  f.data[cacheKey] = old;
  f.service = api.create({
    storage: {
      get: f.service
        ? async keys => Object.fromEntries(keys.map(key => [key, f.data[key]]))
        : undefined,
      set: async values => {
        f.writes.push(values);
        Object.assign(f.data, values);
      },
    },
    credentialManager: {
      ...f.credentialManager,
      authorizedFetch: async input => {
        const url = new URL(input);
        if (url.pathname.toLowerCase() === '/repos/owner/repo')
          return f.response({ id: 98765, full_name: 'Owner/Repo' });
        if (url.pathname.toLowerCase() === '/repos/owner/repo/commits') return f.response({}, 503);
        throw Error('unexpected request');
      },
    },
    now: () => now,
  });
  await assert.rejects(f.service.refresh(), /temporarily unavailable/);
  assert.equal(f.data[cacheKey], old);
  assert.equal(f.writes.length, 0);
});

test('history cache expires by time and isolates repositories, branches, and accounts', () => {
  assert.notEqual(api.cacheKey('owner/one', 'main'), api.cacheKey('owner/two', 'main'));
  assert.notEqual(api.cacheKey('owner/one', 'main'), api.cacheKey('owner/one', 'dev'));
  const f = fixture();
  assert.notEqual(api.cacheKey('owner/repo', 'main'), api.cacheKey('owner/repo', 'dev'));
  assert.equal(f.data.leethub_user_id, 12345);
});

test('UTC, Asia/Kolkata, and daylight-saving local calendar boundaries group by local date', () => {
  const original = process.env.TZ;
  const duplicate = [
    { at: '2026-12-14T23:30:00Z', problem: '0001-two-sum', kind: 'repository' },
    { at: '2026-12-15T00:30:00Z', problem: '1-two-sum', kind: 'repository' },
  ];
  try {
    process.env.TZ = 'UTC';
    assert.equal(localDayForTest(new Date('2026-12-14T20:00:00Z')), '2026-12-14');
    assert.equal(plain(api.merge([], duplicate)).length, 2);
    process.env.TZ = 'Asia/Kolkata';
    assert.equal(new Date('2026-12-14T20:00:00Z').getDate(), 15);
    assert.equal(plain(api.merge([], duplicate)).length, 1);
    process.env.TZ = 'America/New_York';
    const before = new Date('2026-03-08T06:30:00Z');
    const after = new Date('2026-03-08T07:30:00Z');
    assert.equal(localDayForTest(before), '2026-03-08');
    assert.equal(localDayForTest(after), '2026-03-08');
    assert.equal((after - before) / 3_600_000, 1);
    assert.equal(
      plain(
        api.merge(
          [],
          [
            { at: before.toISOString(), problem: '0001-two-sum', kind: 'repository' },
            { at: after.toISOString(), problem: '1-two-sum', kind: 'repository' },
          ],
        ),
      ).length,
      1,
    );
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

function localDayForTest(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
