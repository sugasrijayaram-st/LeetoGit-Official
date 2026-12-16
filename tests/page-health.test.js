import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const read = name => fs.readFileSync(new URL('../src/js/' + name, import.meta.url), 'utf8');
const source = read('page-health.js');
const url = 'https://leetcode.com/problems/two-sum/description/';
function fixture({
  ready = true,
  hook = 'ready',
  mode = 'v2',
  injectError = false,
  status = 'complete',
  replyUrl,
  state = 'ready',
  protocol = 2,
  version = '1.0.0',
  messageError = 'No receiver',
  busy = false,
  navigationResult = false,
} = {}) {
  const listeners = {},
    calls = [],
    waits = [],
    tab = { id: 1, url, status };
  let attempts = 0;
  const ev = name => ({ addListener: fn => (listeners[name] = fn) });
  const api = {
    tabs: {
      get: async () => ({ ...tab }),
      query: async () => [{ ...tab }],
      sendMessage: async () => {
        attempts++;
        if (typeof ready === 'function' ? !ready(attempts) : !ready) throw Error(messageError);
        return {
          ready: state === 'ready',
          state,
          protocol,
          version,
          mode,
          url: replyUrl || tab.url,
        };
      },
      onUpdated: ev('updated'),
      onActivated: ev('activated'),
      onRemoved: ev('removed'),
    },
    runtime: {
      id: 'ext',
      getManifest: () => ({ version: '1.0.0' }),
      onInstalled: ev('installed'),
      onStartup: ev('startup'),
      onMessage: ev('message'),
    },
    action: {
      setBadgeText: async x => calls.push(['badge', x.text]),
      setTitle: async x => calls.push(['title', x.title]),
      setBadgeBackgroundColor: async () => {},
    },
    scripting: {
      executeScript: async x => {
        if (x.world === 'MAIN') {
          calls.push(['hook']);
          return [{ result: hook }];
        }
        if (injectError) throw Error('Injection denied');
        if (x.func.name === 'reloadNewProblem') {
          calls.push(['reload', x.args[0]]);
          return [{ result: navigationResult }];
        }
        calls.push(['cleanup', x.args[0]]);
        return [{ result: true }];
      },
    },
  };
  const ctx = vm.createContext({ URL });
  vm.runInContext(source, ctx);
  const installed = ctx.LeetoGitPageHealth.install(
    api,
    async ms => {
      waits.push(ms);
    },
    async task => {
      calls.push(['idle']);
      if (busy) throw Error('Busy');
      return task();
    },
  );
  return {
    tab,
    calls,
    waits,
    listeners,
    installed,
    health: ctx.LeetoGitPageHealth,
    get attempts() {
      return attempts;
    },
  };
}
test('healthy current submission hooks clear the badge and warning', async () => {
  const f = fixture();
  await f.installed.inspect(1);
  assert.deepEqual(
    f.calls.filter(x => x[0] === 'badge' || x[0] === 'cleanup'),
    [
      ['badge', ''],
      ['cleanup', url],
    ],
  );
});
test('missing or outdated content scripts flag toolbar only after bounded grace period', async () => {
  for (const opts of [
    { ready: false },
    { protocol: 1 },
    { version: '0.0.18' },
    { state: 'failed' },
    { hook: 'failed' },
  ]) {
    const f = fixture(opts);
    await f.installed.inspect(1);
    assert.equal(f.attempts, 3);
    assert.ok(f.calls.some(x => x[0] === 'badge' && x[1] === '!'));
    assert.ok(f.calls.some(x => x[0] === 'cleanup' && x[1] === url));
  }
});
test('slow initialization recovers without warning or reload', async () => {
  const f = fixture({ ready: n => n >= 2 });
  await f.installed.inspect(1);
  assert.equal(f.attempts, 2);
  assert.ok(!f.calls.some(x => x[1] === '!' || x[1] === true));
});
test('classic page needs its own live listener but no main-world hook', async () => {
  const f = fixture({ mode: 'v1', hook: 'failed' });
  await f.installed.inspect(1);
  assert.ok(!f.calls.some(x => x[0] === 'hook'));
  assert.ok(f.calls.some(x => x[0] === 'badge' && x[1] === ''));
});
test('failed cleanup retains toolbar badge fallback', async () => {
  const f = fixture({ ready: false, injectError: true });
  await f.installed.inspect(1);
  assert.ok(f.calls.some(x => x[0] === 'badge' && x[1] === '!'));
});
test('unrelated origins never inject and leaving problem clears the warning', async () => {
  const f = fixture({ ready: false });
  f.tab.url = 'https://leetcode.com.evil.test/problems/a/';
  await f.installed.inspect(1);
  assert.deepEqual(
    f.calls.filter(x => x[0] === 'cleanup' || x[0] === 'hook'),
    [],
  );
  f.tab.url = 'https://leetcode.com/problemset/';
  await f.installed.inspect(1);
  assert.ok(f.calls.some(x => x[0] === 'cleanup' && x[1] === f.tab.url));
});
test('rapid navigation supersedes old checks, update and activation probe new route', async () => {
  const f = fixture({ ready: false });
  const first = f.installed.inspect(1);
  f.tab.url = 'https://leetcode.cn/problems/new/';
  const second = f.installed.inspect(1);
  await Promise.all([first, second]);
  assert.deepEqual(
    f.calls.filter(x => x[0] === 'cleanup').map(x => x[1]),
    [f.tab.url],
  );
  assert.equal(typeof f.listeners.installed, 'function');
  assert.equal(typeof f.listeners.updated, 'function');
  assert.equal(typeof f.listeners.activated, 'function');
});
test('health checks only remove the old banner and never create a new overlay', () => {
  let removals = 0,
    reloads = 0;
  const location = {
    href: url,
    reload() {
      reloads++;
    },
  };
  const document = {
    getElementById: id => {
      assert.ok(['leetogit-page-health-warning', 'leetogit-context-warning'].includes(id));
      return {
        remove() {
          removals++;
        },
      };
    },
  };
  const ctx = vm.createContext({ location, document, URL });
  vm.runInContext(source, ctx);
  assert.equal(ctx.LeetoGitPageHealth.clearPageWarning(url), true);
  assert.equal(removals, 2);
  assert.equal(reloads, 0);
  assert.equal(ctx.LeetoGitPageHealth.clearPageWarning(url + 'x'), false);
  assert.equal(removals, 2);
});
test('main-world diagnostic distinguishes ambiguous wrappers from confirmed removal', () => {
  class XHR {
    open() {}
    send() {}
  }
  const window = { fetch: () => {}, location: { href: url } };
  const nativeFetch = window.fetch,
    nativeSend = XHR.prototype.send;
  const ctx = vm.createContext({ window, XMLHttpRequest: XHR, URL });
  vm.runInContext(read('interceptor.js'), ctx);
  assert.equal(window.__leetogitInterceptorHealth(), 'ready');
  const wrapped = window.fetch;
  window.fetch = (...args) => wrapped(...args);
  assert.equal(window.__leetogitInterceptorHealth(), 'uncertain');
  window.fetch = nativeFetch;
  XHR.prototype.send = nativeSend;
  assert.equal(window.__leetogitInterceptorHealth(), 'failed');
});
test('content probe verifies initialization, current controls and current sync client', () => {
  const full = read('leetcode.js');
  const start = full.indexOf('let leetoGitInitialized = false;');
  const end = full.indexOf('const observer = new MutationObserver(initializeLeetoGit);', start);
  let handler,
    button = { addEventListener() {} },
    v2 = null,
    attempts = 0;
  const ctx = vm.createContext({
    location: { href: url },
    chrome: {
      runtime: {
        id: 'ext',
        getManifest: () => ({ version: '1.0.0' }),
        onMessage: {
          addListener(fn) {
            handler = fn;
          },
        },
      },
    },
    hasLeetoGitContext: () => true,
    document: {
      querySelector: s => (s.includes('data-cy') ? button : v2),
      getElementsByTagName: () => [],
    },
    LeetoCodeV1: function () {
      attempts++;
    },
    LeetCodeV1: function () {
      attempts++;
    },
    LeetoGitSyncClient: { reserve() {} },
    startLeetoGitProtectedLoader() {},
  });
  vm.runInContext(full.slice(start, end), ctx);
  let result;
  const probe = (id = 'ext') => {
    result = undefined;
    handler({ action: 'leetogitProbePage' }, { id }, x => (result = x));
    return result;
  };
  assert.equal(probe().state, 'failed');
  ctx.initializeLeetoGit([], { disconnect() {} });
  assert.equal(probe().ready, true);
  assert.equal(probe().mode, 'v1');
  assert.equal(probe('other'), undefined);
  button = {};
  assert.equal(probe().ready, false);
  ctx.initializeLeetoGit([], { disconnect() {} });
  assert.equal(attempts, 1);
  assert.equal(probe().ready, false);
});
test('no refresh warning section or script remains in the extension popup', () => {
  const html = fs.readFileSync(new URL('../src/html/popup.html', import.meta.url), 'utf8');
  assert.doesNotMatch(
    html,
    /page-health-warning|page-health-popup|Synchronization is not ready on this problem page/i,
  );
  assert.equal(fs.existsSync(new URL('../src/js/page-health-popup.js', import.meta.url)), false);
});
test('confirmed failures retain only a neutral toolbar status, not a refresh instruction', async () => {
  const f = fixture({ ready: false });
  await f.installed.inspect(1);
  assert.ok(
    f.calls.some(x => x[0] === 'title' && x[1] === 'LeetoGit — synchronization unavailable'),
  );
  assert.ok(!f.calls.some(x => x[0] === 'title' && /refresh/i.test(x[1])));
});

