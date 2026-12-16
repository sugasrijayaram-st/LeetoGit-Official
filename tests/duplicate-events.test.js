import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const s = fs.readFileSync(new URL('../src/js/leetcode.js', import.meta.url), 'utf8');
const process = s.slice(
  s.indexOf('// Automatic synchronization guard'),
  s.indexOf('function LeetCodeV2()'),
);
const loader = s.slice(
  s.indexOf('const loader = (leetCode, suffix) => {'),
  s.indexOf('// Use MutationObserver'),
);
function fixture() {
  let tick,
    scheduled = 0,
    writes = 0,
    fail = false,
    syncEnabled = undefined,
    storageFailure = false;
  const ctx = {
    window: {},
    LeetCodeV2: function () {},
    hasLeetoGitContext: () => true,
    isLeetoGitContextError: () => false,
    showLeetoGitContextWarning() {},
    setInterval(fn) {
      tick = fn;
      scheduled++;
      return scheduled;
    },
    clearInterval() {},
    console: { log() {}, warn() {} },
    uploadState: {},
    difficulty: 'Easy',
    last_language: '',
    getTodaysDate: () => '',
    getCustomCommitMessage: async () => null,
    checkAlreadyCompleted: async () => false,
    btoa: s => Buffer.from(s).toString('base64'),
    unescape,
    encodeURIComponent,
    LeetoGitContentStorage: {
      get: async key =>
        key === 'leetogit_sync_enabled'
          ? storageFailure
            ? Promise.reject(Error('Storage unavailable'))
            : { leetogit_sync_enabled: syncEnabled }
          : { useTimestampFilename: false },
    },
    chrome: {
      storage: {
        local: {
          get: async key => {
            if (key === 'leetogit_sync_enabled') {
              if (storageFailure) {
                throw Error('Storage unavailable');
              }

              return { leetogit_sync_enabled: syncEnabled };
            }

            return { stats: { shas: {} } };
          },
        },
      },
    },
    uploadGit: async () => {
      if (fail) throw Error('write');
      writes++;
      return 'created';
    },
    updateReadmeTopicTagsWithProblem: async () => {
      writes++;
      return 'skipped';
    },
    incrementStats: async () => {
      writes++;
    },
  };
  vm.createContext(ctx);
  vm.runInContext(
    process +
      '\n' +
      loader +
      '\n globalThis.manual=(lc)=>{lc.leetoGitLease={release:async()=>{}};loader(lc);};',
    ctx,
  );
  const lc = new ctx.LeetCodeV2();
  Object.assign(lc, {
    startSpinner() {},
    getSuccessStateAndUpdate: () => true,
    init: async () => {},
    parseStats: () => ({}),
    parseQuestion: () => 'statement',
    getProblemNameSlug: () => '0001-two-sum',
    getLanguageExtension: () => '.java',
    getLanguage: () => 'Java',
    getNotesIfAny: () => '',
    findAndUploadCode: async () => {
      writes++;
      return 'created';
    },
    markUploaded() {},
    markUploadFailed() {},
  });
  return {
    lc,
    ctx,
    event: id => {
      if (/^\d+$/.test(String(id ?? ''))) ctx.window.leethubLastSubmissionId = id;
      return lc.processSubmission(id, { release: async () => {} });
    },
    run: () => tick(),
    fail: v => (fail = v),
    setSync: v => (syncEnabled = v),
    setStorageFailure: v => (storageFailure = v),
    get scheduled() {
      return scheduled;
    },
    get writes() {
      return writes;
    },
  };
}
test('duplicate in-flight event does not schedule another loader', async () => {
  const f = fixture();
  await f.event(123);
  await f.event('123');
  assert.equal(f.scheduled, 1);
  await f.run();
  assert.equal(f.writes, 4);
});
test('completed automatic event is ignored', async () => {
  const f = fixture();
  await f.event(123);
  await f.run();
  await f.event('123');
  assert.equal(f.scheduled, 1);
  assert.equal(f.writes, 4);
});
test('different submission ID is allowed after completion', async () => {
  const f = fixture();
  await f.event(123);
  await f.run();
  await f.event(124);
  await f.run();
  assert.equal(f.scheduled, 2);
  assert.equal(f.writes, 8);
});
test('failed write permits the same ID to retry', async () => {
  const f = fixture();
  f.fail(true);
  await f.event(123);
  await f.run();
  f.fail(false);
  await f.event(123);
  await f.run();
  assert.equal(f.scheduled, 2);
  assert.equal(f.writes, 4);
});
test('explicit manual retry bypasses automatic event deduplication', async () => {
  const f = fixture();
  await f.event(123);
  await f.run();
  f.ctx.manual(f.lc);
  await f.run();
  assert.equal(f.scheduled, 2);
});
test('invalid submission IDs are ignored', async () => {
  const f = fixture();
  for (const id of [null, undefined, '', 'abc', -1]) await f.event(id);
  assert.equal(f.scheduled, 0);
});
test('completed event history is bounded', async () => {
  const f = fixture();
  for (let id = 1; id <= 129; id++) {
    await f.event(id);
    await f.run();
  }
  assert.equal(f.lc.leetoGitCompletedIds.size, 128);
  assert.equal(f.lc.leetoGitCompletedIds.has('1'), false);
  assert.equal(f.lc.leetoGitCompletedIds.has('129'), true);
});

