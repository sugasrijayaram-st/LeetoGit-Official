import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const scripts = [
  'github-operations.js',
  'github-message-policy.js',
  'github-request-policy.js',
  'github-dispatch.js',
].map(name => [name, fs.readFileSync(new URL('../src/js/' + name, import.meta.url), 'utf8')]);
const extensionId = 'mock-extension';
const repo = 'mock-owner/repo';
const generation = 'generation-1';
const sender = {
  id: extensionId,
  frameId: 0,
  tab: { id: 1 },
  url: 'https://leetcode.com/problems/two-sum/',
  origin: 'https://leetcode.com',
};
const problem = '0001-two-sum';
const parts = [problem, problem + '.java'];
const sha = 'a'.repeat(40);
const nextSha = 'b'.repeat(40);
const json = (body, status = 200) => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => body,
});
const file = (content, fileSha = sha) =>
  json({
    type: 'file',
    encoding: 'base64',
    sha: fileSha,
    content: Buffer.from(content, 'utf8').toString('base64'),
  });
const writable = json({
  full_name: repo,
  permissions: { push: true },
  archived: false,
  disabled: false,
});
const written = json({ content: { sha: nextSha } }, 201);
const read = { operation: 'readFile', parts };
const write = {
  operation: 'writeFile',
  parts,
  payload: { content: 'Y29kZQ==', message: 'Sync', sha },
};
const topics = {
  operation: 'updateTopics',
  problem,
  parts: ['Java', 'Easy', problem],
  difficulty: 'Easy',
  topics: ['Array'],
};
const start = '<!---LeetCode Topics Start-->';
const end = '<!---LeetCode Topics End-->';
const index = (section = '', nl = '\n') => [start, '# LeetCode Topics', section, end].join(nl);
const table = (topic, rows) =>
  [`## ${topic}`, '| Problem Name | Difficulty |', '| ------- | ------- |', ...rows].join('\n');
const newRow = '| [0001-two-sum](./Java/Easy/0001-two-sum/) | Easy |';

function fixture(responses = [], overrides = {}) {
  const context = vm.createContext({
    URL,
    URLSearchParams,
    atob,
    btoa,
    AbortSignal,
    TextEncoder,
    TextDecoder,
  });
  for (const [name, source] of scripts) vm.runInContext(source, context, { filename: name });
  const state = {
    leethub_token: 'mock-secret',
    leethub_hook: repo,
    mode_type: 'commit',
    leetogit_token_expires_at: Date.now() + 60000,
    leetogit_auth_attempt: generation,
    ...overrides,
  };
  const calls = [];
  let reads = 0,
    listener;
  const operations = context.LeetoGitGitHubOperations.create({
    readConnection: async keys => {
      reads++;
      return Object.fromEntries(keys.map(key => [key, state[key]]));
    },
    credentialManager: {
      getIdentity: async () => ({
        connected: typeof state.leethub_token === 'string' && Boolean(state.leethub_token),
        connectionGeneration: state.leetogit_auth_attempt,
      }),
      authorizedFetch: async (url, options, expectedGeneration) => {
        if (expectedGeneration !== state.leetogit_auth_attempt) {
          throw Error('GitHub connection changed. Retry the operation.');
        }
        if (
          !state.leethub_token ||
          (state.leetogit_token_expires_at != null && state.leetogit_token_expires_at <= Date.now())
        ) {
          throw Error('GitHub authorization must be renewed. Reconnect GitHub to continue.');
        }
        const requestOptions = {
          ...options,
          headers: { ...options.headers, Authorization: `Bearer ${state.leethub_token}` },
        };
        calls.push({ url, options: requestOptions });
        const response = responses.shift();
        if (response instanceof Error) throw response;
        assert.ok(response, 'Unexpected GitHub request');
        return typeof response === 'function' ? response(state) : response;
      },
    },
  });
  context.LeetoGitGitHubDispatch.register(
    {
      id: extensionId,
      onMessage: {
        addListener(fn) {
          listener = fn;
        },
      },
    },
    operations,
  );
  const message = request => ({
    action: 'leetogitGitHubOperation',
    connection: { repo, generation },
    request,
  });
  function send(request, from = sender, extra = {}) {
    return new Promise(resolve => {
      assert.equal(listener({ ...message(request), ...extra }, from, resolve), true);
    });
  }
  return {
    calls,
    state,
    send,
    listener,
    message,
    get reads() {
      return reads;
    },
  };
}
const body = call => JSON.parse(call.options.body);
const decoded = call => Buffer.from(body(call).content, 'base64').toString('utf8');

test('listener ignores unrelated extension actions', () => {
  const f = fixture();
  assert.equal(
    f.listener({ action: 'leetogitRefreshRegistry' }, sender, () => assert.fail()),
    undefined,
  );
  assert.equal(f.reads, 0);
});

