import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../src/js/credential-manager.js', import.meta.url), 'utf8');
const context = vm.createContext({ AbortSignal, Headers, URL, URLSearchParams });
vm.runInContext(source, context);
const api = context.LeetoGitCredentialManager;

function fixture({ initial = {}, request, time = Date.now() } = {}) {
  const data = { ...initial };
  let clock = time;
  const storage = {
    async get(keys) {
      const requested = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(requested.map(key => [key, data[key]]));
    },
    async set(values) {
      Object.assign(data, values);
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) delete data[key];
    },
  };
  let id = 0;
  const manager = api.create({
    storage,
    clientId: 'public-client-id',
    accessRestrictionReady: Promise.resolve(true),
    now: () => clock,
    uuid: () => `uuid-${++id}`,
    request: request || (async () => response({ ok: true })),
  });
  return {
    data,
    manager,
    storage,
    setTime: value => (clock = value),
  };
}

const response = (body, status = 200, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: name => headers[name.toLowerCase()] ?? null },
  json: async () => body,
});
const tokens = (overrides = {}) => ({
  access_token: 'access-secret-1',
  token_type: 'bearer',
  expires_in: 3600,
  refresh_token: 'refresh-secret-1',
  refresh_token_expires_in: 86400,
  ...overrides,
});
const connection = generation => ({
  leethub_hook: 'owner/repo',
  leethub_username: 'owner',
  leethub_user_id: 123,
  leetogit_auth_attempt: generation,
  mode_type: 'commit',
});

async function connect(f, auth = tokens(), generation = 'connection-1') {
  await f.manager.saveAuthentication({
    response: auth,
    accountLogin: 'owner',
    accountId: 123,
    connectionGeneration: generation,
    connectionState: connection(generation),
  });
}

test('legacy access token migrates to restricted versioned storage and is removed from identity output', async () => {
  const f = fixture({
    initial: {
      leethub_token: 'legacy-access-secret',
      leethub_username: 'owner',
      leethub_user_id: 123,
      leetogit_auth_attempt: 'legacy-generation',
    },
  });
  await f.manager.ready();
  const identity = await f.manager.getIdentity();
  assert.equal(identity.connected, true);
  assert.equal(identity.accountId, 123);
  assert.equal(identity.connectionGeneration, 'legacy-generation');
  assert.equal(Object.hasOwn(identity, 'accessToken'), false);
  assert.equal(f.data.leetogit_credentials_v1.accessToken, 'legacy-access-secret');
  assert.equal(Object.hasOwn(f.data, 'leethub_token'), false);
});

test('storage access restriction failure prevents credential use', async () => {
  const f = fixture({
    initial: { leethub_token: 'legacy-access-secret' },
  });
  const manager = api.create({
    storage: f.storage,
    accessRestrictionReady: Promise.resolve(false),
    clientId: 'public-client-id',
  });
  await assert.rejects(manager.ready(), { code: 'GITHUB_CREDENTIAL_STORAGE_UNAVAILABLE' });
  assert.equal(f.data.leethub_token, undefined);
  assert.equal(f.data.leetogit_credentials_v1, undefined);
});

test('authorization saves token material only in the credential record', async () => {
  const f = fixture();
  await connect(f);
  const identity = await f.manager.getIdentity();
  assert.equal(identity.accountLogin, 'owner');
  assert.equal(identity.connected, true);
  assert.equal(JSON.stringify(identity).includes('access-secret'), false);
  assert.equal(JSON.stringify(connection('connection-1')).includes('secret'), false);
  assert.equal(f.data.leetogit_credentials_v1.accessToken, 'access-secret-1');
  assert.equal(f.data.leethub_token, undefined);
});

