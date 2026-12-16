import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../src/js/leetcode.js', import.meta.url), 'utf8');
const loader = source.slice(
  source.indexOf('const loader = (leetCode, suffix) => {'),
  source.indexOf('// Use MutationObserver'),
);
async function run(failAt) {
  const order = [];
  let callback;
  let active = 0;
  let peak = 0;
  const write = async name => {
    order.push(name);
    active++;
    peak = Math.max(peak, active);
    await new Promise(r => setImmediate(r));
    active--;
    if (name === failAt) throw Error('test failure');
    return 'created';
  };
  const ctx = {
    hasLeetoGitContext: () => true,
    isLeetoGitContextError: () => false,
    showLeetoGitContextWarning() {},
    setInterval(fn) {
      callback = fn;
      return 1;
    },
    clearInterval() {},
    console: { log() {} },
    uploadState: {},
    difficulty: 'Easy',
    last_language: '',
    getTodaysDate: () => '12-10-2026',
    getCustomCommitMessage: async () => null,
    checkAlreadyCompleted: async () => false,
    btoa: s => Buffer.from(s).toString('base64'),
    unescape,
    encodeURIComponent,
    LeetoGitContentStorage: {
      get: async () => ({ useTimestampFilename: false }),
    },
    chrome: { storage: { local: { get: async () => ({ stats: { shas: {} } }) } } },
    uploadGit: async (...args) => write(args[2]),
    updateReadmeTopicTagsWithProblem: async () => write('topics'),
    incrementStats: async () => write('stats'),
  };
  const lc = {
    leetoGitLease: { release: async () => {} },
    startSpinner() {},
    getSuccessStateAndUpdate: () => true,
    init: async () => {},
    parseStats: () => ({}),
    parseQuestion: () => 'statement',
    getProblemNameSlug: () => '0001-two-sum',
    getLanguageExtension: () => '.java',
    getLanguage: () => 'Java',
    getNotesIfAny: () => 'notes',
    findAndUploadCode: async () => write('code'),
    markUploaded() {
      order.push('success');
    },
    markUploadFailed() {
      order.push('failed');
    },
  };
  vm.createContext(ctx);
  vm.runInContext(loader + '\n globalThis.runLoader = loader;', ctx);
  ctx.runLoader(lc);
  await callback();
  return { order, peak };
}
test('submission writes execute sequentially', async () => {
  const r = await run();
  assert.equal(r.peak, 1);
  assert.deepEqual(r.order, ['README.md', 'NOTES.md', 'code', 'topics', 'success', 'stats']);
});
test('failed notes write stops subsequent writes', async () => {
  const r = await run('NOTES.md');
  assert.deepEqual(r.order, ['README.md', 'NOTES.md', 'failed']);
});
test('failed code write stops topic update and success', async () => {
  const r = await run('code');
  assert.deepEqual(r.order, ['README.md', 'NOTES.md', 'code', 'failed']);
});
test('failed topic write does not report success', async () => {
  const r = await run('topics');
  assert.deepEqual(r.order, ['README.md', 'NOTES.md', 'code', 'topics', 'failed']);
});