test('authorized file read uses the active repository and returns only verified metadata', async () => {
  const f = fixture([file('code')]);
  const result = await f.send(read);
  assert.equal(result.ok, true);
  assert.equal(result.result.content, 'Y29kZQ==');
  assert.equal(f.calls[0].url, `https://api.github.com/repos/${repo}/contents/${parts.join('/')}`);
  assert.equal(f.calls[0].options.headers.Authorization, 'Bearer mock-secret');
  assert.equal(JSON.stringify(result).includes('mock-secret'), false);
});

test('authorized write returns a confirmed SHA', async () => {
  const f = fixture([written]);
  const result = await f.send(write);
  assert.equal(result.ok, true);
  assert.equal(result.result.sha, nextSha);
  assert.deepEqual(body(f.calls[0]), write.payload);
});

test('file creation verifies writable repository before PUT', async () => {
  const f = fixture([writable, written]);
  const result = await f.send({ ...write, payload: { content: '', message: 'Create' } });
  assert.equal(result.ok, true);
  assert.deepEqual(
    f.calls.map(c => c.options.method),
    ['GET', 'PUT'],
  );
  assert.equal(f.calls[0].url, `https://api.github.com/repos/${repo}`);
  assert.equal(Object.hasOwn(body(f.calls[1]), 'sha'), false);
});

test('inaccessible or read-only repository prevents creation', async () => {
  for (const response of [
    json({}, 404),
    json({ full_name: repo, permissions: { push: false } }),
    json({ full_name: 'other/repo', permissions: { push: true } }),
    json({ full_name: repo, permissions: { push: true }, archived: true }),
  ]) {
    const f = fixture([response]);
    const result = await f.send({ ...write, payload: { content: '', message: 'Create' } });
    assert.equal(result.ok, false);
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].options.method, 'GET');
  }
});

test('commit history is returned as messages only', async () => {
  const f = fixture([
    json([{ commit: { message: 'Solution commit', author: { name: 'Other data' } } }]),
  ]);
  const result = await f.send({ operation: 'readCommitHistory', parts: [problem] });
  assert.equal(result.ok, true);
  assert.deepEqual(Array.from(result.result), ['Solution commit']);
});

test('invalid sender, path, or message envelope is rejected before reading credentials', async () => {
  const f = fixture();
  for (const result of [
    await f.send(read, { ...sender, frameId: 1 }),
    await f.send(read, { ...sender, id: 'other' }),
    await f.send({ ...read, parts: ['.github', 'workflows', 'deploy.yml'] }),
    await f.send({ ...write, parts: ['README.md'] }),
    await f.send(read, sender, { token: 'injected' }),
    await f.send(read, sender, { connection: { repo, generation, token: 'injected' } }),
    await f.send(read, sender, { connection: { repo, generation: {} } }),
  ]) {
    assert.equal(result.ok, false);
    assert.match(result.error, /not permitted/);
  }
  assert.equal(f.reads, 0);
  assert.equal(f.calls.length, 0);
});

test('outdated repository or generation prevents every GitHub request', async () => {
  for (const connection of [
    { repo: 'other/repo', generation },
    { repo, generation: 'old' },
  ]) {
    const f = fixture();
    const result = await f.send(write, sender, { connection });
    assert.equal(result.ok, false);
    assert.match(result.error, /connection changed/);
    assert.equal(f.calls.length, 0);
  }
});

test('expired authorization requires reconnection without reaching GitHub', async () => {
  const f = fixture([], { leetogit_token_expires_at: 1 });
  assert.match((await f.send(read)).error, /renewed/);
  assert.equal(f.calls.length, 0);
});

test('a connection without a generation is rejected before GitHub access', async () => {
  const f = fixture([file('code')], { leetogit_auth_attempt: undefined });
  assert.equal((await f.send(read, sender, { connection: { repo, generation: null } })).ok, false);
  assert.equal(f.calls.length, 0);
});

test('network errors are sanitized instead of exposing arbitrary error strings', async () => {
  const f = fixture([Error('mock-secret https://api.github.com/private')]);
  const result = await f.send(read);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'GitHub operation failed. Retry synchronization.');
  assert.equal(JSON.stringify(result).includes('mock-secret'), false);
});

test('HTTP errors remain actionable without deleting credentials', async () => {
  const f = fixture([json({}, 403)]);
  assert.equal((await f.send(read)).error, '403');
  assert.equal(f.state.leethub_token, 'mock-secret');
});