test('concurrent requests share one refresh and preserve connection identity during token rotation', async () => {
  let refreshRequests = 0;
  const f = fixture({
    time: 1_000_000,
    request: async (url, options) => {
      if (url.includes('/oauth/access_token')) {
        refreshRequests++;
        return response(
          tokens({
            access_token: 'access-secret-2',
            refresh_token: 'refresh-secret-2',
          }),
        );
      }
      assert.equal(options.headers.get('Authorization'), 'Bearer access-secret-2');
      return response({ ok: true });
    },
  });
  await connect(
    f,
    tokens({ expires_in: 10, refresh_token_expires_in: 86400 }),
    'stable-connection',
  );
  const [first, second] = await Promise.all([
    f.manager.authorizedFetch('https://api.github.com/user', {}, 'stable-connection'),
    f.manager.authorizedFetch('https://api.github.com/user', {}, 'stable-connection'),
  ]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(refreshRequests, 1);
  const identity = await f.manager.getIdentity();
  assert.equal(identity.connectionGeneration, 'stable-connection');
  assert.equal(f.data.leetogit_credentials_v1.accessToken, 'access-secret-2');
  assert.equal(f.data.leetogit_credentials_v1.refreshToken, 'refresh-secret-2');
});

test('401 retries once with a renewed token and never returns it to the caller', async () => {
  let apiRequests = 0;
  const f = fixture({
    request: async (url, options) => {
      if (url.includes('/oauth/access_token')) {
        return response(
          tokens({
            access_token: 'access-secret-2',
            refresh_token: 'refresh-secret-2',
          }),
        );
      }
      apiRequests++;
      if (apiRequests === 1) return response({}, 401);
      assert.equal(options.headers.get('Authorization'), 'Bearer access-secret-2');
      return response({ login: 'owner' });
    },
  });
  await connect(f);
  const result = await f.manager.authorizedFetch('https://api.github.com/user');
  assert.equal(result.status, 200);
  assert.equal(apiRequests, 2);
  assert.equal(JSON.stringify(await f.manager.getIdentity()).includes('access-secret'), false);
});

test('an account disconnect during renewal prevents stale credentials from being restored', async () => {
  let releaseRefresh;
  let refreshStarted;
  const started = new Promise(resolve => (refreshStarted = resolve));
  const f = fixture({
    time: 1_000_000,
    request: async url => {
      if (url.includes('/oauth/access_token')) {
        refreshStarted();
        await new Promise(resolve => (releaseRefresh = resolve));
        return response(
          tokens({
            access_token: 'stale-access-secret',
            refresh_token: 'stale-refresh-secret',
          }),
        );
      }
      return response({});
    },
  });
  await connect(f, tokens({ expires_in: 10, refresh_token_expires_in: 86400 }), 'old-connection');
  const pending = f.manager.authorizedFetch('https://api.github.com/user', {}, 'old-connection');
  await started;
  await f.manager.disconnect({ leetogit_auth_attempt: 'disconnected-generation' });
  releaseRefresh();
  await assert.rejects(pending, { code: 'GITHUB_CONNECTION_CHANGED' });
  assert.equal(f.data.leetogit_credentials_v1, undefined);
  assert.equal((await f.manager.getIdentity()).connected, false);
});

test('ambiguous renewal is not replayed after its outcome cannot be confirmed', async () => {
  let renewalRequests = 0;
  const f = fixture({
    time: 1_000_000,
    request: async url => {
      if (url.includes('/oauth/access_token')) {
        renewalRequests++;
        throw Error('network unavailable');
      }
      return response({});
    },
  });
  await connect(
    f,
    tokens({ expires_in: 1, refresh_token_expires_in: 86400 }),
    'connection-uncertain',
  );
  f.setTime(1_002_000);
  await assert.rejects(
    f.manager.authorizedFetch('https://api.github.com/user', {}, 'connection-uncertain'),
    { code: 'GITHUB_RENEWAL_UNCERTAIN' },
  );
  await assert.rejects(
    f.manager.authorizedFetch('https://api.github.com/user', {}, 'connection-uncertain'),
    { code: 'GITHUB_RECONNECT_REQUIRED' },
  );
  assert.equal(renewalRequests, 1);
  assert.equal((await f.manager.getIdentity()).status, 'reconnect_required');
});

test('an interrupted persisted refresh becomes uncertain after worker restart', async () => {
  const f = fixture();
  await connect(f);
  const record = f.data.leetogit_credentials_v1;
  f.data.leetogit_credentials_v1 = {
    ...record,
    renewalState: 'refreshing',
    refreshAttemptId: 'interrupted-attempt',
    refreshStartedAt: Date.now(),
  };
  const restarted = api.create({
    storage: f.storage,
    accessRestrictionReady: Promise.resolve(true),
    clientId: 'public-client-id',
  });
  await restarted.ready();
  assert.equal((await restarted.getIdentity()).status, 'reconnect_required');
});
