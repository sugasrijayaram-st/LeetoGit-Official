import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../src/js/dashboard.js', import.meta.url), 'utf8');
const section = source.slice(
  source.indexOf('  // Connection management actions'),
  source.indexOf('  let revision = 0;'),
);
const flush = () => new Promise(resolve => setImmediate(resolve));
const verified = {
  ok: true,
  username: 'owner',
  visibility: 'Public',
  branch: 'main',
  verifiedAt: '2026-01-01T00:00:00Z',
};
const repos = {
  ok: true,
  repositories: [
    { full_name: 'owner/current', private: false },
    { full_name: 'owner/next', private: true },
  ],
};
function fixture(respond = action => (action === 'leetogitVerifyConnection' ? verified : repos)) {
  let now = 0;
  const messages = [],
    storageListeners = [],
    nodes = new Map();
  function $(id) {
    if (!nodes.has(id))
      nodes.set(id, {
        value: '',
        textContent: '',
        options: [],
        disabled: false,
        handlers: {},
        addEventListener(name, fn) {
          this.handlers[name] = fn;
        },
        replaceChildren(...options) {
          this.options = options;
          this.value = options[0]?.value || '';
        },
        append(option) {
          this.options.push(option);
        },
      });
    return nodes.get(id);
  }
  const context = vm.createContext({
    $,
    text: (id, value, level = 'info', reveal = false) => {
      Object.assign($(id), { textContent: value, level, reveal });
    },
    Date: class extends Date {
      static now() {
        return now;
      }
    },
    document: { hidden: false },
    repositoryRefreshReady: true,
    currentPage: 'repos',
    Option: class {
      constructor(text, value) {
        this.text = text;
        this.value = value;
      }
    },
    chrome: {
      runtime: {
        sendMessage: async msg => {
          messages.push(msg.action);
          return respond(msg.action);
        },
      },
      storage: { onChanged: { addListener: fn => storageListeners.push(fn) } },
    },
  });
  vm.runInContext(
    section +
      '\nconnected=true; globalThis.api={maybeRefreshRepositories,refreshConnection,refreshRepositories, setConnected:v=>connected=v,setSwitching:v=>switching=v};',
    context,
  );
  return {
    context,
    $,
    messages,
    api: context.api,
    advance: n => {
      now += n;
    },
    change: changes => storageListeners.forEach(fn => fn(changes, 'local')),
  };
}

