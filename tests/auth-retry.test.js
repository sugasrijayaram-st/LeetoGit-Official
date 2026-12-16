import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const read = name => fs.readFileSync(new URL('../src/js/' + name, import.meta.url), 'utf8');
const background = read('background.js');
const auth = read('device-auth.js');
function fixture(lease) {
  const state = {
    leetogit_auth_attempt: 'generation',
    leetogit_auth_transaction: 'attempt',
    leethub_hook: 'owner/old',
  };
  const tabs = [{ id: 1 }];
  const held = { leetogit_sync_lease_v1: lease };
  const local = {
    get: async () => ({ ...state }),
    set: async values => Object.assign(state, values),
  };
  const session = { get: async () => ({ ...held }), remove: async key => delete held[key] };
  const c = vm.createContext({
    Date,
    URL,
    AbortSignal,
    crypto: { randomUUID: () => 'new-attempt' },
    fetch: async url => ({
      ok: true,
      status: 200,
      json: async () =>
        new URL(url).pathname === '/user'
          ? { login: 'owner', id: 123 }
          : {
              full_name: 'owner/new',
              permissions: { push: true },
              archived: false,
              disabled: false,
            },
    }),
    LeetoGitAuthorizedRepositories: {
      listWithRequest: async request => [await (await request('/repos/owner/new')).json()],
    },
    chrome: { storage: { local } },
  });
  c.credentialManager = {
    ready: async () => {},
    saveAuthentication: async ({ connectionState }) => Object.assign(state, connectionState),
  };
  c.authenticationUser = async () => ({ login: 'owner', id: 123 });
  c.authenticationRepositories = async () => [{ full_name: 'owner/new' }];
  c.temporaryGitHubRequest = async () => ({
    full_name: 'owner/new',
    permissions: { push: true },
    archived: false,
    disabled: false,
  });
  c.notifyContentConnectionChanged = async () => {};
  vm.runInContext(read('repository-switch.js'), c);
  vm.runInContext(read('sync-coordinator.js'), c);
  c.syncCoordinator = c.LeetoGitSyncCoordinator.create({
    local,
    session,
    tabs: { query: async () => tabs },
    extensionId: 'test-id',
  });
  vm.runInContext(
    background.slice(
      background.indexOf('async function beginAuthenticationAttempt()'),
      background.indexOf(
        'chrome.runtime.onMessage.addListener(',
        background.indexOf('async function finishAuthenticationAttempt'),
      ),
    ),
    c,
  );
  return { c, state, held };
}
test('idle open LeetCode tabs allow auth before requesting device code', async () => {
  const { c, state } = fixture(null);
  assert.equal((await c.beginAuthenticationAttempt()).ok, true);
  assert.equal(state.leetogit_auth_transaction, 'new-attempt');
});
test('active submission blocks auth before requesting device code', async () => {
  const { c, state } = fixture({ id: 'lease', tabId: 1, documentId: 'document' });
  await assert.rejects(c.beginAuthenticationAttempt(), { code: 'LEETOGIT_SYNC_BUSY' });
  assert.equal(state.leetogit_auth_transaction, 'attempt');
});
test('blocked finalization retains attempt and succeeds after upload completes', async () => {
  const { c, state, held } = fixture({ id: 'lease', tabId: 1, documentId: 'document' });
  const request = {
    attempt: 'attempt',
    auth: {
      access_token: 'mock',
      token_type: 'bearer',
      expires_in: 3600,
      refresh_token: 'refresh',
      refresh_token_expires_in: 86400,
    },
    username: 'owner',
    userId: 123,
    repository: 'owner/new',
  };
  await assert.rejects(c.finishAuthenticationAttempt(request), { code: 'LEETOGIT_SYNC_BUSY' });
  assert.equal(state.leethub_hook, 'owner/old');
  assert.equal(state.leetogit_auth_transaction, 'attempt');
  delete held.leetogit_sync_lease_v1;
  assert.equal((await c.finishAuthenticationAttempt(request)).ok, true);
  assert.equal(state.leethub_hook, 'owner/new');
});
test('repository selection retries blocked finalization without requesting another code', async () => {
  const statuses = [];
  let choices = 0,
    finishes = 0;
  const c = vm.createContext({
    Date,
    auth: { access_token: 'mock' },
    user: { login: 'owner' },
    transaction: { attempt: 'attempt' },
    expiresAt: Date.now() + 60000,
    signal: { aborted: false, throwIfAborted() {} },
    statusText: {},
    LeetoGitFeedback: {
      show: (node, message) => {
        node.textContent = message;
      },
    },
    chooseRepository: async (a, u, message) => {
      choices++;
      statuses.push(message);
      return 'owner/new';
    },
    LeetoGitRepositorySwitch: { valid: () => true },
    githubRequest: async action =>
      action === 'leetogitAuthRepositories'
        ? { repositories: [{ full_name: 'owner/new' }] }
        : { full_name: 'owner/new', permissions: { push: true } },
    chrome: {
      runtime: {
        sendMessage: async () =>
          ++finishes === 1 ? { ok: false, code: 'LEETOGIT_SYNC_BUSY' } : { ok: true },
      },
    },
  });
  const block = auth.slice(
    auth.indexOf("    let retryMessage = '';"),
    auth.indexOf('    panel.hidden = true;', auth.indexOf("    let retryMessage = '';")),
  );
  await vm.runInContext('(async()=>{' + block + '})()', c);
  assert.equal(choices, 2);
  assert.equal(finishes, 2);
  assert.match(statuses[1], /No new code is needed/);
});
