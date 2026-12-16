import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../src/js/leetcode.js', import.meta.url), 'utf8');

// Validate the complete production script before extracting functions.
new vm.Script(source, { filename: 'leetcode.js' });

const match = source.match(/async function getUpdatedData\([\s\S]*?\r?\n\}/);

assert.ok(match, 'GitHub file retrieval function must exist');
const pathHelper = source.slice(
  source.indexOf('function constructGitHubParts('),
  source.indexOf('const parseCustomCommitMessage'),
);

function fixture(response) {
  const operations = [];

  const run = vm.runInNewContext(pathHelper + '\n' + match[0] + '\ngetUpdatedData;', {
    basePath: '',
    difficulty: 'Easy',
    last_language: '',
    githubOperation: async operation => {
      operations.push(operation);
      if (response instanceof Error) {
        throw response;
      }

      if (response.status === 404) return null;
      if (!response.ok) throw Error(String(response.status));
      const file = await response.json();
      if (
        file?.type !== 'file' ||
        typeof file.sha !== 'string' ||
        !file.sha ||
        file.encoding !== 'base64' ||
        typeof file.content !== 'string'
      ) {
        throw Error('GitHub file content could not be verified');
      }
      return file;
    },
  });

  return {
    operations,
    run: () => run('problem', 'file.js', false, false),
  };
}

test('valid remote file metadata is returned', async () => {
  const expected = {
    type: 'file',
    sha: 'remote-sha',
    encoding: 'base64',
    content: 'Y29kZQ==',
  };

  const f = fixture({
    status: 200,
    ok: true,
    json: async () => expected,
  });

  assert.deepEqual(await f.run(), expected);
  assert.deepEqual(JSON.parse(JSON.stringify(f.operations)), [
    { operation: 'readFile', parts: ['problem', 'file.js'] },
  ]);
});

for (const status of [401, 403, 404, 429, 500, 503]) {
  test(`GitHub file read propagates HTTP ${status}`, async () => {
    const f = fixture({
      status,
      ok: false,
    });

    await assert.rejects(f.run(), error => error?.message === String(status));

    assert.equal(f.operations.length, 1);
  });
}

test('GitHub file read propagates network failure', async () => {
  const f = fixture(new Error('Network unavailable'));

  await assert.rejects(f.run(), /Network unavailable/);
});

test('GitHub file read rejects invalid metadata', async () => {
  const f = fixture({
    status: 200,
    ok: true,
    json: async () => ({
      type: 'file',
      sha: '',
      encoding: 'unsupported',
      content: 'invalid',
    }),
  });

  await assert.rejects(f.run(), /could not be verified/);
});