test('opening repository settings automatically verifies and lists without mutation messages', async () => {
  const f = fixture();
  f.api.maybeRefreshRepositories();
  await flush();
  assert.deepEqual(f.messages, ['leetogitVerifyConnection', 'leetogitListRepositories']);
  assert.equal(
    f.$('connection-repository-visibility').textContent,
    'Repository visibility: Public',
  );
  assert.equal(f.$('connection-default-branch').textContent, 'Default branch: main');
  assert.equal(f.$('authorized-repositories').options.length, 3);
  assert.equal(f.$('new-repository').value, '');
  assert.equal(f.$('disconnect-github').disabled, false);
});
test('hidden, unrelated, disconnected or switching pages do not auto-refresh', async () => {
  const f = fixture();
  f.context.currentPage = 'overview';
  f.api.maybeRefreshRepositories();
  f.context.currentPage = 'repos';
  f.context.document.hidden = true;
  f.api.maybeRefreshRepositories();
  f.context.document.hidden = false;
  f.api.setConnected(false);
  f.api.maybeRefreshRepositories();
  f.api.setConnected(true);
  f.api.setSwitching(true);
  f.api.maybeRefreshRepositories();
  await flush();
  assert.deepEqual(f.messages, []);
});
test('duplicate triggers are throttled, but manual fallback works', async () => {
  const f = fixture();
  f.api.maybeRefreshRepositories();
  f.api.maybeRefreshRepositories();
  await flush();
  f.advance(59_999);
  f.api.maybeRefreshRepositories();
  await flush();
  assert.equal(f.messages.length, 2);
  await f.api.refreshConnection();
  assert.equal(f.messages.length, 3);
  f.advance(1);
  f.api.maybeRefreshRepositories();
  await flush();
  assert.equal(f.messages.length, 5);
});
test('automatic and manual refresh preserve the selected repository and typed destination', async () => {
  const f = fixture();
  f.api.maybeRefreshRepositories();
  await flush();
  f.$('authorized-repositories').value = 'owner/next';
  f.$('new-repository').value = 'owner/typed-draft';
  f.advance(60_000);
  f.api.maybeRefreshRepositories();
  await flush();
  assert.equal(f.$('authorized-repositories').value, 'owner/next');
  assert.equal(f.$('new-repository').value, 'owner/typed-draft');
});
test('stale responses cannot overwrite a changed connection and new session is rechecked', async () => {
  let resolveVerify, resolveList;
  let checks = 0,
    lists = 0;
  const f = fixture(action =>
    action === 'leetogitVerifyConnection'
      ? ++checks === 1
        ? new Promise(r => (resolveVerify = r))
        : { ...verified, branch: 'new' }
      : ++lists === 1
        ? new Promise(r => (resolveList = r))
        : repos,
  );
  f.api.maybeRefreshRepositories();
  f.change({ leethub_hook: { newValue: 'owner/next' } });
  f.api.setConnected(true);
  f.api.maybeRefreshRepositories();
  assert.equal(f.messages.length, 2);
  resolveVerify(verified);
  resolveList(repos);
  await flush();
  assert.equal(f.messages.length, 4);
  assert.equal(f.$('connection-default-branch').textContent, 'Default branch: new');
});
test('failed checks stay actionable without automatic retry loop or disconnect', async () => {
  const f = fixture(() => ({ ok: false, error: 'HTTP 429' }));
  f.api.maybeRefreshRepositories();
  await flush();
  assert.match(f.$('connection-verification-status').textContent, /429/);
  assert.match(f.$('repository-list-status').textContent, /429/);
  assert.equal(f.$('refresh-repositories').disabled, false);
  assert.equal(f.$('refresh-connection').disabled, false);
  assert.deepEqual(f.messages, ['leetogitVerifyConnection', 'leetogitListRepositories']);
});
test('a slow refresh does not trigger an automatic polling loop when it completes', async () => {
  let release;
  const f = fixture(action =>
    action === 'leetogitVerifyConnection' ? new Promise(r => (release = r)) : repos,
  );
  f.api.maybeRefreshRepositories();
  f.advance(120_000);
  release(verified);
  await flush();
  assert.equal(f.messages.length, 2);
});

test('blocked repository switch keeps typed destination and reveals an actionable warning', async () => {
  const f = fixture(() => ({
    ok: false,
    error:
      'Finish uploads and close all LeetCode tabs before connecting or switching repositories.',
  }));
  f.$('new-repository').value = 'owner/next';
  await f.$('switch-form').handlers.submit({ preventDefault() {} });
  const status = f.$('switch-status');
  assert.equal(status.level, 'warning');
  assert.equal(status.reveal, true);
  assert.match(status.textContent, /close all LeetCode tabs/);
  assert.equal(f.$('new-repository').value, 'owner/next');
  assert.equal(f.$('switch-repository').disabled, false);
  assert.deepEqual(
    f.messages.filter(m => m === 'leetogitSwitchRepository'),
    ['leetogitSwitchRepository'],
  );
});
test('automatic refresh errors are visible but do not request focus', async () => {
  const f = fixture(() => ({ ok: false, error: 'HTTP 429' }));
  f.api.maybeRefreshRepositories();
  await flush();
  for (const id of ['connection-verification-status', 'repository-list-status']) {
    assert.equal(f.$(id).level, 'error');
    assert.equal(f.$(id).reveal, false);
  }
});

test('manual refresh errors request a popup while automatic failures stay nonblocking', async () => {
  const f = fixture(() => ({ ok: false, error: 'HTTP 503' }));
  f.api.maybeRefreshRepositories();
  await flush();
  await f.$('refresh-connection').handlers.click();
  await f.$('refresh-repositories').handlers.click();
  assert.equal(f.$('connection-verification-status').reveal, true);
  assert.equal(f.$('repository-list-status').reveal, true);
});
test('manual successful refresh requests toast but automatic success does not', async () => {
  const f = fixture();
  f.api.maybeRefreshRepositories();
  await flush();
  assert.equal(f.$('connection-verification-status').reveal, false);
  assert.equal(f.$('repository-list-status').reveal, false);
  await f.$('refresh-connection').handlers.click();
  await f.$('refresh-repositories').handlers.click();
  assert.equal(f.$('connection-verification-status').reveal, true);
  assert.equal(f.$('repository-list-status').reveal, true);
});
