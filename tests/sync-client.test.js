import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const read = f => fs.readFileSync(new URL('../src/js/' + f, import.meta.url), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  const state = {
    leethub_hook: 'owner/old',
    leethub_token: 'mock',
    mode_type: 'commit',
    leetogit_auth_attempt: 'g1',
  };
  const messages = [];
  const leaseMessages = () =>
    messages.filter(message =>
      ['leetogitAcquireSync', 'leetogitReleaseSync'].includes(message.action),
    );
  let connectionListener,
    fail = false;
  const connection = () => ({
    connected: Boolean(state.leethub_token),
    leethub_hook: state.leethub_hook,
    mode_type: state.mode_type,
    leetogit_auth_attempt: state.leetogit_auth_attempt,
    leetogit_sync_enabled: state.leetogit_sync_enabled,
  });
  const c = vm.createContext({
    console,
    chrome: {
      storage: {
        onChanged: { addListener() {} },
        local: { get: async () => ({ ...state }) },
      },
      runtime: {
        onMessage: { addListener: f => (connectionListener = f) },
        sendMessage: async m => {
          messages.push(m);
          if (m.action === 'leetogitGetContentConnection') {
            return { ok: true, result: connection() };
          }
          if (fail) return { ok: false, error: 'busy' };
          return m.action === 'leetogitAcquireSync' ? { ok: true, lease: 'lease' } : { ok: true };
        },
      },
    },
  });
  vm.runInContext(read('sync-client.js'), c);
  return {
    api: c.LeetoGitSyncClient,
    state,
    messages,
    leaseMessages,
    change: patch => {
      Object.assign(state, patch);
      connectionListener({
        action: 'leetogitConnectionSnapshot',
        snapshot: connection(),
      });
    },
    fail: v => (fail = v),
  };
}
test('existing tabs refresh connection snapshot and reject a changed generation during a workflow', async () => {
  const f = fixture();
  await flush();
  const old = f.api.snapshot();
  assert.equal(old.repo, 'owner/old');
  const lease = await f.api.reserve(old);
  await f.api.assertCurrent();
  f.change({ leethub_hook: 'owner/new', leetogit_auth_attempt: 'g2' });
  await assert.rejects(f.api.assertCurrent(), /connection changed/);
  await flush();
  assert.equal(f.api.snapshot().repo, 'owner/new');
  await lease.release();
  assert.throws(() => f.api.verify(f.state), /reservation/);
  assert.equal(f.leaseMessages()[0].repo, 'owner/old');
});
test('paused automatic sync is skipped; manual sync can reserve', async () => {
  const f = fixture();
  await flush();
  f.change({ leetogit_sync_enabled: false });
  await flush();
  assert.equal(f.api.snapshot(), null);
  assert.equal(await f.api.reserve(f.api.snapshot()), null);
  assert.equal(f.leaseMessages().length, 0);
  assert.ok(await f.api.reserve(f.api.snapshot(false)));
});
test('unavailable snapshot and rejected reservation fail closed', async () => {
  const f = fixture();
  await assert.rejects(f.api.reserve(f.api.snapshot()), /refreshing/);
  await flush();
  f.fail(true);
  await assert.rejects(f.api.reserve(f.api.snapshot()), /busy/);
  assert.throws(() => f.api.verify(f.state), /reservation/);
});
test('release is idempotent and old snapshot stays pinned after connection refresh', async () => {
  const f = fixture();
  await flush();
  const expected = f.api.snapshot();
  f.change({ leethub_hook: 'owner/new', leetogit_auth_attempt: 'g2' });
  await flush();
  const lease = await f.api.reserve(expected);
  assert.equal(f.leaseMessages()[0].repo, 'owner/old');
  assert.equal(f.leaseMessages()[0].generation, 'g1');
  await lease.release();
  await lease.release();
  assert.equal(f.leaseMessages().length, 2);
});
const code = read('leetcode.js');
const listenerSource = code.slice(
  code.indexOf('LeetCodeV2.prototype.injectAndListen ='),
  code.indexOf('// Automatic synchronization guard'),
);
function eventFixture(reserve) {
  const handlers = new Map(),
    calls = [],
    warnings = [];
  const context = vm.createContext({
    LeetCodeV2: function () {},
    window: { addEventListener: (name, fn) => handlers.set(name, fn) },
    LeetoGitSyncClient: { snapshot: () => ({ repo: 'owner/old', generation: 'g1' }), reserve },
    showLeetoGitAdmissionWarning: (_lc, e) => warnings.push(e.message),
  });
  vm.runInContext(listenerSource, context);
  const lc = new context.LeetCodeV2();
  lc.processSubmission = async (id, lease) => calls.push({ id, lease });
  lc.handleSolutionPost = async (...args) => calls.push(args);
  lc.injectAndListen();
  return {
    calls,
    warnings,
    window: context.window,
    event: (name, detail) => handlers.get(name)({ detail }),
  };
}
test('request correlation hands off the original lease before native completion cleanup', async () => {
  let releases = 0;
  const lease = { release: async () => releases++ };
  const f = eventFixture(async () => lease);
  f.event('leetogitSubmissionStarted', { requestId: 1 });
  const result = f.event('leetHubSubmissionId', { requestId: 1, submissionId: 55 });
  f.event('leetogitSubmissionFinished', { requestId: 1 });
  await result;
  await flush();
  assert.equal(f.calls[0].lease, lease);
  assert.equal(f.calls[0].id, 55);
  assert.equal(releases, 0);
});
test('missing ID or native failure releases reservation without processing', async () => {
  let releases = 0;
  const f = eventFixture(async () => ({ release: async () => releases++ }));
  f.event('leetogitSubmissionStarted', { requestId: 1 });
  f.event('leetogitSubmissionFinished', { requestId: 1 });
  await flush();
  assert.equal(releases, 1);
  assert.equal(f.calls.length, 0);
});
test('concurrent result cannot overwrite admitted submission ID or redirect an unreserved request', async () => {
  let attempts = 0;
  const lease = { release: async () => {} };
  const f = eventFixture(async () => {
    if (++attempts === 1) return lease;
    throw Error('busy');
  });
  f.event('leetogitSubmissionStarted', { requestId: 1 });
  f.event('leetogitSubmissionStarted', { requestId: 2 });
  await f.event('leetHubSubmissionId', { requestId: 2, submissionId: 56 });
  await f.event('leetHubSubmissionId', { requestId: 1, submissionId: 55 });
  await f.event('leetHubSubmissionId', { requestId: 3, submissionId: 57 });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].id, 55);
  assert.equal(f.window.leethubLastSubmissionId, 57);
  assert.equal(f.warnings.length, 2);
});
