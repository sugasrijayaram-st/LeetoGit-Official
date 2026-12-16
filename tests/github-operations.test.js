import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../src/js/github-operations.js', import.meta.url), 'utf8');
const context = vm.createContext({ atob, AbortSignal, URLSearchParams });
vm.runInContext(source, context);

function fixture(response, overrides = {}) {
  const requests = [];
  const state = {
    leethub_token: 'mock-token',
    leethub_hook: 'mock-owner/repo',
    mode_type: 'commit',
    leetogit_token_expires_at: Date.now() + 60000,
    leetogit_auth_attempt: 'generation-1',
    ...overrides,
  };
  const request = async (url, options) => {
    requests.push({ url, options });
    if (response instanceof Error) throw response;
    return response;
  };
  const credentialManager = {
    getIdentity: async () => ({
      connected: typeof state.leethub_token === 'string' && Boolean(state.leethub_token),
      connectionGeneration: state.leetogit_auth_attempt,
    }),
    authorizedFetch: async (url, options, expectedGeneration) => {
      if (expectedGeneration !== state.leetogit_auth_attempt) {
        throw Error('GitHub connection changed. Retry the operation.');
      }
      if (
        !state.leethub_token ||
        (state.leetogit_token_expires_at != null && state.leetogit_token_expires_at <= Date.now())
      ) {
        throw Error('GitHub authorization must be renewed. Reconnect GitHub to continue.');
      }
      return request(url, {
        ...options,
        headers: { ...options.headers, Authorization: `Bearer ${state.leethub_token}` },
        credentials: 'omit',
        redirect: 'error',
      });
    },
  };
  const api = context.LeetoGitGitHubOperations.create({
    readConnection: async keys => Object.fromEntries(keys.map(key => [key, state[key]])),
    credentialManager,
    request,
  });
  return { state, requests, open: api.open };
}
const json = (body, status = 200) => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => body,
});
const path = ['0001-two-sum', 'solution.js'];
const file = { type: 'file', sha: 'remote-sha', encoding: 'base64', content: 'Y29kZQ==' };
const payload = { content: 'Y29kZQ==', message: 'Test', sha: 'remote-sha' };

test('file read uses fixed repository and protected request options', async () => {
  const f = fixture(json(file));
  const session = await f.open();
  assert.equal((await session.getFile(path)).sha, 'remote-sha');
  assert.equal(
    f.requests[0].url,
    'https://api.github.com/repos/mock-owner/repo/contents/0001-two-sum/solution.js',
  );
  assert.equal(f.requests[0].options.headers.Authorization, 'Bearer mock-token');
  assert.equal(f.requests[0].options.redirect, 'error');
  assert.equal(f.requests[0].options.credentials, 'omit');
  assert.equal(Object.hasOwn(session, 'token'), false);
});

test('404 read returns null without making a write', async () => {
  const f = fixture(json({}, 404));
  assert.equal(await (await f.open()).getFile(path), null);
  assert.equal(f.requests.length, 1);
});

for (const status of [401, 403, 429, 503]) {
  test(`read rejects HTTP ${status}`, async () => {
    const f = fixture(json({}, status));
    await assert.rejects((await f.open()).getFile(path), e => e.message === String(status));
    assert.equal(f.requests.length, 1);
  });
}

test('malformed remote file is rejected', async () => {
  const f = fixture(json({ ...file, content: '!!!' }));
  await assert.rejects((await f.open()).getFile(path), /could not be verified/);
});

test('network error propagates', async () => {
  const f = fixture(Error('Network failure'));
  await assert.rejects((await f.open()).getFile(path), /Network failure/);
});

test('write sends only expected payload and returns confirmed SHA', async () => {
  const f = fixture(json({ content: { sha: 'new-sha' } }, 201));
  assert.equal((await (await f.open()).putFile(path, payload)).sha, 'new-sha');
  assert.equal(f.requests[0].options.method, 'PUT');
  assert.deepEqual(JSON.parse(f.requests[0].options.body), payload);
});

test('write conflict propagates', async () => {
  const f = fixture(json({}, 409));
  await assert.rejects((await f.open()).putFile(path, payload), e => e.message === '409');
});

test('unconfirmed write does not report success', async () => {
  const f = fixture(json({}, 201));
  await assert.rejects((await f.open()).putFile(path, payload), /could not be verified/);
});

test('invalid paths and payloads never reach GitHub', async () => {
  const f = fixture(json(file));
  const session = await f.open();
  for (const bad of [[], ['..', 'file'], ['a/b'], ['a\\b'], [''], ['https://evil.test']]) {
    await assert.rejects(session.getFile(bad), /Invalid repository file path/);
  }
  await assert.rejects(
    session.putFile(path, { ...payload, content: '!!!' }),
    /Invalid repository write payload/,
  );
  assert.equal(f.requests.length, 0);
});

test('expired or missing credentials prevent all requests', async () => {
  for (const overrides of [{ leetogit_token_expires_at: 1 }, { leethub_token: null }]) {
    const f = fixture(json(file), overrides);
    await assert.rejects(async () => (await f.open()).getFile(path));
    assert.equal(f.requests.length, 0);
  }
});

test('repository and generation changes invalidate a previously opened session', async () => {
  for (const [key, value] of Object.entries({
    leethub_hook: 'owner/other',
    leetogit_auth_attempt: 'generation-2',
  })) {
    const f = fixture(json(file));
    const session = await f.open();
    f.state[key] = value;
    await assert.rejects(session.putFile(path, payload), /connection changed/);
    assert.equal(f.requests.length, 0);
  }
});

test('rotated access tokens do not invalidate an opened repository session', async () => {
  const f = fixture(json(file));
  const session = await f.open();
  f.state.leethub_token = 'rotated-token';
  assert.equal((await session.getFile(path)).sha, 'remote-sha');
  assert.equal(f.requests[0].options.headers.Authorization, 'Bearer rotated-token');
});

test('commit history uses encoded path and fixed query size', async () => {
  const f = fixture(json([{ commit: { message: 'Test commit' } }]));
  const messages = await (await f.open()).getCommitMessages(['folder & more']);
  assert.equal(messages[0], 'Test commit');
  const url = new URL(f.requests[0].url);
  assert.equal(url.pathname, '/repos/mock-owner/repo/commits');
  assert.equal(url.searchParams.get('path'), 'folder & more');
  assert.equal(url.searchParams.get('per_page'), '10');
});

test('legacy connection without expiry remains compatible', async () => {
  const f = fixture(json(file), { leetogit_token_expires_at: undefined });
  assert.equal((await (await f.open()).getFile(path)).sha, 'remote-sha');
});

test('invalid repository or mode prevents all requests', async () => {
  for (const overrides of [
    { leethub_hook: 'owner/..' },
    { leethub_hook: 'https://evil.test/repo' },
    { mode_type: null },
  ]) {
    const f = fixture(json(file), overrides);
    await assert.rejects(f.open(), /No valid GitHub repository/);
    assert.equal(f.requests.length, 0);
  }
});

test('connection change during response parsing invalidates the result', async () => {
  const f = fixture({
    status: 200,
    ok: true,
    json: async () => {
      f.state.leethub_hook = 'owner/new-repo';
      return file;
    },
  });
  await assert.rejects((await f.open()).getFile(path), /connection changed/);
  assert.equal(f.requests.length, 1);
});
