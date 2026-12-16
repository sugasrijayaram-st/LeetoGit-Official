import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../src/js/navigation-guard.js', import.meta.url), 'utf8');
const a = 'https://leetcode.com/problems/two-sum/',
  b = 'https://leetcode.com/problems/add-two-numbers/description/';
function fixture(initial = a) {
  let count = 0;
  const listeners = {};
  const location = {
    href: initial,
    reload() {
      count++;
    },
  };
  const document = { activeElement: null };
  const ctx = vm.createContext({
    URL,
    location,
    document,
    window: { addEventListener: (type, fn) => (listeners[type] = fn) },
  });
  vm.runInContext(source, ctx);
  return {
    location,
    document,
    listeners,
    guard: ctx.LeetoGitNavigationGuard,
    get count() {
      return count;
    },
  };
}
test('new problem navigation reloads once, but fresh documents and same-problem routes never reload', () => {
  const f = fixture();
  assert.equal(f.guard.reload(a), false);
  f.location.href = a + 'description/';
  assert.equal(f.guard.reload(f.location.href), false);
  f.location.href = b;
  assert.equal(f.guard.reload(b), true);
  assert.equal(f.guard.reload(b), false);
  assert.equal(f.count, 1);
  const fresh = fixture(b);
  assert.equal(fresh.guard.reload(b), false);
  assert.equal(fresh.count, 0);
});
test('destination interaction, focus, and native requests block reload', () => {
  for (const type of ['pointerdown', 'keydown', 'input', 'paste', 'compositionstart']) {
    const f = fixture();
    f.location.href = b;
    f.listeners[type]({ isTrusted: true });
    assert.equal(f.guard.reload(b), false);
    assert.equal(f.count, 0);
  }
  const focus = fixture();
  focus.location.href = b;
  focus.document.activeElement = { closest: () => ({}) };
  assert.equal(focus.guard.reload(b), false);
  const busy = fixture();
  busy.listeners.leetogitSubmissionStarted({ detail: { requestId: 1 } });
  busy.location.href = b;
  assert.equal(busy.guard.reload(b), false);
  busy.listeners.leetogitSubmissionFinished({ detail: { requestId: 1 } });
  assert.equal(busy.guard.reload(b), false);
});
test('stale route requests and unrelated origins do not reload', () => {
  const f = fixture();
  f.location.href = b;
  assert.equal(f.guard.reload(a), false);
  assert.equal(f.count, 0);
  f.location.href = 'https://evil.test/problems/foo/';
  assert.equal(f.guard.reload(f.location.href), false);
});
test('guard is isolated and registered at document start on existing host permissions', () => {
  const manifest = JSON.parse(
    fs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'),
  );
  const guard = manifest.content_scripts.find(x => x.js.includes('src/js/navigation-guard.js'));
  assert.equal(guard.run_at, 'document_start');
  assert.notEqual(guard.world, 'MAIN');
  assert.deepEqual(guard.matches, ['https://leetcode.com/*', 'https://leetcode.cn/*']);
});
