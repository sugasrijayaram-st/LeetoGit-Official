import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../src/js/registry-view.js', import.meta.url), 'utf8');
const active = 'leetogit_registry_active';
const snapshot = (n, repo = 'owner/repo') => ({
  repo,
  branch: 'main',
  counts: { solved: n, easy: n, medium: 0, hard: 0 },
});
function fixture({ initial, fail = false, result = snapshot(11) } = {}) {
  const data = {
    leethub_token: 'token',
    leethub_hook: 'owner/repo',
    stats: { solved: 99 },
    [active]: initial,
  };
  const nodes = new Map();
  let listener,
    click,
    message,
    calls = 0;
  const button = {
    disabled: true,
    setAttribute() {},
    removeAttribute() {},
    addEventListener(_, fn) {
      click = fn;
    },
  };
  const document = {
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, {});
      return nodes.get(id);
    },
  };
  const chrome = {
    storage: {
      local: {
        async get(keys) {
          return Object.fromEntries(keys.map(k => [k, data[k]]));
        },
      },
      onChanged: {
        addListener(fn) {
          listener = fn;
        },
      },
    },
    runtime: {
      async sendMessage(request) {
        if (request.action === 'leetogitGetWorkspaceState') {
          return { ok: true, result: { leetogit_connection: { connected: true } } };
        }
        calls++;
        assert.equal(request.action, 'leetogitRefreshRegistry');
        if (fail) return { ok: false, error: 'offline' };
        data[active] = result;
        return { ok: true, registry: result };
      },
    },
  };
  const ctx = vm.createContext({ chrome, document });
  vm.runInContext(source, ctx);
  const view = ctx.LeetoGitRegistryView.create({
    button,
    status: text => {
      message = text;
    },
    document,
  });
  return {
    view,
    data,
    button,
    click: () => click(),
    change: changes => listener(changes, 'local'),
    count: () => nodes.get('p_solved').textContent,
    status: () => message,
    calls: () => calls,
  };
}
test('registry view refreshes automatically on open and ignores legacy counters', async () => {
  const f = fixture();
  assert.equal(f.count(), '—');
  await f.view.start();
  assert.equal(f.count(), '11');
  assert.equal(f.calls(), 1);
  assert.equal(f.button.disabled, false);
});
test('registry view preserves verified counts on failed refresh', async () => {
  const f = fixture({ initial: snapshot(9), fail: true });
  await f.view.start();
  assert.equal(f.count(), '9');
  assert.match(f.status(), /not refreshed/);
});
test('registry view does not display counts from a different repository', async () => {
  const f = fixture({ initial: snapshot(9, 'other/repo'), fail: true });
  await f.view.start();
  assert.equal(f.count(), '—');
});
test('registry view displays verified zero correctly', async () => {
  const f = fixture({ result: snapshot(0) });
  await f.view.start();
  assert.equal(f.count(), '0');
});
test('registry view updates on background snapshot changes, not legacy stats changes', async () => {
  const f = fixture();
  await f.view.start();
  f.data[active] = snapshot(12);
  f.change({ stats: {} });
  await new Promise(r => setImmediate(r));
  assert.equal(f.count(), '11');
  f.change({ [active]: {} });
  await new Promise(r => setImmediate(r));
  assert.equal(f.count(), '12');
  assert.match(f.status(), /12/);
});
test('registry view clears counts when repository changes', async () => {
  const f = fixture();
  await f.view.start();
  f.data.leethub_hook = 'owner/other';
  f.change({ leethub_hook: {} });
  await new Promise(r => setImmediate(r));
  assert.equal(f.count(), '—');
});
test('registry view manual refresh uses the same background action', async () => {
  const f = fixture();
  await f.view.start();
  await f.click();
  assert.equal(f.calls(), 2);
});