test('topic update preserves README outside markers and creates branch-independent links', async () => {
  const original = '# My repository\n\nIntro\n' + index() + '\n## Custom notes\nKeep these.\n';
  const f = fixture([file(original), written]);
  const result = await f.send(topics);
  assert.equal(result.result, 'updated');
  const content = decoded(f.calls[1]);
  assert.ok(content.startsWith('# My repository\n\nIntro\n' + start));
  assert.ok(content.endsWith(end + '\n## Custom notes\nKeep these.\n'));
  assert.ok(content.includes(newRow));
  assert.equal(content.includes('/tree/main/'), false);
  assert.equal(body(f.calls[1]).sha, sha);
});

test('topic merge creates missing index without replacing existing introduction', async () => {
  const f = fixture([file('# Project\nIntroduction'), written]);
  assert.equal((await f.send(topics)).result, 'updated');
  assert.ok(decoded(f.calls[1]).startsWith('# Project\nIntroduction\n\n' + start));
});

test('topic creation verifies repository access after a 404', async () => {
  const f = fixture([json({}, 404), writable, written]);
  assert.equal((await f.send(topics)).result, 'created');
  assert.deepEqual(
    f.calls.map(c => c.options.method),
    ['GET', 'GET', 'PUT'],
  );
  assert.equal(Object.hasOwn(body(f.calls[2]), 'sha'), false);
  assert.ok(decoded(f.calls[2]).includes(newRow));
});

test('ambiguous root 404 does not trigger a write if repository cannot be verified', async () => {
  const f = fixture([json({}, 404), json({}, 404)]);
  assert.equal((await f.send(topics)).ok, false);
  assert.equal(
    f.calls.some(c => c.options.method === 'PUT'),
    false,
  );
});

test('topic update skips an already indexed problem', async () => {
  const f = fixture([file(index(table('Array', [newRow])))]);
  assert.equal((await f.send(topics)).result, 'unchanged');
  assert.equal(f.calls.length, 1);
});

test('topic headers match exactly and preserve other topic tables', async () => {
  const otherTable = table('Array Sorting', [
    '| [0002-add-two-numbers](./0002-add-two-numbers/) | Medium |',
  ]);
  const f = fixture([file(index(otherTable)), written]);
  assert.equal((await f.send(topics)).result, 'updated');
  assert.ok(decoded(f.calls[1]).includes(otherTable));
  assert.ok(decoded(f.calls[1]).includes('\n## Array\n'));
});

test('existing topic rows are retained and new numeric rows are inserted in order', async () => {
  const other = '| [0002-add-two-numbers](./0002-add-two-numbers/) | Medium |';
  const f = fixture([file(index(table('Array', [other]))), written]);
  assert.equal((await f.send(topics)).result, 'updated');
  const result = decoded(f.calls[1]);
  assert.ok(result.indexOf(newRow) < result.indexOf(other));
});

test('topic updates support UTF-8 and CRLF README text', async () => {
  const original = '说明\r\n' + index('', '\r\n') + '\r\nEnd';
  const f = fixture([file(original), written]);
  assert.equal((await f.send({ ...topics, topics: ['动态规划'] })).result, 'updated');
  const result = decoded(f.calls[1]);
  assert.ok(result.includes('说明\r\n'));
  assert.ok(result.includes('## 动态规划\r\n'));
  assert.equal(/(?<!\r)\n/.test(result), false);
});

test('malformed markers or target tables fail closed', async () => {
  for (const original of [
    start,
    end,
    end + '\n' + start,
    index('') + index(''),
    index('## Array\nnot a table'),
    index(table('Array', ['| not a valid row |'])),
  ]) {
    const f = fixture([file(original)]);
    assert.equal((await f.send(topics)).ok, false);
    assert.equal(f.calls.length, 1);
  }
});

test('topic conflict re-reads and merges the newest README before retry', async () => {
  const concurrent = '| [0003-longest-substring](./0003-longest-substring/) | Medium |';
  const f = fixture([
    file(index('')),
    json({}, 409),
    file(index(table('Array', [concurrent])), nextSha),
    written,
  ]);
  assert.equal((await f.send(topics)).result, 'updated');
  assert.equal(body(f.calls[3]).sha, nextSha);
  assert.ok(decoded(f.calls[3]).includes(concurrent));
  assert.ok(decoded(f.calls[3]).includes(newRow));
});

test('second topic conflict stops without a third write', async () => {
  const f = fixture([file(index('')), json({}, 409), file(index(''), nextSha), json({}, 409)]);
  assert.equal((await f.send(topics)).error, '409');
  assert.equal(f.calls.length, 4);
});

test('connection change during repository verification prevents file creation', async () => {
  const f = fixture([
    state => {
      state.leethub_hook = 'other/repo';
      return writable;
    },
  ]);
  const result = await f.send({ ...write, payload: { content: '', message: 'Create' } });
  assert.match(result.error, /connection changed/);
  assert.equal(f.calls.length, 1);
});
