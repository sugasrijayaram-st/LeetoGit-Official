import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const s = fs.readFileSync(new URL('../src/js/leetcode.js', import.meta.url), 'utf8');
const loader = s.slice(
  s.indexOf('const loader = (leetCode, suffix) => {'),
  s.indexOf('// Use MutationObserver'),
);
async function run({
  initError,
  writeError,
  failAt,
  notes = '',
  onOperation,
  dismissWhileSyncing = false,
  busy = false,
  pending = false,
  domError = false,
  serverId,
  codeOutcome = 'created',
  readmeOutcome = 'unchanged',
  topicsOutcome = 'unchanged',
} = {}) {
  const stages = [];
  const activity = [];
  const messages = [];
  let firstNotice,
    callback,
    notice,
    writes = 0,
    timer,
    failed = false,
    success = false;
  const el = tag => ({
    tag,
    style: {},
    children: [],
    setAttribute(k, v) {
      this[k] = v;
    },
    replaceChildren(...x) {
      this.children = x;
    },
    append(...x) {
      this.children.push(...x);
    },
    addEventListener(n, fn) {
      this.dismiss = fn;
    },
    remove() {
      if (notice === this) notice = undefined;
    },
  });
  async function observeOperation(operation) {
    const panel = notice?.children[4];
    stages.push({
      operation,
      heading: notice?.children[0].textContent,
      detail: notice?.children[1].textContent,
      sameNode: notice === firstNotice,
      progress: notice?.children[3]?.['data-leetogit-loading'] === 'circle',
      step: panel?.children[0].textContent,
      rows: panel?.children
        .slice(1)
        .map(row => ({ current: row['aria-current'], label: row.children[1].textContent })),
    });
    if (dismissWhileSyncing && operation === 'README.md') notice.children[2].dismiss();
    if (onOperation) await onOperation(operation, () => notice);
    writes++;
    if (failAt === operation) throw Error('write');
  }
  const ctx = {
    LeetoGitWorkspaceActivity: {
      connection: async () => ({}),
      record: async (_connection, kind) => {
        activity.push(kind);
      },
    },
    window: { leethubLastSubmissionId: serverId },
    document: {
      getElementById() {
        return notice;
      },
      createElement(tag) {
        if (domError) throw Error('DOM');
        return el(tag);
      },
      body: {
        append(n) {
          notice = n;
        },
      },
    },
    setTimeout(fn) {
      timer = fn;
    },
    hasLeetoGitContext: () => true,
    isLeetoGitContextError: () => false,
    showLeetoGitContextWarning() {},
    setInterval(fn) {
      callback = fn;
      return 1;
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
      get: async () => ({ useTimestampFilename: false }),
    },
    chrome: {
      runtime: {
        sendMessage: async message => {
          messages.push(message.action);
        },
      },
      storage: { local: { get: async () => ({ stats: { shas: {} } }) } },
    },
    uploadGit: async (_content, _problem, filename) => {
      await observeOperation(filename);
      if (writeError) throw Error('write');
      return readmeOutcome;
    },
    updateReadmeTopicTagsWithProblem: async () => {
      await observeOperation('topics');
      return topicsOutcome;
    },
    incrementStats: async () => {
      await observeOperation('stats');
    },
  };
  const lc = {
    leetoGitLease: { release: async () => {} },
    leetoGitBusy: busy,
    processSubmission: serverId ? function () {} : undefined,
    startSpinner() {},
    getSuccessStateAndUpdate: () => !pending,
    init: async () => {
      if (initError) throw Error(initError);
    },
    parseStats: () => ({}),
    parseQuestion: () => 'statement',
    getProblemNameSlug: () => '0001-two-sum',
    getLanguageExtension: () => '.java',
    getLanguage: () => 'Java',
    getNotesIfAny: () => notes,
    findAndUploadCode: async () => {
      await observeOperation('code');
      return codeOutcome;
    },
    markUploaded() {
      success = true;
    },
    markUploadFailed() {
      failed = true;
    },
  };
  vm.createContext(ctx);
  vm.runInContext(loader + '\n globalThis.runLoader=loader;', ctx);
  ctx.runLoader(lc);
  firstNotice = notice;
  stages.push({
    heading: notice?.children[0].textContent,
    writes,
    role: notice?.role,
    progress: notice?.children[3]?.['data-leetogit-loading'] === 'circle',
  });
  if (callback) {
    for (let i = 0; i < (pending ? 10 : 1); i++) await callback();
  }
  return {
    get notice() {
      return notice;
    },
    writes,
    stages,
    activity,
    messages,
    firstNotice,
    failed,
    success,
    timer,
  };
}
test('success toast after completed writes, auto dismisses', async () => {
  const r = await run();
  assert.equal(r.writes, 4);
  assert.match(r.notice.children[0].textContent, /Solution synchronized/);
  r.timer();
  assert.equal(r.notice, undefined);
});
test('rejected toast and no writes', async () => {
  const r = await run({ initError: 'Submission not accepted; GitHub upload skipped.' });
  assert.equal(r.writes, 0);
  assert.match(r.notice.children[0].textContent, /not accepted/);
  assert.equal(r.notice.style.top, '20px');
  assert.equal(r.notice.style.bottom, undefined);
  assert.equal(r.notice.children[2].textContent, '×');
  assert.equal(r.notice.children[2]['aria-label'], 'Dismiss LeetoGit notification');
  assert.equal(r.notice.children[2].style.position, 'absolute');
  r.notice.children[2].dismiss();
  assert.equal(r.notice, undefined);
});
test('unknown result does not claim rejection', async () => {
  const r = await run({ initError: 'Submission acceptance not verified; GitHub upload skipped.' });
  assert.equal(r.writes, 0);
  assert.match(r.notice.children[0].textContent, /not verified/);
});
test('write failure warns about partial upload', async () => {
  const r = await run({ writeError: true });
  assert.equal(r.success, false);
  assert.match(r.notice.children[0].textContent, /incomplete/);
});
test('busy and polling timeout are distinct', async () => {
  assert.match((await run({ busy: true })).notice.children[0].textContent, /not processed/);
  assert.match((await run({ pending: true })).notice.children[0].textContent, /not verified/);
});
test('notification rendering failure does not break uploads', async () => {
  const r = await run({ domError: true });
  assert.equal(r.success, true);
  assert.equal(r.failed, false);
  assert.equal(r.writes, 4);
});

