import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const source = readFileSync(new URL('../src/js/leetcode.js', import.meta.url), 'utf8');
const start = source.indexOf('/* LeetoGit: stale extension context recovery */');
const end = source.indexOf(
  '// Use MutationObserver to determine when the submit button elements are loaded',
  start,
);
assert.ok(start >= 0 && end > start);
const program = source.slice(start, end);
function fixture(valid = true) {
  const nodes = new Map();
  function element() {
    return {
      style: {},
      children: [],
      setAttribute(k, v) {
        this[k] = v;
      },
      addEventListener(k, v) {
        this[k] = v;
      },
      replaceChildren(...children) {
        this.children = children;
      },
      append(...children) {
        this.children.push(...children);
      },
      remove() {
        nodes.delete(this.id);
      },
    };
  }
  const body = {
    append(node) {
      nodes.set(node.id, node);
    },
  };
  const chrome = { runtime: { id: valid ? 'test-id' : undefined } };
  let callback,
    cleared = 0,
    spinner = 0,
    failed = 0,
    checks = 0;
  const leetCode = {
    leetoGitLease: { release: async () => {} },
    startSpinner() {
      spinner++;
    },
    markUploadFailed() {
      failed++;
    },
    getSuccessStateAndUpdate() {
      checks++;
      return true;
    },
    async init() {
      throw new Error('Extension context invalidated.');
    },
  };
  const sandbox = {
    chrome,
    document: { body, createElement: element, getElementById: id => nodes.get(id) },
    console: { log() {}, warn() {} },
    uploadState: { uploading: true },
    setInterval(fn) {
      callback = fn;
      return 1;
    },
    clearInterval() {
      cleared++;
    },
  };
  const api = runInNewContext(
    program + '; ({loader,hasLeetoGitContext,isLeetoGitContextError,showLeetoGitContextWarning})',
    sandbox,
  );
  return {
    api,
    chrome,
    nodes,
    leetCode,
    get callback() {
      return callback;
    },
    counts: () => ({ cleared, spinner, failed, checks }),
  };
}
test('valid context keeps normal submission scheduling', () => {
  const f = fixture();
  f.api.loader(f.leetCode);
  assert.equal(f.counts().spinner, 1);
  assert.equal(typeof f.callback, 'function');
  assert.equal(f.nodes.size, 1);
  assert.match(
    f.nodes.get('leetogit-submission-notice').children[0].textContent,
    /Waiting for LeetCode results/,
  );
});
test('stale context stops before spinner or polling', () => {
  const f = fixture(false);
  f.api.loader(f.leetCode);
  assert.equal(f.counts().spinner, 0);
  assert.equal(f.callback, undefined);
  assert.equal(f.nodes.size, 0);
});
test('context lost during polling stops before checking submission', async () => {
  const f = fixture();
  f.api.loader(f.leetCode);
  f.chrome.runtime.id = undefined;
  await f.callback();
  assert.equal(f.counts().checks, 0);
  assert.equal(f.counts().cleared, 1);
  assert.equal(f.counts().failed, 1);
  assert.equal(f.nodes.size, 1);
  assert.match(
    f.nodes.get('leetogit-submission-notice').children[0].textContent,
    /Submission not verified/,
  );
});
test('context exception during submission processing reports ordinary unverified outcome', async () => {
  const f = fixture();
  f.api.loader(f.leetCode);
  await f.callback();
  assert.equal(f.counts().checks, 1);
  assert.equal(f.counts().failed, 1);
  assert.equal(f.nodes.size, 1);
  assert.match(
    f.nodes.get('leetogit-submission-notice').children[0].textContent,
    /Submission not verified/,
  );
});
test('stale context removes legacy overlays without creating a refresh warning', () => {
  const f = fixture(false);
  for (const id of ['leetogit-context-warning', 'leetogit-page-health-warning']) {
    f.nodes.set(id, {
      remove() {
        f.nodes.delete(id);
      },
    });
  }
  f.api.showLeetoGitContextWarning();
  f.api.showLeetoGitContextWarning();
  assert.equal(f.nodes.size, 0);
});
test('ordinary upload errors are not classified as context errors', () => {
  const f = fixture();
  assert.equal(f.api.isLeetoGitContextError(new Error('409')), false);
  assert.equal(f.api.isLeetoGitContextError(new Error('Extension context invalidated.')), true);
});
