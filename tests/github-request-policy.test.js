import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ctx = vm.createContext({ URL, atob });
for (const name of ['github-message-policy.js', 'github-request-policy.js']) {
  vm.runInContext(fs.readFileSync(new URL('../src/js/' + name, import.meta.url), 'utf8'), ctx, {
    filename: name,
  });
}
const { authorize } = ctx.LeetoGitGitHubRequestPolicy;
const extensionId = 'mock-extension';
const sender = {
  id: extensionId,
  tab: { id: 1 },
  frameId: 0,
  url: 'https://leetcode.com/problems/two-sum/',
  origin: 'https://leetcode.com',
};
const problem = '0001-two-sum';
const filename = problem + '.java';
const payload = { content: 'Y29kZQ==', message: 'Sync solution', sha: 'a'.repeat(40) };
const read = parts => ({ operation: 'readFile', parts });
const write = (parts, data = payload) => ({ operation: 'writeFile', parts, payload: data });
const run = (request, from = sender) => authorize(request, from, extensionId);
const rejected = request => assert.throws(() => run(request), /not permitted/);

for (const [label, prefix] of [
  ['default', []],
  ['difficulty', ['LeetCode', 'Easy']],
  ['language', ['Java']],
  ['language and difficulty', ['Java', 'Easy']],
  ['C++', ['C++']],
  ['SQL Server', ['MS SQL Server', 'Medium']],
]) {
  test(`authorizes ${label} solution path`, () => {
    const parts = [...prefix, problem, filename];
    assert.deepEqual(Array.from(run(read(parts)).parts), parts);
    assert.equal(run(write(parts)).payload.content, payload.content);
  });
}

test('supports all current solution extensions', () => {
  for (const ext of 'c cpp cs sh cj dart ex erl go java js kt sql php py rkt rb rs scala swift ts'.split(
    ' ',
  )) {
    assert.equal(run(read([problem, `${problem}.${ext}`])).operation, 'readFile');
  }
});

test('supports all current language folder names', () => {
  for (const name of [
    'C',
    'C++',
    'C#',
    'Bash',
    'Cangjie',
    'Dart',
    'Elixir',
    'Erlang',
    'Go',
    'Java',
    'JavaScript',
    'Javascript',
    'Kotlin',
    'MySQL',
    'MS SQL Server',
    'Oracle',
    'PHP',
    'Pandas',
    'PostgreSQL',
    'Python',
    'Python3',
    'Racket',
    'Ruby',
    'Rust',
    'Scala',
    'Swift',
    'TypeScript',
  ]) {
    assert.equal(run(read([name, problem, filename])).operation, 'readFile');
  }
});

test('supports timestamped and safe custom solution suffixes', () => {
  for (const suffix of [
    '-bfs',
    '-12-14-2026-19-51-00',
    '-bfs-12-14-2026-19-51-00',
    '_alt',
    'alt',
  ]) {
    const parts = [problem, `${problem}${suffix}.java`];
    assert.deepEqual(Array.from(run(write(parts)).parts), parts);
  }
});

test('supports problem README, notes and solution post', () => {
  for (const name of ['README.md', 'NOTES.md', 'Solution.md']) {
    assert.equal(run(write([problem, name])).operation, 'writeFile');
  }
});

test('supports the existing LeetCode root folder layout', () => {
  const parts = ['LeetCode', problem, filename];
  assert.deepEqual(Array.from(run(read(parts)).parts), parts);
  assert.equal(run(write(parts)).operation, 'writeFile');
});

test('supports regional frontend identifiers on LeetCode CN', () => {
  const from = {
    ...sender,
    url: 'https://leetcode.cn/problems/two-sum/',
    origin: 'https://leetcode.cn',
  };
  for (const folder of ['LCR 001-two-sum', '面试题 01.01-two-sum']) {
    const parts = [folder, folder + '.cj'];
    assert.deepEqual(Array.from(run(read(parts), from).parts), parts);
  }
});

test('allows commit history only for the current problem directory', () => {
  assert.equal(
    run({ operation: 'readCommitHistory', parts: ['Python3', problem] }).operation,
    'readCommitHistory',
  );
  rejected({ operation: 'readCommitHistory', parts: [problem, filename] });
  rejected({ operation: 'readCommitHistory', parts: ['0002-add-two-numbers'] });
  rejected({ operation: 'readCommitHistory', parts: [] });
});