test('automatic synchronization is enabled by default', async () => {
  const f = fixture();

  await f.event(123);

  assert.equal(f.scheduled, 1);

  await f.run();

  assert.equal(f.writes, 4);
});

test('paused synchronization prevents automatic uploads', async () => {
  const f = fixture();

  f.setSync(false);

  await f.event(123);

  assert.equal(f.scheduled, 0);
  assert.equal(f.writes, 0);
});

test('resuming synchronization permits new submissions', async () => {
  const f = fixture();

  f.setSync(false);
  await f.event(123);

  assert.equal(f.scheduled, 0);

  f.setSync(true);
  await f.event(124);

  assert.equal(f.scheduled, 1);

  await f.run();

  assert.equal(f.writes, 4);
});

test('manual push remains available while paused', async () => {
  const f = fixture();

  f.setSync(false);

  f.ctx.manual(f.lc);

  assert.equal(f.scheduled, 1);

  await f.run();

  assert.equal(f.writes, 4);
});

test('pausing allows an admitted upload to finish', async () => {
  const f = fixture();

  await f.event(123);

  f.setSync(false);

  await f.run();

  assert.equal(f.writes, 4);

  await f.event(124);

  assert.equal(f.scheduled, 1);
  assert.equal(f.writes, 4);
});

test('storage failure blocks automatic synchronization', async () => {
  const f = fixture();

  f.setStorageFailure(true);

  await f.event(123);

  assert.equal(f.scheduled, 0);
  assert.equal(f.writes, 0);
});

test('manual push uses latest submission captured while paused', async () => {
  const f = fixture();
  const captured = [];

  f.lc.init = async id => captured.push(id);

  await f.event(100001);
  await f.run();

  f.setSync(false);

  await f.event(100002);

  assert.equal(f.scheduled, 1);
  assert.equal(f.ctx.window.leethubLastSubmissionId, 100002);

  f.ctx.manual(f.lc);
  await f.run();

  assert.deepEqual(captured, [100001, 100002]);
  assert.equal(f.scheduled, 2);
});

test('invalid paused submission does not replace latest valid ID', async () => {
  const f = fixture();

  f.setSync(false);

  await f.event(100001);

  for (const id of [null, undefined, '', 'invalid', -1]) {
    await f.event(id);
  }

  assert.equal(f.ctx.window.leethubLastSubmissionId, 100001);
  assert.equal(f.scheduled, 0);
});