for (const [label, options, expected] of [
  ['changed code', { codeOutcome: 'updated' }, /Solution updated/],
  ['identical code', { codeOutcome: 'unchanged' }, /Already synchronized/],
  [
    'missing README restored',
    { codeOutcome: 'unchanged', readmeOutcome: 'created' },
    /Synchronization repaired/,
  ],
  [
    'supporting files changed',
    { codeOutcome: 'unchanged', topicsOutcome: 'updated' },
    /Repository files updated/,
  ],
])
  test('accurate notification: ' + label, async () => {
    const r = await run(options);
    assert.equal(r.success, true);
    assert.match(r.notice.children[0].textContent, expected);
    assert.equal(r.notice.role, 'status');
    r.timer();
    assert.equal(r.notice, undefined);
  });
test('unconfirmed solution write never reports success', async () => {
  const r = await run({ codeOutcome: null });
  assert.equal(r.success, false);
  assert.equal(r.failed, true);
  assert.match(r.notice.children[0].textContent, /incomplete/);
});
test('missing result DOM still verifies captured V2 rejection', async () => {
  const r = await run({
    pending: true,
    serverId: 123,
    initError: 'Submission not accepted; GitHub upload skipped.',
  });
  assert.equal(r.writes, 0);
  assert.equal(r.failed, true);
  assert.match(r.notice.children[0].textContent, /not accepted/);
});
test('missing result DOM can verify captured accepted V2 submission', async () => {
  const r = await run({ pending: true, serverId: 123 });
  assert.equal(r.success, true);
  assert.equal(r.writes, 4);
  assert.match(r.notice.children[0].textContent, /Solution synchronized/);
});
test('server error on missing result DOM is unverified not rejected', async () => {
  const r = await run({ pending: true, serverId: 123, initError: 'LeetCode HTTP 503' });
  assert.equal(r.writes, 0);
  assert.match(r.notice.children[0].textContent, /not verified/);
});