test('topic updates accept structured metadata and deduplicate tags', () => {
  const result = run({
    operation: 'updateTopics',
    problem,
    parts: ['Java', 'Easy', problem],
    difficulty: 'Easy',
    topics: ['Array', 'Hash Table', 'Array', '动态规划'],
  });
  assert.deepEqual(Array.from(result.topics), ['Array', 'Hash Table', '动态规划']);
  assert.deepEqual(Array.from(result.parts), ['Java', 'Easy', problem]);
  assert.equal(result.difficulty, 'Easy');
});

for (const [name, parts] of [
  ['root README', ['README.md']],
  ['workflow', ['.github', 'workflows', 'deploy.yml']],
  ['hidden config', [problem, '.gitignore']],
  ['other problem', ['0002-add-two-numbers', '0002-add-two-numbers.java']],
  ['other filename', [problem, '0002-add-two-numbers.java']],
  ['different slug ending in the current slug', ['0002-add-two-sum', '0002-add-two-sum.java']],
  ['zero problem identifier', ['0000-two-sum', '0000-two-sum.java']],
  ['unsupported extension', [problem, problem + '.yml']],
  ['double extension', [problem, problem + '.yml.java']],
  ['parent traversal', ['..', problem, filename]],
  ['encoded separator', [problem, problem + '%2f.java']],
  ['embedded slash', [problem, 'nested/' + filename]],
  ['embedded backslash', [problem, 'nested\\' + filename]],
  ['control character', [problem, problem + '\n.java']],
  ['unrecognized prefix', ['unrelated', problem, filename]],
  ['invalid difficulty', ['Java', 'Expert', problem, filename]],
  ['extra folder', ['Java', 'Easy', 'nested', problem, filename]],
  ['unidentified legacy folder', ['two-sum', 'README.md']],
  ['empty path', []],
  ['non-array path', '0001-two-sum/0001-two-sum.java'],
]) {
  test(`rejects ${name} for read and write`, () => {
    rejected(read(parts));
    rejected(write(parts));
  });
}

test('rejects unrelated and embedded senders before accepting a path', () => {
  for (const from of [
    { ...sender, id: 'other' },
    { ...sender, frameId: 1 },
    { ...sender, url: 'https://example.com/problems/two-sum/' },
  ]) {
    assert.throws(() => run(read([problem, filename]), from), /not permitted/);
  }
});

test('rejects arbitrary operations and caller-controlled request parameters', () => {
  for (const request of [
    null,
    {},
    { operation: 'deleteFile', parts: [problem, filename] },
    { ...read([problem, filename]), url: 'https://example.com' },
    { ...read([problem, filename]), repository: 'other/repo' },
    { ...read([problem, filename]), headers: { Authorization: 'secret' } },
    { ...write([problem, filename]), method: 'DELETE' },
    write([problem, filename], { ...payload, branch: 'other' }),
  ])
    rejected(request);
});

test('rejects invalid or excessive write payloads', () => {
  for (const data of [
    null,
    {},
    { ...payload, content: '!!!' },
    { ...payload, message: ' ' },
    { ...payload, message: 'x'.repeat(4097) },
    { ...payload, sha: 'invalid' },
    { ...payload, content: 'A'.repeat(1400000) },
  ]) {
    rejected(write([problem, filename], data));
  }
});

test('accepts empty file content and new-file payload without a SHA', () => {
  const result = run(write([problem, filename], { content: '', message: 'New file' }));
  assert.equal(result.payload.content, '');
  assert.equal(Object.hasOwn(result.payload, 'sha'), false);
});

test('rejects raw root README replacement and unsafe topic metadata', () => {
  const valid = {
    operation: 'updateTopics',
    problem,
    parts: [problem],
    difficulty: 'Easy',
    topics: ['Array'],
  };
  for (const request of [
    write(['README.md']),
    { ...valid, content: 'arbitrary root contents' },
    { ...valid, problem: '0002-other' },
    { ...valid, topics: [] },
    { ...valid, topics: ['<script>'] },
    { ...valid, topics: ['Array\nOther'] },
    { ...valid, parts: ['0002-other'] },
    { ...valid, parts: ['Java', 'Medium', problem] },
    { ...valid, difficulty: 'Expert' },
  ])
    rejected(request);
});
