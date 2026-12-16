import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
const read = name => fs.readFileSync(new URL('../src/js/' + name, import.meta.url), 'utf8');
const source = read('background.js');
const key = 'leetogit_sync_lease_v1';
const dashboard = { id: 'ext', url: 'chrome-extension://ext/src/html/dashboard.html' };
const auth = { id: 'ext', url: 'chrome-extension://ext/src/html/device-auth.html' };
const owner = (id = 1, doc = 'document-' + id) => ({
  id: 'ext',
  tab: { id },
  frameId: 0,
  documentId: doc,
  documentLifecycle: 'active',
  url: 'https://leetcode.com/problems/two-sum/',
  origin: 'https://leetcode.com',
});
const acquire = (repo = 'owner/old', generation = 'g1') => ({
  action: 'leetogitAcquireSync',
  repo,
  generation,
});
const release = lease => ({ action: 'leetogitReleaseSync', lease });
const change = { action: 'leetogitSwitchRepository', repository: 'owner/new' };
function store(data) {
  return {
    get: async keys =>
      Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(k => [k, data[k]])),
    set: async values => Object.assign(data, structuredClone(values)),
    remove: async k => delete data[k],
  };
}
function fixture() {
  const state = {
    leethub_token: 'test-token',
    leethub_hook: 'owner/old',
    mode_type: 'commit',
    leetogit_auth_attempt: 'g1',
  };
  const held = {},
    open = [{ id: 1 }, { id: 2 }];
  let checks = 0,
    wait,
    fail = false,
    sessionFail = false;
  const local = store(state),
    session = store(held);
  const get = session.get;
  session.get = async k => {
    if (sessionFail) throw Error('Storage unavailable');
    return get(k);
  };
  const fetch = async url => {
    const path = new URL(url).pathname;
    checks++;
    if (wait) await wait;
    if (fail) return { ok: false, status: 503 };
    const body =
      path === '/user/installations'
        ? { installations: [{ id: 1, permissions: { contents: 'write' } }] }
        : path === '/user/installations/1/repositories'
          ? { repositories: [{ full_name: 'owner/new', permissions: { push: true } }] }
          : { full_name: 'owner/new', permissions: { push: true }, default_branch: 'main' };
    return { ok: true, json: async () => body };
  };
  function boot() {
    const handlers = [];
    const context = vm.createContext({
      URL,
      Date,
      AbortSignal,
      crypto: { randomUUID },
      fetch,
      console,
      chrome: {
        storage: {
          local: { ...local, setAccessLevel: async () => {} },
          session,
          sync: { remove: async () => {} },
        },
        tabs: {
          query: async () => open,
          sendMessage: async () => {},
        },
        runtime: {
          id: 'ext',
          getURL: p => 'chrome-extension://ext/' + p,
          onMessage: { addListener: fn => handlers.push(fn) },
          onStartup: { addListener() {} },
          onInstalled: { addListener() {} },
        },
      },
    });
    context.LeetoGitCredentialManager = {
      create: () => ({
        ready: async () => {},
        getIdentity: async () => ({
          connected: Boolean(state.leethub_token),
          connectionGeneration: state.leetogit_auth_attempt,
          accountLogin: 'owner',
          accountId: 123,
        }),
        getAccessToken: async ({ expectedConnectionGeneration } = {}) => {
          if (expectedConnectionGeneration !== state.leetogit_auth_attempt) {
            throw Error('GitHub connection changed.');
          }
          if (
            !state.leethub_token ||
            (state.leetogit_token_expires_at != null &&
              state.leetogit_token_expires_at <= Date.now())
          ) {
            throw Error('GitHub authorization must be renewed. Reconnect GitHub to continue.');
          }
          return {
            accessToken: state.leethub_token,
            connectionGeneration: state.leetogit_auth_attempt,
          };
        },
        authorizedFetch: (url, options) => fetch(url, options),
        changeConnection: async (generation, values) => {
          Object.assign(state, values, { leetogit_auth_attempt: generation });
        },
        disconnect: async values => Object.assign(state, values),
      }),
    };
    context.importScripts = (...files) =>
      files
        .filter(f => f !== 'credential-manager.js')
        .forEach(f => vm.runInContext(read(f), context));
    vm.runInContext(source, context);
    return (request, sender = dashboard) =>
      new Promise(resolve => {
        const responses = handlers.map(fn => fn(request, sender, resolve));
        assert.equal(responses.filter(v => v === true).length, 1);
      });
  }
  let dispatch = boot();
  return {
    state,
    held,
    open,
    get checks() {
      return checks;
    },
    send: (...args) => dispatch(...args),
    restart: () => (dispatch = boot()),
    setWait: p => (wait = p),
    setFail: v => (fail = v),
    setSessionFail: v => (sessionFail = v),
  };
}
test('idle tabs do not prevent an authorized repository switch', async () => {
  const f = fixture();
  const r = await f.send(change);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(f.state.leethub_hook, 'owner/new');
  assert.notEqual(f.state.leetogit_auth_attempt, 'g1');
  assert.equal(f.open.length, 2);
});
test('one global reservation blocks concurrent submissions, switching, disconnect and auth', async () => {
  const f = fixture();
  const [a, b] = await Promise.all([f.send(acquire(), owner()), f.send(acquire(), owner(2))]);
  assert.equal(a.ok, true);
  assert.equal(b.ok, false);
  assert.equal(b.code, 'LEETOGIT_SYNC_BUSY');
  for (const [msg, sender] of [
    [change, dashboard],
    [{ action: 'leetogitDisconnectGitHub' }, dashboard],
    [{ action: 'leetogitBeginAuth' }, auth],
  ])
    assert.equal((await f.send(msg, sender)).ok, false);
  assert.equal(f.checks, 0);
  assert.equal(f.state.leethub_hook, 'owner/old');
  assert.equal((await f.send(release(a.lease), owner())).ok, true);
  assert.equal((await f.send(change)).ok, true);
});
test('switch and admission are serialized: a queued old-generation request never binds to new destination', async () => {
  const f = fixture();
  let resume;
  f.setWait(new Promise(r => (resume = r)));
  const switching = f.send(change);
  const waiting = f.send(acquire(), owner());
  resume();
  assert.equal((await switching).ok, true);
  assert.equal((await waiting).ok, false);
  assert.equal(f.held[key], undefined);
  assert.equal(
    (await f.send(acquire('owner/new', f.state.leetogit_auth_attempt), owner())).ok,
    true,
  );
});
test('same-repository stale generation is rejected', async () => {
  const f = fixture();
  f.state.leetogit_auth_attempt = 'g2';
  assert.equal((await f.send(acquire(), owner())).ok, false);
  assert.equal(f.held[key], undefined);
});
test('service worker restart retains active document reservation', async () => {
  const f = fixture();
  const a = await f.send(acquire(), owner());
  f.restart();
  assert.equal((await f.send(change)).ok, false);
  assert.equal((await f.send(release(a.lease), owner())).ok, true);
  assert.equal((await f.send(change)).ok, true);
});
test('closed owner tab recovers reservation without closing other tabs', async () => {
  const f = fixture();
  await f.send(acquire(), owner());
  f.open.shift();
  f.restart();
  assert.equal((await f.send(change)).ok, true);
  assert.equal(f.open.length, 1);
});
test('different document in the same tab cannot release a reservation', async () => {
  const f = fixture();
  const a = await f.send(acquire(), owner());
  assert.equal((await f.send(release(a.lease), owner(1, 'other'))).ok, false);
  assert.equal((await f.send(release(a.lease), owner(2))).ok, false);
  assert.equal((await f.send(release('wrong-id'), owner())).ok, false);
  assert.equal((await f.send(change)).ok, false);
});
test('forged, embedded, inactive and unrelated sender cannot acquire', async () => {
  const f = fixture();
  for (const sender of [
    { ...owner(), id: 'other' },
    { ...owner(), frameId: 1 },
    { ...owner(), documentId: undefined },
    { ...owner(), documentLifecycle: 'cached' },
    { ...owner(), url: 'https://leetcode.com.evil.test/problems/two-sum/' },
    { ...owner(), url: 'http://leetcode.com/problems/two-sum/' },
    { ...owner(), origin: 'https://evil.test' },
    { ...dashboard },
  ])
    assert.equal((await f.send(acquire(), sender)).ok, false);
  assert.equal(f.held[key], undefined);
});
test('expired credentials cannot acquire a reservation', async () => {
  const f = fixture();
  f.state.leetogit_token_expires_at = Date.now() - 1;
  const r = await f.send(acquire(), owner());
  assert.equal(r.ok, false);
  assert.match(r.error, /renewed/);
  assert.equal(f.held[key], undefined);
});
test('failed repository verification preserves connection and permits next submission', async () => {
  const f = fixture();
  f.setFail(true);
  assert.equal((await f.send(change)).ok, false);
  assert.equal(f.state.leethub_hook, 'owner/old');
  assert.equal(f.state.leetogit_auth_attempt, 'g1');
  assert.equal((await f.send(acquire(), owner())).ok, true);
});
test('session storage failure blocks both mutation and admission', async () => {
  const f = fixture();
  f.setSessionFail(true);
  assert.equal((await f.send(change)).ok, false);
  assert.equal((await f.send(acquire(), owner())).ok, false);
  assert.equal(f.checks, 0);
  assert.equal(f.state.leethub_hook, 'owner/old');
});
test('background file dispatcher cannot bypass an active lease', async () => {
  const f = fixture();
  await f.send(acquire(), owner());
  const r = await f.send(
    {
      action: 'leetogitGitHubOperation',
      connection: { repo: 'owner/old', generation: 'g1' },
      request: { operation: 'readFile', path: ['0001-two-sum', 'README.md'] },
    },
    owner(2),
  );
  assert.equal(r.ok, false);
  assert.equal(f.checks, 0);
});
