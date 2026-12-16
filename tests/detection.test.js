import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Read the actual extension source code
const source = fs.readFileSync(new URL('../src/js/interceptor.js', import.meta.url), 'utf8');

const submitURL = 'https://leetcode.com/problems/two-sum/submit/';

// Create a simulated browser environment
function setup(...responses) {
  const detected = [];

  class MockXHR extends EventTarget {
    open(method, url) {
      this.responseURL = url;
    }

    send() {
      this.status = 200;
      this.readyState = 4;
      this.responseType = '';
      this.responseText = responses.shift() ?? '{}';
      this.response = this.responseText;

      this.dispatchEvent(new Event('readystatechange'));
      this.dispatchEvent(new Event('load'));
      this.dispatchEvent(new Event('loadend'));
    }
  }

  const window = {
    location: new URL('https://leetcode.com/problems/two-sum/'),

    fetch: async () => {
      return new Response(responses.shift() ?? '{}');
    },

    XMLHttpRequest: MockXHR,

    dispatchEvent(event) {
      if (event.type === 'leetHubSubmissionId') {
        detected.push(event.detail.submissionId);
      }
    },
  };

  // Execute the original interceptor
  vm.runInNewContext(source, {
    window,
    XMLHttpRequest: MockXHR,
    CustomEvent,
    URL,
    console: {
      log() {},
      error() {},
      warn() {},
    },
  });

  return { window, detected };
}

// TEST 1: Valid submission
test('Detect valid submission ID', async () => {
  const { window, detected } = setup('{"submission_id":101}');

  await window.fetch(submitURL, { method: 'POST' });

  assert.deepEqual(detected, [101]);
});

// TEST 2: Missing submission ID
test('Ignore missing submission ID', async () => {
  const { window, detected } = setup('{"message":"pending"}');

  await window.fetch(submitURL, { method: 'POST' });

  assert.deepEqual(detected, []);
});

// TEST 3: Invalid JSON
test('Handle invalid JSON safely', async () => {
  const { window, detected } = setup('Invalid JSON');

  await window.fetch(submitURL, { method: 'POST' });

  assert.deepEqual(detected, []);
});

// TEST 4: Unrelated request
test('Ignore unrelated requests', async () => {
  const { window, detected } = setup('{"submission_id":104}');

  await window.fetch('https://leetcode.com/api/test/');

  assert.deepEqual(detected, []);
});

// TEST 5: Multiple submissions
test('Detect multiple submissions correctly', async () => {
  const { window, detected } = setup('{"submission_id":105}', '{"submission_id":106}');

  await window.fetch(submitURL, { method: 'POST' });
  await window.fetch(submitURL, { method: 'POST' });

  assert.deepEqual(detected, [105, 106]);
});

// TEST 6: XMLHttpRequest submission
test('Detect XMLHttpRequest submission', () => {
  const { window, detected } = setup('{"submission_id":107}');

  const xhr = new window.XMLHttpRequest();

  xhr.open('POST', submitURL);
  xhr.send();

  assert.deepEqual(detected, [107]);
});

// TEST 7: Unrelated website
test('Ignore submissions from unrelated websites', async () => {
  const { window, detected } = setup('{"submission_id":108}');

  await window.fetch('https://example.com/problems/test/submit/', { method: 'POST' });

  assert.deepEqual(detected, []);
});