test('one notification shows waiting before any writes and syncing before README', async () => {
  const r = await run();
  assert.match(r.stages[0].heading, /Waiting for LeetCode results/);
  assert.equal(r.stages[0].writes, 0);
  assert.equal(r.stages[0].role, 'status');
  assert.equal(r.stages[0].progress, true);
  assert.match(r.stages[1].heading, /Synchronizing to GitHub/);
  assert.equal(r.stages[1].sameNode, true);
  assert.equal(r.stages[1].progress, true);
  assert.equal(r.notice, r.firstNotice);
  assert.equal(r.notice.children.length, 4); // title, detail, close, solution metadata
  assert.match(r.notice.children[0].textContent, /Solution synchronized/);
});
test('rejected result never displays uploading', async () => {
  const r = await run({ initError: 'Submission not accepted; GitHub upload skipped.' });
  assert.equal(r.stages.length, 1);
  assert.equal(r.writes, 0);
  assert.equal(r.notice.children.length, 3);
});

test('commit progress tracks each real operation and records only the final outcome', async () => {
  const r = await run({ notes: 'notes' });
  assert.deepEqual(
    r.stages.slice(1).map(s => [s.operation, s.step]),
    [
      ['README.md', 'Step 1 of 4'],
      ['NOTES.md', 'Step 1 of 4'],
      ['code', 'Step 2 of 4'],
      ['topics', 'Step 3 of 4'],
      ['stats', 'Step 4 of 4'],
    ],
  );
  for (const stage of r.stages.slice(1)) {
    assert.equal(stage.sameNode, true);
    assert.equal(stage.progress, true);
    const index = Number(stage.step.match(/\d+/)[0]) - 1;
    assert.equal(stage.rows.filter(row => row.current === 'step').length, 1);
    assert.equal(stage.rows[index].current, 'step');
    assert.equal(stage.rows.filter(row => row.label.endsWith(' — checked')).length, index);
  }
  assert.match(
    r.stages.find(s => s.operation === 'code').detail,
    /0001-two-sum\.java.*only if needed/,
  );
  assert.deepEqual(r.activity, ['success']);
  assert.equal(r.notice, r.firstNotice);
  assert.match(r.notice.children[0].textContent, /Solution synchronized/);
});

test('a pending commit remains at step two until the code operation resolves', async () => {
  let entered, release;
  const pending = new Promise(resolve => {
    entered = resolve;
  });
  const gate = new Promise(resolve => {
    release = resolve;
  });
  const running = run({
    onOperation: async (operation, getNotice) => {
      if (operation === 'code') {
        entered(getNotice);
        await gate;
      }
    },
  });
  const getNotice = await pending;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(getNotice().children[4].children[0].textContent, 'Step 2 of 4');
  release();
  const r = await running;
  assert.match(r.notice.children[0].textContent, /Solution synchronized/);
});

test('failed solution commit stops before later milestones and never claims success', async () => {
  const r = await run({ failAt: 'code' });
  assert.deepEqual(
    r.stages.slice(1).map(s => s.operation),
    ['README.md', 'code'],
  );
  assert.equal(r.success, false);
  assert.equal(r.failed, true);
  assert.match(r.notice.children[0].textContent, /incomplete/);
  assert.deepEqual(r.activity, ['failure']);
});

test('dismissing progress hides subsequent stages but leaves the final outcome available', async () => {
  const r = await run({ dismissWhileSyncing: true });
  assert.equal(r.stages.find(s => s.operation === 'code').heading, undefined);
  assert.equal(r.stages.find(s => s.operation === 'topics').heading, undefined);
  assert.match(r.notice.children[0].textContent, /Solution synchronized/);
  assert.deepEqual(r.activity, ['success']);
});

test('settled success, rejection and failure request one silent page health recheck', async () => {
  for (const opts of [
    {},
    { initError: 'Submission not accepted; GitHub upload skipped.' },
    { writeError: true },
  ]) {
    const r = await run(opts);
    assert.equal(r.messages.filter(x => x === 'leetogitRecheckPage').length, 1);
  }
});
