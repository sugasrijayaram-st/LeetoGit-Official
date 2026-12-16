/* Isolated-world, document-local navigation guard. No GitHub operations. */
(() => {
  'use strict';
  function problem(url) {
    try {
      const parsed = new URL(url);
      if (!['https://leetcode.com', 'https://leetcode.cn'].includes(parsed.origin)) return null;
      const match = /^\/problems\/([^/]+)(?:\/.*)?$/.exec(parsed.pathname);
      return match ? parsed.origin + '/problems/' + match[1] : null;
    } catch {
      return null;
    }
  }
  let slug = problem(location.href),
    previous = null,
    interacted = false,
    attempted = false;
  const nativeRequests = new Set();
  function observe() {
    const next = problem(location.href);
    if (next !== slug) {
      previous = slug;
      slug = next;
      interacted = false;
      attempted = false;
    }
  }
  function interaction(event) {
    observe();
    if (event.isTrusted) interacted = true;
  }
  // Any user interaction on the destination is a reason not to reload it.
  for (const type of [
    'pointerdown',
    'keydown',
    'beforeinput',
    'input',
    'paste',
    'drop',
    'compositionstart',
  ]) {
    window.addEventListener(type, interaction, true);
  }
  window.addEventListener('leetogitSubmissionStarted', event => {
    observe();
    interacted = true;
    nativeRequests.add(event.detail?.requestId);
  });
  window.addEventListener('leetogitSubmissionFinished', event =>
    nativeRequests.delete(event.detail?.requestId),
  );
  function reload(expectedUrl) {
    if (location.href !== expectedUrl) return false;
    observe();
    if (!slug || !previous || previous === slug || attempted) return false;
    attempted = true; // At most once per route, even if reload fails or is blocked.
    if (
      interacted ||
      nativeRequests.size ||
      document.activeElement?.closest?.(
        'textarea,input,[contenteditable="true"],[role="textbox"],.monaco-editor,.cm-editor',
      )
    )
      return false;
    location.reload();
    return true;
  }
  globalThis.LeetoGitNavigationGuard = Object.freeze({ reload });
})();