test('normal rendering, route mismatch, wrapped hooks and generic API errors never show refresh warning', async () => {
  for (const opts of [
    { state: 'pending' },
    { replyUrl: 'https://leetcode.com/problems/old/' },
    { hook: 'uncertain' },
    { ready: false, messageError: 'temporary tab API failure' },
  ]) {
    const f = fixture(opts);
    await f.installed.inspect(1);
    assert.equal(f.attempts, 3);
    assert.ok(!f.calls.some(x => x[1] === '!' || x[1] === true));
  }
});
test('one transient failure after loading does not show a refresh warning', async () => {
  const f = fixture({ ready: n => n < 3, state: 'pending' });
  await f.installed.inspect(1);
  assert.ok(!f.calls.some(x => x[1] === '!' || x[1] === true));
});
test('modern page initializes without a textarea and stays ready when controls are replaced', () => {
  const full = read('leetcode.js');
  const start = full.indexOf('let leetoGitInitialized = false;');
  const end = full.indexOf('const observer = new MutationObserver(initializeLeetoGit);', start);
  let handler,
    modern = null,
    anchor = null,
    button = null,
    instances = 0,
    manual = 0,
    clickWatch = 0,
    disconnects = 0;
  const ctx = vm.createContext({
    location: { href: url },
    chrome: {
      runtime: {
        id: 'ext',
        getManifest: () => ({ version: '1.0.0' }),
        onMessage: {
          addListener(fn) {
            handler = fn;
          },
        },
      },
    },
    hasLeetoGitContext: () => true,
    document: {
      querySelector: s => (s.includes('data-cy') ? null : s.includes('data-e2e') ? modern : anchor),
      getElementById: () => button,
    },
    LeetCodeV2: function () {
      instances++;
      this.addManualSubmitButton = () => {
        manual++;
        button = {};
      };
    },
    watchLeetoGitSubmitClick: () => clickWatch++,
    LeetoGitSyncClient: { reserve() {} },
  });
  vm.runInContext(full.slice(start, end), ctx);
  let result;
  const probe = () => {
    handler({ action: 'leetogitProbePage' }, { id: 'ext' }, x => (result = x));
    return result;
  };
  const observer = {
    disconnect() {
      disconnects++;
    },
  };
  assert.equal(probe().state, 'pending');
  modern = {};
  ctx.initializeLeetoGit([], observer);
  assert.equal(probe().state, 'ready');
  assert.equal(probe().mode, 'v2');
  assert.equal(probe().protocol, 2);
  modern = null;
  assert.equal(probe().state, 'ready');
  modern = {};
  anchor = {};
  ctx.initializeLeetoGit([], observer);
  ctx.initializeLeetoGit([], observer);
  assert.equal(instances, 1);
  assert.equal(clickWatch, 1);
  assert.equal(manual, 1);
  assert.equal(disconnects, 0);
});

