/* Local activity records. No tokens, source code, or private submission content are persisted here. */
/* global LeetoGitContentStorage */
(() => {
  'use strict';
  const kinds = new Set([
    'success',
    'updated',
    'unchanged',
    'repaired',
    'metadata',
    'failure',
    'rejected',
    'unverified',
  ]);
  const validRepo = value =>
    typeof value === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value);
  async function connection() {
    const data = await LeetoGitContentStorage.getConnection();
    return data.connected && validRepo(data.leethub_hook)
      ? {
          repo: data.leethub_hook.toLowerCase(),
          generation: data.leetogit_auth_attempt,
        }
      : null;
  }
  async function record(initial, kind, details) {
    if (!kinds.has(kind)) return;
    const start = await initial;
    if (!start) return;
    const current = await connection();
    if (!current || current.repo !== start.repo || current.generation !== start.generation) return;
    const clean = value => (typeof value === 'string' ? value.slice(0, 200) : '');
    await LeetoGitContentStorage.recordActivity({
      repo: start.repo,
      generation: start.generation,
      kind,
      problem: clean(details.problem),
      language: clean(details.language),
      runtime: clean(details.runtime),
      submissionId: clean(details.submissionId),
    });
  }
  globalThis.LeetoGitWorkspaceActivity = Object.freeze({ connection, record });
})();
