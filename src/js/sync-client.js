/* Content-script lease client. The background owns connection and lease state. */
(() => {
  'use strict';
  let data = null;
  let revision = 0;
  let active = null;

  async function refresh() {
    const seq = revision;
    try {
      const response = await chrome.runtime.sendMessage({
        action: 'leetogitGetContentConnection',
      });
      if (seq === revision && response?.ok) data = response.result;
      else if (seq === revision) data = null;
    } catch {
      if (seq === revision) data = null;
    }
  }

  chrome.runtime.onMessage.addListener(message => {
    if (message?.action !== 'leetogitConnectionSnapshot') return;
    revision++;
    data = message.snapshot || null;
  });
  void refresh();

  function snapshot(automatic = true) {
    if (data === null) return undefined;
    if (
      !data.connected ||
      data.mode_type !== 'commit' ||
      !data.leethub_hook ||
      !data.leetogit_auth_attempt ||
      (automatic && data.leetogit_sync_enabled === false)
    )
      return null;
    return {
      repo: data.leethub_hook,
      generation: data.leetogit_auth_attempt,
    };
  }

  async function connection() {
    const response = await chrome.runtime.sendMessage({
      action: 'leetogitGetContentConnection',
    });
    if (!response?.ok) {
      throw Error(response?.error || 'LeetoGit is refreshing the connection. Retry shortly.');
    }
    data = response.result;
    return data;
  }

  async function reserve(expected) {
    if (expected === undefined) {
      throw Error('LeetoGit is refreshing the connection. Use Push to retry after it is ready.');
    }
    if (!expected) return null;
    const result = await chrome.runtime.sendMessage({
      action: 'leetogitAcquireSync',
      ...expected,
    });
    if (!result?.ok || typeof result.lease !== 'string')
      throw Error(
        result?.error || 'Synchronization unavailable. Check GitHub and use Push to retry.',
      );
    const binding = { repo: expected.repo, generation: expected.generation };
    let released = false;
    const lease = {
      async release() {
        if (released) return;
        try {
          const reply = await chrome.runtime.sendMessage({
            action: 'leetogitReleaseSync',
            lease: result.lease,
          });
          if (!reply?.ok) throw Error('Synchronization lease was not released.');
          released = true;
          if (active?.lease === lease) active = null;
        } catch (error) {
          console.warn(
            '[LeetoGit] Synchronization release failed. Close the upload tab if connection changes remain blocked.',
            error,
          );
        }
      },
    };
    active = { lease, binding };
    return lease;
  }

  function verify(connectionState) {
    if (
      !active ||
      !connectionState?.connected ||
      connectionState.mode_type !== 'commit' ||
      connectionState.leethub_hook !== active.binding.repo ||
      connectionState.leetogit_auth_attempt !== active.binding.generation
    ) {
      throw Error('GitHub connection changed or synchronization reservation is unavailable.');
    }
  }

  async function assertCurrent() {
    const current = await connection();
    verify(current);
    const response = await chrome.runtime.sendMessage({
      action: 'leetogitVerifySyncLease',
      repo: active.binding.repo,
      generation: active.binding.generation,
    });
    if (!response?.ok) {
      throw Error(response?.error || 'GitHub connection changed during synchronization.');
    }
  }

  globalThis.LeetoGitSyncClient = Object.freeze({
    snapshot,
    reserve,
    connection,
    verify,
    assertCurrent,
  });
})();
