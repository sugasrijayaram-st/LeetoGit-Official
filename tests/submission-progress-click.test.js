import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../src/js/leetcode.js', import.meta.url), 'utf8');
const helpers = source.slice(
  source.indexOf('// Shared renderer:'),
  source.indexOf('// Use MutationObserver'),
);
function fixture(prefs = {}, { reduceMotion = false, animationError = false, light = false } = {}) {
  let handler,
    node,
    next = 0;
  const timers = new Map();
  const lc = {};
  const window = {};
  const context = {
    window,
    matchMedia: query => ({
      matches:
        (query === '(prefers-reduced-motion: reduce)' && reduceMotion) ||
        (query === '(prefers-color-scheme: light)' && light),
    }),
    hasLeetoGitContext: () => true,
    isLeetoGitContextError: error =>
      /extension context invalidated/i.test(String(error?.message ?? error ?? '')),
    LeetoGitContentStorage: {
      get: async () => ({ leetogit_sync_enabled: prefs.leetogit_sync_enabled }),
      getConnection: async () => ({
        connected: prefs.leethub_hook !== null && prefs.leethub_token !== null,
        leethub_hook: prefs.leethub_hook ?? 'owner/repo',
      }),
    },
    chrome: {
      storage: {
        local: {
          get: async () => ({ leethub_hook: 'owner/repo', leethub_token: 'mock', ...prefs }),
        },
      },
    },
    setTimeout(fn, ms) {
      timers.set(++next, { fn, ms });
      return next;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    document: {
      addEventListener(type, fn, capture) {
        assert.equal(type, 'click');
        assert.equal(capture, true);
        handler = fn;
      },
      getElementById() {
        return node;
      },
      createElement(tag) {
        return {
          tag,
          style: {},
          children: [],
          animate(frames, options) {
            if (animationError) throw Error('animation unavailable');
            this.animation = { frames, options };
          },
          setAttribute(k, v) {
            this[k] = v;
          },
          append(...c) {
            this.children.push(...c);
          },
          replaceChildren(...c) {
            this.children = c;
          },
          addEventListener(k, v) {
            this[k] = v;
          },
          remove() {
            if (node === this) node = undefined;
          },
        };
      },
      body: {
        append(n) {
          node = n;
        },
      },
    },
  };
  vm.createContext(context);
  vm.runInContext(helpers, context);
  context.watchLeetoGitSubmitClick(lc);
  return {
    lc,
    window,
    timers,
    get node() {
      return node;
    },
    click: (button = { getAttribute: () => null }) =>
      handler({ target: { closest: () => button } }),
    render: context.renderLeetoGitSubmissionNotice,
  };
}
test('click displays waiting before a submission ID arrives', async () => {
  const f = fixture();
  await f.click();
  assert.match(f.node.children[0].textContent, /Waiting for LeetCode results/);
  assert.equal(f.node.children[3]['data-leetogit-loading'], 'circle');
  assert.equal(f.node.children[3]['aria-hidden'], 'true');
  assert.equal(f.window.leethubLastSubmissionId, undefined);
  assert.equal(f.timers.size, 1);
});
test('paused, disconnected and disabled submit clicks do not show progress', async () => {
  for (const prefs of [
    { leetogit_sync_enabled: false },
    { leethub_token: null },
    { leethub_hook: null },
  ]) {
    const f = fixture(prefs);
    await f.click();
    assert.equal(f.node, undefined);
  }
  const f = fixture();
  await f.click({ disabled: true });
  assert.equal(f.node, undefined);
  await f.click(null);
  assert.equal(f.node, undefined);
});
test('missing response clears progress after 30 seconds without claiming rejection', async () => {
  const f = fixture();
  await f.click();
  const n = f.node;
  const timer = [...f.timers.values()][0];
  assert.equal(timer.ms, 30000);
  timer.fn();
  assert.equal(f.node, n);
  assert.match(n.children[0].textContent, /not detected yet/);
  assert.equal(n.children.length, 3);
  assert.equal(f.lc.leetoGitPendingNotice, undefined);
});
test('handoff cancels timeout and preserves notification node', async () => {
  const f = fixture();
  await f.click();
  const pending = f.lc.leetoGitPendingNotice;
  const n = f.node;
  pending.cancel(false);
  assert.equal(f.timers.size, 0);
  f.render(pending.state, 'syncing');
  assert.equal(f.node, n);
  assert.match(n.children[0].textContent, /Synchronizing/);
});
test('dismissed notification is not resurrected by missing-response timeout', async () => {
  const f = fixture();
  await f.click();
  f.node.children[2].click();
  [...f.timers.values()][0].fn();
  assert.equal(f.node, undefined);
});
test('a new click supersedes an earlier unconfirmed click timer', async () => {
  const f = fixture();
  await f.click();
  const old = [...f.timers.values()][0];
  await f.click();
  const n = f.node;
  old.fn();
  assert.equal(f.node, n);
  assert.match(n.children[0].textContent, /Waiting/);
  assert.equal(f.timers.size, 1);
});

test('loading circle rotates during waiting and syncing, and disappears at completion', async () => {
  const f = fixture();
  await f.click();
  const pending = f.lc.leetoGitPendingNotice;
  const spinner = f.node.children[3];
  assert.equal(spinner.style.borderRadius, '50%');
  assert.equal(spinner.animation.frames[1].transform, 'rotate(360deg)');
  assert.equal(spinner.animation.options.iterations, Infinity);
  assert.equal(spinner.animation.options.duration, 850);
  pending.cancel(false);
  f.render(pending.state, 'syncing');
  assert.equal(f.node.children[3]['data-leetogit-loading'], 'circle');
  assert.equal(f.node.children[3].animation.options.iterations, Infinity);
  f.render(pending.state, 'success');
  assert.equal(
    f.node.children.some(child => child['data-leetogit-loading']),
    false,
  );
});
test('reduced motion keeps a static circular indicator with readable status', async () => {
  const f = fixture({}, { reduceMotion: true });
  await f.click();
  assert.equal(f.node.children[3]['data-leetogit-loading'], 'circle');
  assert.equal(f.node.children[3].animation, undefined);
  assert.match(f.node.children[0].textContent, /Waiting for LeetCode results/);
});
test('animation failure leaves the status and circle visible', async () => {
  const f = fixture({}, { animationError: true });
  await f.click();
  assert.equal(f.node.children[3]['data-leetogit-loading'], 'circle');
  assert.match(f.node.children[0].textContent, /Waiting for LeetCode results/);
});

test('loading ring is compact and monochrome in both themes', async () => {
  for (const light of [false, true]) {
    const f = fixture({}, { light });
    await f.click();
    const ring = f.node.children[3];
    assert.equal(ring.style.width, '26px');
    assert.equal(ring.style.height, '26px');
    const ink = light ? '#27272a' : '#ffffff';
    for (const side of ['Top', 'Right', 'Bottom'])
      assert.equal(ring.style['border' + side + 'Color'], ink);
    assert.equal(ring.style.border, '3px solid ' + (light ? '#d4d4d8' : '#52525b'));
    assert.equal(ring.textContent, undefined);
    assert.equal(ring['aria-hidden'], 'true');
  }
});
