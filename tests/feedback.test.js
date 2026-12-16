import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../src/js/feedback.js', import.meta.url), 'utf8');
function fixture() {
  const context = vm.createContext({});
  vm.runInContext(source, context);
  const attributes = {};
  const calls = [];
  const element = {
    textContent: '',
    setAttribute(k, v) {
      attributes[k] = v;
    },
    focus() {
      calls.push('focus');
    },
    scrollIntoView() {
      calls.push('scroll');
    },
  };
  return { show: context.LeetoGitFeedback.show, element, attributes, calls };
}
test('blocked actions remain visible and are announced, focused and scrolled into view', () => {
  const f = fixture();
  f.show(f.element, 'Close all LeetCode tabs.', 'warning', true);
  assert.equal(f.element.textContent, 'Close all LeetCode tabs.');
  assert.equal(f.attributes['data-feedback'], 'warning');
  assert.equal(f.attributes.role, 'alert');
  assert.equal(f.attributes['aria-live'], 'assertive');
  assert.deepEqual(f.calls, ['focus', 'scroll']);
});
test('automatic errors are persistent but do not steal focus', () => {
  const f = fixture();
  f.show(f.element, 'HTTP 429', 'error');
  assert.equal(f.attributes['data-feedback'], 'error');
  assert.equal(f.attributes['aria-live'], 'polite');
  assert.deepEqual(f.calls, []);
});
test('a retry clears the previous warning state and success is not an alert', () => {
  const f = fixture();
  f.show(f.element, 'Close tabs', 'warning', true);
  f.show(f.element, 'Verifying...');
  assert.equal(f.attributes['data-feedback'], 'info');
  assert.equal(f.attributes.role, 'status');
  f.show(f.element, 'Connected', 'success');
  assert.equal(f.attributes['data-feedback'], 'success');
  assert.equal(f.attributes.role, 'status');
  assert.deepEqual(f.calls, ['focus', 'scroll']);
});
test('feedback treats external error messages as text rather than HTML', () => {
  const f = fixture();
  const message = '<img src=x onerror=alert(1)>';
  f.show(f.element, message, 'error');
  assert.equal(f.element.textContent, message);
  assert.equal(f.element.innerHTML, undefined);
});

function browserFixture() {
  const nodes = [],
    timers = new Map();
  let nextTimer = 0;
  let active;
  function make(tag) {
    const listeners = {};
    const node = {
      tag,
      children: [],
      attributes: {},
      textContent: '',
      open: false,
      setAttribute(k, v) {
        this.attributes[k] = v;
      },
      append(...children) {
        this.children.push(...children);
      },
      replaceChildren(...children) {
        this.children = children;
      },
      addEventListener(k, fn, opts) {
        listeners[k] = { fn, opts };
      },
      fire(k) {
        const entry = listeners[k];
        if (entry?.opts?.once) delete listeners[k];
        entry?.fn();
      },
      focus() {
        active = this;
      },
      scrollIntoView() {},
      remove() {
        nodes.splice(nodes.indexOf(this), 1);
      },
    };
    if (tag === 'dialog')
      Object.assign(node, {
        showModal() {
          this.open = true;
        },
        close() {
          this.open = false;
          this.fire('close');
        },
      });
    return node;
  }
  const trigger = make('button'),
    element = make('p');
  active = trigger;
  element.closest = () => ({ querySelector: () => trigger });
  const document = {
    body: {
      append(node) {
        nodes.push(node);
      },
    },
    createElement: make,
    get activeElement() {
      return active;
    },
  };
  const context = vm.createContext({
    document,
    setTimeout(fn) {
      timers.set(++nextTimer, fn);
      return nextTimer;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
  });
  vm.runInContext(source, context);
  return {
    show: context.LeetoGitFeedback.show,
    nodes,
    element,
    trigger,
    active: () => active,
    timers,
  };
}
test('blocked explicit action opens one persistent modal and restores focus after acknowledgement', () => {
  const f = browserFixture();
  f.show(
    f.element,
    'Finish uploads and close all LeetCode tabs before switching.',
    'warning',
    true,
  );
  const dialog = f.nodes[0];
  assert.equal(dialog.tag, 'dialog');
  assert.equal(dialog.open, true);
  assert.equal(dialog.attributes.role, 'alertdialog');
  assert.equal(dialog.children[1].textContent, 'Close LeetCode tabs first');
  assert.match(dialog.children[2].textContent, /other Chrome windows/);
  assert.equal(f.timers.size, 0);
  f.show(f.element, 'Another blocked action', 'error', true);
  assert.equal(f.nodes.length, 1);
  dialog.children[3].children[0].fire('click');
  assert.equal(dialog.open, false);
  assert.equal(f.active(), f.trigger);
});
test('automatic checks produce compact inline status without overlays', () => {
  const f = browserFixture();
  f.show(f.element, 'Verified', 'success');
  f.show(f.element, 'HTTP 503', 'error');
  assert.equal(f.nodes.length, 0);
  assert.equal(f.active(), f.trigger);
  assert.equal(f.element.textContent, 'HTTP 503');
});
test('manual successes use one nonblocking dismissible toast and replace its timer', () => {
  const f = browserFixture();
  f.show(f.element, 'Saved', 'success', true);
  f.show(f.element, 'Repository switched', 'success', true);
  assert.equal(f.nodes.length, 1);
  assert.equal(f.nodes[0].attributes.role, 'status');
  assert.equal(f.nodes[0].children[1].textContent, 'Repository switched');
  assert.equal(f.active(), f.trigger);
  assert.equal(f.timers.size, 1);
  f.nodes[0].children[2].fire('click');
  assert.equal(f.nodes.length, 0);
  assert.equal(f.timers.size, 0);
  f.show(f.element, 'Verified', 'success', true);
  [...f.timers.values()][0]();
  assert.equal(f.nodes.length, 0);
});