test('post-submission recheck waits one second, clears healthy warnings and never reloads', async () => {
  const f = fixture();
  const sender = { id: 'ext', frameId: 0, tab: { id: 1 }, url, origin: 'https://leetcode.com' };
  f.listeners.message({ action: 'leetogitRecheckPage' }, sender);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.waits, [1000]);
  assert.equal(f.attempts, 1);
  assert.deepEqual(
    f.calls.filter(x => x[0] === 'cleanup'),
    [['cleanup', url]],
  );
});
test('post-submission recheck ignores unrelated callers and a navigated tab', async () => {
  const f = fixture();
  const sender = { id: 'ext', frameId: 0, tab: { id: 1 }, url };
  for (const bad of [
    { ...sender, id: 'other' },
    { ...sender, frameId: 1 },
    { ...sender, url: 'https://evil.test/problems/a/' },
    { ...sender, origin: 'https://evil.test' },
  ])
    f.listeners.message({ action: 'leetogitRecheckPage' }, bad);
  assert.equal(f.waits.length, 0);
  f.listeners.message({ action: 'leetogitRecheckPage' }, sender);
  f.tab.url = 'https://leetcode.com/problems/new/';
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.attempts, 0);
  assert.equal(f.calls.length, 0);
});
test('confirmed original hooks can recover in place, without wrapping a site wrapper twice', () => {
  class XHR {
    open() {}
    send() {}
  }
  const window = { fetch: () => {}, location: { href: url } };
  const original = window.fetch,
    send = XHR.prototype.send;
  const ctx = vm.createContext({ window, XMLHttpRequest: XHR, URL });
  vm.runInContext(read('interceptor.js'), ctx);
  const wrapped = window.fetch,
    wrappedSend = XHR.prototype.send;
  window.fetch = original;
  XHR.prototype.send = send;
  assert.equal(window.__leetogitRepairInterceptor(), 'ready');
  assert.equal(window.fetch, wrapped);
  assert.equal(XHR.prototype.send, wrappedSend);
  assert.equal(window.__leetogitRepairInterceptor(), 'ready');
  assert.equal(window.fetch, wrapped);
  const external = (...args) => wrapped(...args);
  window.fetch = external;
  assert.equal(window.__leetogitRepairInterceptor(), 'uncertain');
  assert.equal(window.fetch, external);
  const checker = vm.createContext({ window, URL });
  vm.runInContext(source, checker);
  assert.equal(checker.LeetoGitPageHealth.checkInterceptor(), 'uncertain');
  window.fetch = original;
  XHR.prototype.send = send;
  assert.equal(checker.LeetoGitPageHealth.checkInterceptor(), 'ready');
});

