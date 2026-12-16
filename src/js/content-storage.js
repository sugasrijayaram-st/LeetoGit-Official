/* Narrow content-script bridge; credential storage remains background-only. */
(() => {
  'use strict';

  async function send(action, payload = {}) {
    const response = await chrome.runtime.sendMessage({ action, ...payload });
    if (!response?.ok) {
      throw Error(response?.error || 'LeetoGit background service is unavailable.');
    }
    return response.result;
  }

  globalThis.LeetoGitContentStorage = Object.freeze({
    get: keys => send('leetogitGetContentStorage', { keys }),
    set: items => send('leetogitSetContentStorage', { items }),
    getConnection: () => send('leetogitGetContentConnection'),
    recordActivity: event => send('leetogitRecordContentActivity', { event }),
  });
})();
