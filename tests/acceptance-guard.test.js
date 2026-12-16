import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const s = fs.readFileSync(new URL('../src/js/leetcode.js', import.meta.url), 'utf8');
const helpers = s.slice(
  s.indexOf('function classifyLeetoGitResult('),
  s.indexOf('LeetCodeV2.prototype.init = async function'),
);
const { classify, verify } = vm.runInNewContext(
  helpers + '; ({classify:classifyLeetoGitResult,verify:verifyLeetoGitResult})',
);
test('accepted numeric and string status', () => {
  for (const statusCode of [10, '10']) assert.equal(classify({ statusCode }, false), 'accepted');
});
test('rejected and unknown never count as accepted', () => {
  for (const statusCode of [11, 12, 13, 14, 15, 20, 0, null, true, undefined])
    assert.notEqual(classify({ statusCode }, false), 'accepted');
});
test('CN requires ownership', () => {
  assert.equal(classify({ isMine: true, statusDisplay: 'Accepted' }, true), 'accepted');
  assert.equal(classify({ isMine: false, statusDisplay: 'Accepted' }, true), 'unknown');
});
test('pending can become accepted', async () => {
  let n = 0;
  const data = await verify(
    async () => ({ statusCode: ++n === 3 ? 10 : 0 }),
    false,
    async () => {},
  );
  assert.equal(data.statusCode, 10);
  assert.equal(n, 3);
});
test('rejected stops immediately', async () => {
  let n = 0;
  await assert.rejects(
    verify(
      async () => {
        n++;
        return { statusCode: 11 };
      },
      false,
      async () => {},
    ),
    /not accepted/,
  );
  assert.equal(n, 1);
});
test('unknown result times out without acceptance', async () => {
  let n = 0;
  await assert.rejects(
    verify(
      async () => {
        n++;
        return null;
      },
      false,
      async () => {},
    ),
    /not verified/,
  );
  assert.equal(n, 10);
});
test('network error propagates', async () => {
  await assert.rejects(
    verify(
      async () => {
        throw Error('network');
      },
      false,
      async () => {},
    ),
    /network/,
  );
});