test('navigation reload uses the idle queue and never retries a busy or stale route', async () => {
  const dest = 'https://leetcode.com/problems/new/';
  const f = fixture({ navigationResult: true });
  await f.installed.inspect(1);
  f.calls.length = 0;
  const attempts = f.attempts;
  f.tab.url = dest;
  await f.installed.navigate(1, dest);
  assert.deepEqual(f.calls, [['idle'], ['reload', dest]]);
  assert.equal(f.attempts, attempts);
  const b = fixture({ busy: true });
  await b.installed.inspect(1);
  b.tab.url = dest;
  await b.installed.navigate(1, dest);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(!b.calls.some(x => x[0] === 'reload'));
  b.tab.url = dest + 'description/';
  await b.installed.navigate(1, b.tab.url);
  assert.equal(b.calls.filter(x => x[0] === 'idle').length, 1);
  const stale = fixture();
  await stale.installed.inspect(1);
  await stale.installed.navigate(1, dest);
  assert.ok(!stale.calls.some(x => x[0] === 'reload'));
  const loading = fixture();
  await loading.installed.inspect(1);
  loading.tab.status = 'loading';
  loading.tab.url = dest;
  await loading.installed.navigate(1, dest);
  assert.ok(!loading.calls.some(x => x[0] === 'reload'));
});
test('injected reload requires exact route, fresh deadline and a live document guard', () => {
  let calls = 0;
  const ctx = vm.createContext({ URL, Date, location: { href: url } });
  vm.runInContext(source, ctx);
  const reload = ctx.LeetoGitPageHealth.reloadNewProblem;
  assert.equal(reload(url, Date.now() + 1000), false);
  ctx.LeetoGitNavigationGuard = {
    reload: () => {
      calls++;
      return true;
    },
  };
  assert.equal(reload(url + 'x', Date.now() + 1000), false);
  assert.equal(reload(url, Date.now() - 1000), false);
  assert.equal(reload(url, Date.now() + 1000), true);
  assert.equal(calls, 1);
});
