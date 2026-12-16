/* Background-owned exclusive lease. Session storage survives service-worker suspension.
 * All calls run on the background connection/registry queue. Never expire a live
 * document's lease on a timer: an unresolved write might still be in flight. */
(() => {
  'use strict';
  const key = 'leetogit_sync_lease_v1';
  const busyMessage =
    'A LeetoGit submission or upload is in progress. Finish it before connecting or switching repositories. If processing is stuck, close only the tab running that upload and retry.';
  function busy() {
    const error = Error(busyMessage);
    error.code = 'LEETOGIT_SYNC_BUSY';
    return error;
  }
  function owner(sender, extensionId) {
    if (
      typeof extensionId !== 'string' ||
      !extensionId ||
      sender?.id !== extensionId ||
      !Number.isInteger(sender?.tab?.id) ||
      sender.tab.id < 0 ||
      sender.frameId !== 0 ||
      typeof sender.documentId !== 'string' ||
      !sender.documentId ||
      (sender.documentLifecycle && sender.documentLifecycle !== 'active')
    )
      throw Error('Synchronization request is not permitted.');
    let url;
    try {
      url = new URL(sender.url);
    } catch {
      throw Error('Synchronization request is not permitted.');
    }
    if (
      !['https://leetcode.com', 'https://leetcode.cn'].includes(url.origin) ||
      url.username ||
      url.password ||
      (sender.origin && sender.origin !== url.origin)
    )
      throw Error('Synchronization request is not permitted.');
    return { tabId: sender.tab.id, documentId: sender.documentId };
  }
  const sameOwner = (a, b) => a.tabId === b.tabId && a.documentId === b.documentId;
  function create({ session, local, tabs, extensionId, uuid, credentialManager }) {
    async function current() {
      const lease = (await session.get(key))[key];
      if (lease == null) return null;
      if (
        typeof lease.id !== 'string' ||
        !Number.isInteger(lease.tabId) ||
        typeof lease.documentId !== 'string'
      )
        throw Error(
          'Synchronization state unavailable. Restart Chrome before changing the connection.',
        );
      // Only a closed tab is automatically recoverable. A suspended or navigating
      // document is not evidence that a write has completed.
      const open = await tabs.query({});
      if (!open.some(tab => tab.id === lease.tabId)) {
        await session.remove(key);
        return null;
      }
      return lease;
    }
    async function ensureIdle() {
      if (await current()) throw busy();
    }
    async function acquire(request, sender) {
      const from = owner(sender, extensionId);
      if (
        Object.keys(request).length !== 3 ||
        typeof request.repo !== 'string' ||
        (request.generation !== null && typeof request.generation !== 'string')
      )
        throw Error('Invalid synchronization request.');
      await ensureIdle();
      const [data, identity] = await Promise.all([
        local.get(['leethub_hook', 'mode_type', 'leetogit_auth_attempt']),
        credentialManager.getIdentity(),
      ]);
      if (
        !identity.connected ||
        identity.connectionGeneration !== (data.leetogit_auth_attempt ?? null) ||
        data.mode_type !== 'commit' ||
        data.leethub_hook !== request.repo ||
        (data.leetogit_auth_attempt ?? null) !== request.generation
      )
        throw Error(
          'GitHub connection changed or is unavailable. Reconnect GitHub if needed; check the destination before retrying.',
        );
      await credentialManager.getAccessToken({
        expectedConnectionGeneration: identity.connectionGeneration,
        minValidityMs: 0,
      });
      const lease = { ...from, id: uuid(), repo: request.repo, generation: request.generation };
      await session.set({ [key]: lease });
      return { ok: true, lease: lease.id };
    }
    async function assertOwner(sender, repo, generation) {
      const from = owner(sender, extensionId);
      const lease = await current();
      if (
        !lease ||
        !sameOwner(lease, from) ||
        lease.repo.toLowerCase() !== repo.toLowerCase() ||
        lease.generation !== generation
      )
        throw Error('GitHub operation is not permitted.');
      const [data, identity] = await Promise.all([
        local.get(['leethub_hook', 'mode_type', 'leetogit_auth_attempt']),
        credentialManager.getIdentity(),
      ]);
      if (
        !identity.connected ||
        identity.connectionGeneration !== generation ||
        data.leetogit_auth_attempt !== generation ||
        data.leethub_hook?.toLowerCase() !== repo.toLowerCase() ||
        data.mode_type !== 'commit'
      )
        throw Error('GitHub connection changed. Reconnect before retrying.');
      return true;
    }
    async function release(request, sender) {
      const from = owner(sender, extensionId);
      if (Object.keys(request).length !== 2 || typeof request.lease !== 'string')
        throw Error('Invalid synchronization request.');
      const lease = (await session.get(key))[key];
      if (!lease) return { ok: true };
      if (!sameOwner(lease, from) || lease.id !== request.lease)
        throw Error('Synchronization request is not permitted.');
      await session.remove(key);
      return { ok: true };
    }
    return Object.freeze({ ensureIdle, acquire, assertOwner, release });
  }
  globalThis.LeetoGitSyncCoordinator = Object.freeze({ create });
})();
