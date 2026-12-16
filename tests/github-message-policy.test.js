import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(
  new URL('../src/js/github-message-policy.js', import.meta.url),
  'utf8',
);

const context = vm.createContext({ URL });

vm.runInContext(source, context);

const { isAuthorizedSender } = context.LeetoGitGitHubMessagePolicy;

const extensionId = 'mock-extension-id';

function sender(overrides = {}) {
  return {
    id: extensionId,
    tab: { id: 10 },
    frameId: 0,
    url: 'https://leetcode.com/problems/two-sum/',
    origin: 'https://leetcode.com',
    ...overrides,
  };
}

test('allows top-level LeetCode problem page', () => {
  assert.equal(isAuthorizedSender(sender(), extensionId), true);
});

test('allows LeetCode China problem page', () => {
  assert.equal(
    isAuthorizedSender(
      sender({
        url: 'https://leetcode.cn/problems/two-sum/',
        origin: 'https://leetcode.cn',
      }),
      extensionId,
    ),
    true,
  );
});

test('allows problem submission detail routes', () => {
  assert.equal(
    isAuthorizedSender(
      sender({
        url: 'https://leetcode.com/problems/two-sum/submissions/123/',
      }),
      extensionId,
    ),
    true,
  );
});

const rejected = [
  ['different extension', { id: 'other-extension' }],
  ['missing sender tab', { tab: undefined }],
  ['invalid tab identifier', { tab: { id: -1 } }],
  ['embedded frame', { frameId: 1 }],
  ['missing frame identifier', { frameId: undefined }],
  ['unrelated website', { url: 'https://example.com/problems/two-sum/' }],
  ['deceptive hostname', { url: 'https://leetcode.com.example.com/problems/two-sum/' }],
  ['insecure protocol', { url: 'http://leetcode.com/problems/two-sum/' }],
  ['extension page', { url: 'chrome-extension://mock-extension-id/src/html/dashboard.html' }],
  ['non-problem page', { url: 'https://leetcode.com/contest/' }],
  ['malformed URL', { url: 'not-a-url' }],
  ['missing URL', { url: undefined }],
  ['origin mismatch', { origin: 'https://example.com' }],
  ['URL credentials', { url: 'https://user:pass@leetcode.com/problems/two-sum/' }],
  ['unexpected port', { url: 'https://leetcode.com:8443/problems/two-sum/' }],
];

for (const [name, overrides] of rejected) {
  test(`rejects ${name}`, () => {
    assert.equal(isAuthorizedSender(sender(overrides), extensionId), false);
  });
}

test('rejects missing sender', () => {
  assert.equal(isAuthorizedSender(undefined, extensionId), false);
});

test('rejects missing extension identity', () => {
  assert.equal(isAuthorizedSender(sender(), undefined), false);
});
