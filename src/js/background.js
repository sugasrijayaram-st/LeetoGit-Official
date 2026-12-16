/* LeetoGit - Background Service Worker */
/* global LeetoGitCredentialManager, LeetoGitGitHubAppConfig */
let storageAccessReady;
try {
  storageAccessReady =
    typeof chrome.storage.local.setAccessLevel === 'function'
      ? chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).then(
          () => true,
          () => false,
        )
      : Promise.resolve(false);
} catch {
  storageAccessReady = Promise.resolve(false);
}

importScripts(
  'date-utils.js',
  'problem-registry.js',
  'repository-history.js',
  'repository-switch.js',
  'sync-coordinator.js',
  'page-health.js',
  'github-app-config.js',
  'credential-manager.js',
  'authorized-repositories.js',
  'github-operations.js',
  'github-message-policy.js',
  'github-request-policy.js',
  'github-dispatch.js',
);

const credentialManager = LeetoGitCredentialManager.create({
  storage: chrome.storage.local,
  clientId: LeetoGitGitHubAppConfig.clientId,
  accessRestrictionReady: storageAccessReady,
  request: (url, options) => globalThis.fetch(url, options),
});
void credentialManager.ready().catch(error => {
  console.error('[LeetoGit] GitHub credential storage is unavailable:', error.code);
});

// Internal GitHub operations. Never expose credentials to message callers.
const backgroundGitHub = LeetoGitGitHubOperations.create({
  readConnection: keys => chrome.storage.local.get(keys),
  credentialManager,
});

// Serialize registry refreshes across extension pages. Existing stats/SHA cache is untouched.
let registryQueue = Promise.resolve();
const syncCoordinator = LeetoGitSyncCoordinator.create({
  session: chrome.storage.session,
  local: chrome.storage.local,
  tabs: chrome.tabs,
  extensionId: chrome.runtime.id,
  credentialManager,
  uuid: () => crypto.randomUUID(),
});
async function readGitHubConnection() {
  const [identity, state] = await Promise.all([
    credentialManager.getIdentity(),
    chrome.storage.local.get([
      'leethub_hook',
      'leethub_username',
      'leethub_user_id',
      'mode_type',
      'leetogit_auth_attempt',
      'leetogit_recent_repositories',
    ]),
  ]);
  if (
    !identity.connected ||
    identity.connectionGeneration !== state.leetogit_auth_attempt ||
    typeof state.leethub_hook !== 'string'
  ) {
    throw Error('No GitHub connection. Reconnect GitHub first.');
  }
  return { identity, state };
}
async function githubApiResponse(path, generation, signal) {
  try {
    return await credentialManager.authorizedFetch(
      `https://api.github.com${path}`,
      {
        headers: { Accept: 'application/vnd.github+json' },
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(20000)])
          : AbortSignal.timeout(20000),
      },
      generation,
    );
  } catch (error) {
    if (/failed to fetch|networkerror|load failed/i.test(String(error?.message ?? error))) {
      throw Error('GitHub unavailable. Open workspace to retry.');
    }
    throw error;
  }
}
async function githubApiRequest(path, generation, signal) {
  const response = await githubApiResponse(path, generation, signal);
  if (!response.ok) throw Error(`GitHub returned HTTP ${response.status}`);
  return response.json();
}
async function listRepositoriesForConnection(generation) {
  return LeetoGitAuthorizedRepositories.listWithRequest((path, signal) =>
    githubApiResponse(path, generation, signal),
  );
}
async function notifyContentConnectionChanged() {
  const tabs = await chrome.tabs.query({
    url: ['https://leetcode.com/*', 'https://leetcode.cn/*'],
  });
  const snapshot = await contentConnectionSnapshot();
  await Promise.all(
    tabs.map(tab =>
      chrome.tabs
        .sendMessage(tab.id, { action: 'leetogitConnectionSnapshot', snapshot })
        .catch(() => {}),
    ),
  );
}
function queueConnectionWork(task) {
  const pending = registryQueue.then(task);
  registryQueue = pending.catch(() => {});
  return pending;
}
// The older background GitHub dispatcher must also be serialized with switches.
LeetoGitGitHubDispatch.register(chrome.runtime, backgroundGitHub, (task, sender, connection) =>
  queueConnectionWork(async () => {
    await syncCoordinator.assertOwner(sender, connection.repo, connection.generation);
    return task();
  }),
);
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (!['leetogitAcquireSync', 'leetogitReleaseSync'].includes(request?.action)) return;
  const pending = queueConnectionWork(() =>
    request.action === 'leetogitAcquireSync'
      ? syncCoordinator.acquire(request, sender)
      : syncCoordinator.release(request, sender),
  );
  pending.then(sendResponse, error =>
    sendResponse({ ok: false, error: error.message, code: error.code }),
  );
  return true;
});
async function refreshProblemRegistry() {
  const [identity, connection] = await Promise.all([
    credentialManager.getIdentity(),
    chrome.storage.local.get(['leethub_hook', 'leetogit_auth_attempt']),
  ]);
  const { leethub_hook: repo } = connection;
  if (
    !identity.connected ||
    identity.connectionGeneration !== connection.leetogit_auth_attempt ||
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo || '')
  )
    throw Error('Reconnect GitHub first');
  async function request(path) {
    const response = await credentialManager.authorizedFetch(
      `https://api.github.com${path}`,
      {
        headers: { Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(20000),
      },
      identity.connectionGeneration,
    );
    if (!response.ok) throw Error(`GitHub returned HTTP ${response.status}`);
    return response.json();
  }
  const info = await request(`/repos/${repo}`);
  if (
    !Number.isSafeInteger(info?.id) ||
    info.id <= 0 ||
    typeof info.full_name !== 'string' ||
    info.full_name.toLowerCase() !== repo.toLowerCase()
  ) {
    throw Error('GitHub repository identity could not be verified');
  }
  const branch = info.default_branch;
  if (typeof branch !== 'string' || !branch)
    throw Error('GitHub repository has no selected branch');
  const key = LeetoGitRegistry.storageKey(repo, branch);
  const tree = await request(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
  const previous = (await chrome.storage.local.get([key]))[key];
  const registry = await LeetoGitRegistry.buildRegistry(
    tree,
    sha => request(`/repos/${repo}/git/blobs/${encodeURIComponent(sha)}`),
    previous?.readmeDifficulties || {},
  );
  const latest = await chrome.storage.local.get(['leethub_hook', 'leetogit_auth_attempt']);
  const latestIdentity = await credentialManager.getIdentity();
  if (
    latest.leethub_hook !== repo ||
    latest.leetogit_auth_attempt !== identity.connectionGeneration ||
    latestIdentity.connectionGeneration !== identity.connectionGeneration
  ) {
    throw Error('Connection changed during registry refresh');
  }
  const snapshot = {
    ...registry,
    repo: repo.toLowerCase(),
    repositoryId: info.id,
    branch,
    refreshedAt: new Date().toISOString(),
  };
  // Publish the verified count independently from legacy SHA bookkeeping.
  const active = {
    repo: snapshot.repo,
    repositoryId: info.id,
    branch,
    treeSha: snapshot.treeSha,
    counts: snapshot.counts,
    refreshedAt: snapshot.refreshedAt,
  };
  await chrome.storage.local.set({ [key]: snapshot, leetogit_registry_active: active });
  return snapshot;
}

const handleMessage = (request, sender, sendResponse) => {
  if (!request) return;
  if (request.action === 'customCommitMessageUpdated') {
    chrome.storage.local.set({ custom_commit_message: request.message });
  }
  if (request.action === 'leetogitRefreshRegistry' && sender?.id === chrome.runtime.id) {
    const pending = registryQueue.then(refreshProblemRegistry);
    registryQueue = pending.catch(() => {});
    pending.then(
      registry => sendResponse({ ok: true, registry }),
      error => sendResponse({ ok: false, error: error.message }),
    );
    return true;
  }
};

chrome.runtime.onMessage.addListener(handleMessage);

// History is read-only and must not occupy the submission/switch queue.
let historyService;
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request?.action !== 'leetogitRefreshRepositoryHistory' || sender?.id !== chrome.runtime.id)
    return;
  const dashboardUrl = chrome.runtime.getURL('src/html/dashboard.html');
  const popupUrl = chrome.runtime.getURL('src/html/popup.html');
  const dashboardSender = sender.url === dashboardUrl || sender.url?.startsWith(dashboardUrl + '#');
  if (!dashboardSender && sender.url !== popupUrl) return;
  historyService ||= LeetoGitRepositoryHistory.create({
    storage: chrome.storage.local,
    credentialManager,
    onChanged: chrome.storage.onChanged,
  });
  historyService.refresh().then(
    history => sendResponse({ ok: true, history }),
    error => sendResponse({ ok: false, error: error.message }),
  );
  return true;
});

// Serialize destination changes with registry refreshes.
async function switchWorkspaceRepository(name) {
  const helper = LeetoGitRepositorySwitch;
  if (!helper.valid(name)) throw Error('Enter a valid owner/repository name.');
  const { identity, state: before } = await readGitHubConnection();
  await syncCoordinator.ensureIdle();
  const repo = await githubApiRequest(
    `/repos/${name}`,
    identity.connectionGeneration,
    AbortSignal.timeout(20000),
  );
  if (
    !helper.valid(repo.full_name) ||
    repo.permissions?.push !== true ||
    repo.archived ||
    repo.disabled
  )
    throw Error('An accessible, writable, non-archived repository is required.');
  const authorized = await listRepositoriesForConnection(identity.connectionGeneration);

  if (!authorized.some(item => item.full_name.toLowerCase() === repo.full_name.toLowerCase())) {
    throw Error(
      'Repository is not authorized for LeetoGit. Manage GitHub repository access and refresh.',
    );
  }

  const { identity: latestIdentity, state: after } = await readGitHubConnection();
  if (
    latestIdentity.connectionGeneration !== identity.connectionGeneration ||
    before.leethub_hook !== after.leethub_hook
  )
    throw Error('Connection changed. Retry repository selection.');
  await syncCoordinator.ensureIdle();

  const changed = before.leethub_hook?.toLowerCase() !== repo.full_name.toLowerCase();
  await credentialManager.changeConnection(
    crypto.randomUUID(),
    helper.destination(repo.full_name, after),
  );
  await notifyContentConnectionChanged();
  return { ok: true, repository: repo.full_name, changed };
}
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (
    request?.action !== 'leetogitSwitchRepository' ||
    sender?.id !== chrome.runtime.id ||
    (sender?.url !== chrome.runtime.getURL('src/html/dashboard.html') &&
      !sender?.url?.startsWith(chrome.runtime.getURL('src/html/dashboard.html') + '#'))
  )
    return;
  const pending = registryQueue.then(() => switchWorkspaceRepository(request.repository));
  registryQueue = pending.catch(() => {});
  pending.then(sendResponse, error => sendResponse({ ok: false, error: error.message }));
  return true;
});

/* First-install onboarding */
chrome.runtime.onInstalled.addListener(details => {
  if (details.reason !== 'install') return;

  chrome.tabs
    .create({
      url: chrome.runtime.getURL('src/html/onboarding.html'),
      active: true,
    })
    .catch(error => {
      console.warn('[LeetoGit] Could not open onboarding:', error.message);
    });
});

// Local GitHub session management
async function disconnectGitHub() {
  await syncCoordinator.ensureIdle();

  await credentialManager.disconnect({
    leetogit_auth_attempt: crypto.randomUUID(),
    leetogit_auth_transaction: null,
    leethub_username: null,
    leethub_user_id: null,
    leethub_hook: null,
    leetogit_registry_active: null,
    repo: null,
    mode_type: null,
    pipe_leethub: false,
    isSync: true,
    stats: {
      solved: 0,
      easy: 0,
      medium: 0,
      hard: 0,
      shas: {},
    },
  });

  await notifyContentConnectionChanged();
  return { ok: true };
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  const dashboardUrl = chrome.runtime.getURL('src/html/dashboard.html');

  if (
    request?.action !== 'leetogitDisconnectGitHub' ||
    sender?.id !== chrome.runtime.id ||
    !(sender.url === dashboardUrl || sender.url?.startsWith(dashboardUrl + '#'))
  )
    return;

  const pending = registryQueue.then(disconnectGitHub);
  registryQueue = pending.catch(() => {});

  pending.then(sendResponse, error =>
    sendResponse({
      ok: false,
      error: error.message,
    }),
  );

  return true;
});

// Authorized repository discovery
async function listAuthorizedRepositories() {
  const { identity } = await readGitHubConnection();
  const repositories = await listRepositoriesForConnection(identity.connectionGeneration);
  const latest = await credentialManager.getIdentity();
  if (latest.connectionGeneration !== identity.connectionGeneration) {
    throw Error('GitHub connection changed. Refresh again.');
  }

  return repositories;
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request?.action !== 'leetogitListRepositories' || sender?.id !== chrome.runtime.id) return;

  const url = chrome.runtime.getURL('src/html/dashboard.html');

  if (sender.url !== url && !sender.url?.startsWith(url + '#')) return;

  listAuthorizedRepositories().then(
    repositories =>
      sendResponse({
        ok: true,
        repositories,
      }),
    error =>
      sendResponse({
        ok: false,
        error: error.message,
      }),
  );

  return true;
});

// Authentication transaction management
async function beginAuthenticationAttempt() {
  await credentialManager.ready();
  await syncCoordinator.ensureIdle();
  const attempt = crypto.randomUUID();

  await chrome.storage.local.set({
    leetogit_auth_transaction: attempt,
  });

  return { ok: true, attempt };
}

function validTemporaryToken(token) {
  return typeof token === 'string' && token.length > 0 && token.length <= 8192;
}

async function temporaryGitHubResponse(path, token) {
  return fetch(`https://api.github.com${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
    },
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  });
}

async function temporaryGitHubRequest(path, token) {
  const response = await temporaryGitHubResponse(path, token);
  if (!response.ok) {
    if (response.status === 401) throw Error('GitHub authorization was denied. Authorize again.');
    throw Error(`GitHub returned HTTP ${response.status}`);
  }
  return response.json();
}

async function authenticationUser(token) {
  if (!validTemporaryToken(token)) throw Error('Invalid GitHub authorization response.');
  const user = await temporaryGitHubRequest('/user', token);
  if (
    !Number.isSafeInteger(user?.id) ||
    user.id <= 0 ||
    typeof user.login !== 'string' ||
    !user.login
  )
    throw Error('GitHub returned an invalid account response.');
  return { login: user.login, id: user.id };
}

async function authenticationRepositories(token) {
  if (!validTemporaryToken(token)) throw Error('Invalid GitHub authorization response.');
  return LeetoGitAuthorizedRepositories.listWithRequest(path =>
    temporaryGitHubResponse(path, token),
  );
}

async function finishAuthenticationAttempt(request) {
  const helper = LeetoGitRepositorySwitch;

  if (
    !request.auth ||
    !validTemporaryToken(request.auth.access_token) ||
    typeof request.username !== 'string' ||
    !request.username ||
    !Number.isSafeInteger(request.userId) ||
    request.userId <= 0 ||
    !helper.valid(request.repository)
  ) {
    throw Error('Invalid or expired GitHub connection.');
  }

  await syncCoordinator.ensureIdle();

  const previous = await chrome.storage.local.get([
    'leetogit_auth_transaction',
    'leethub_hook',
    'leetogit_recent_repositories',
  ]);

  if (!request.attempt || previous.leetogit_auth_transaction !== request.attempt) {
    throw Error('Authentication attempt replaced. Start again.');
  }

  const user = await authenticationUser(request.auth.access_token);
  if (user.login.toLowerCase() !== request.username.toLowerCase() || user.id !== request.userId) {
    throw Error('GitHub account changed during authorization. Start again.');
  }

  const repository = await temporaryGitHubRequest(
    `/repos/${request.repository}`,
    request.auth.access_token,
  );
  if (
    !helper.valid(repository?.full_name) ||
    repository.full_name.toLowerCase() !== request.repository.toLowerCase() ||
    repository.permissions?.push !== true ||
    repository.archived ||
    repository.disabled
  ) {
    throw Error('An accessible, writable, non-archived repository is required.');
  }
  const authorized = await authenticationRepositories(request.auth.access_token);
  if (
    !authorized.some(item => item.full_name.toLowerCase() === repository.full_name.toLowerCase())
  ) {
    throw Error('Repository is not authorized for LeetoGit. Manage GitHub repository access.');
  }

  const generation = crypto.randomUUID();
  await credentialManager.saveAuthentication({
    response: request.auth,
    accountLogin: user.login,
    accountId: user.id,
    connectionGeneration: generation,
    connectionState: {
      ...helper.destination(request.repository, previous),
      leethub_username: user.login,
      leethub_user_id: user.id,
      leetogit_auth_attempt: generation,
      leetogit_auth_transaction: null,
      pipe_leethub: false,
    },
  });

  await notifyContentConnectionChanged();
  return { ok: true };
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (
    ![
      'leetogitBeginAuth',
      'leetogitFinishAuth',
      'leetogitAuthUser',
      'leetogitAuthRepositories',
    ].includes(request?.action) ||
    sender?.id !== chrome.runtime.id ||
    sender.url !== chrome.runtime.getURL('src/html/device-auth.html')
  )
    return;

  const pending =
    request.action === 'leetogitAuthUser'
      ? authenticationUser(request.token).then(user => ({ ok: true, user }))
      : request.action === 'leetogitAuthRepositories'
        ? authenticationRepositories(request.token).then(repositories => ({
            ok: true,
            repositories,
          }))
        : registryQueue.then(() =>
            request.action === 'leetogitBeginAuth'
              ? beginAuthenticationAttempt()
              : finishAuthenticationAttempt(request),
          );

  if (['leetogitBeginAuth', 'leetogitFinishAuth'].includes(request.action)) {
    registryQueue = pending.catch(() => {});
  }

  pending.then(sendResponse, error =>
    sendResponse({
      ok: false,
      error: error.message,
      code: error.code,
    }),
  );

  return true;
});

// GitHub connection verification
async function verifyGitHubConnection() {
  const { identity, state } = await readGitHubConnection();
  const repository = state.leethub_hook;

  if (!LeetoGitRepositorySwitch.valid(repository)) {
    throw Error('No valid repository selected.');
  }

  let user;
  try {
    user = await githubApiRequest(
      '/user',
      identity.connectionGeneration,
      AbortSignal.timeout(20000),
    );
  } catch (error) {
    if (error?.message === 'GitHub returned HTTP 401') {
      throw Error('GitHub authorization is invalid or revoked. Reconnect GitHub.');
    }
    throw error;
  }
  if (
    !Number.isSafeInteger(user?.id) ||
    user.id !== identity.accountId ||
    typeof user.login !== 'string' ||
    !user.login
  ) {
    throw Error('The authenticated GitHub account changed. Reconnect GitHub.');
  }
  const repo = await githubApiRequest(
    `/repos/${repository}`,
    identity.connectionGeneration,
    AbortSignal.timeout(20000),
  );

  if (
    !LeetoGitRepositorySwitch.valid(repo.full_name) ||
    repo.full_name.toLowerCase() !== repository.toLowerCase() ||
    repo.permissions?.push !== true ||
    repo.archived ||
    repo.disabled
  ) {
    throw Error('Repository is no longer writable.');
  }

  const authorized = await listRepositoriesForConnection(identity.connectionGeneration);

  if (!authorized.some(item => item.full_name.toLowerCase() === repository.toLowerCase())) {
    throw Error('Repository access has been removed. Manage GitHub repository access.');
  }

  const { identity: latestIdentity, state: latestState } = await readGitHubConnection();
  if (
    latestIdentity.connectionGeneration !== identity.connectionGeneration ||
    latestState.leethub_hook !== repository
  ) {
    throw Error('Connection changed during verification. Retry.');
  }

  return {
    ok: true,
    username: user.login,
    repository: repo.full_name,
    visibility: repo.private === true ? 'Private' : repo.private === false ? 'Public' : 'Unknown',
    branch: repo.default_branch || 'Unknown',
    verifiedAt: new Date().toISOString(),
  };
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request?.action !== 'leetogitVerifyConnection' || sender?.id !== chrome.runtime.id) return;

  const url = chrome.runtime.getURL('src/html/dashboard.html');
  const popupUrl = chrome.runtime.getURL('src/html/popup.html');

  if (sender.url !== url && !sender.url?.startsWith(url + '#') && sender.url !== popupUrl) return;

  // Read-only check; do not delay repository mutations or registry refreshes.
  verifyGitHubConnection().then(sendResponse, error =>
    sendResponse({
      ok: false,
      error: error.message,
    }),
  );

  return true;
});

const contentReadableKeys = new Set([
  'custom_commit_message',
  'dontShowToolTip',
  'stats',
  'leetogit_sync_enabled',
  'useTimestampFilename',
  'useDifficultyFolder',
  'useLanguageFolder',
  'autoCommitSolutionPost',
  'leethub_hook',
  'mode_type',
  'leetogit_auth_attempt',
]);
const contentWritableKeys = new Set(['stats', 'dontShowToolTip']);
function isContentScriptSender(sender) {
  if (sender?.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab) return false;
  try {
    const url = new URL(sender.url);
    return (
      ['https://leetcode.com', 'https://leetcode.cn'].includes(url.origin) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}
function validContentStorageKey(key) {
  return contentReadableKeys.has(key) || /^[a-z0-9][a-z0-9-]{0,119}$/i.test(key);
}
async function getContentStorage(keys, sender) {
  if (!isContentScriptSender(sender)) throw Error('Content storage request is not permitted.');
  const requested = typeof keys === 'string' ? [keys] : keys;
  if (
    !Array.isArray(requested) ||
    requested.length > 32 ||
    !requested.every(key => typeof key === 'string' && validContentStorageKey(key))
  ) {
    throw Error('Content storage request is not permitted.');
  }
  return chrome.storage.local.get(requested);
}
function validateContentStats(stats) {
  return (
    stats !== null &&
    typeof stats === 'object' &&
    !Array.isArray(stats) &&
    Number.isSafeInteger(stats.solved) &&
    stats.solved >= 0 &&
    ['easy', 'medium', 'hard'].every(key => Number.isSafeInteger(stats[key]) && stats[key] >= 0) &&
    stats.shas !== null &&
    typeof stats.shas === 'object' &&
    !Array.isArray(stats.shas) &&
    JSON.stringify(stats).length <= 2_000_000
  );
}
async function setContentStorage(items, sender) {
  if (
    !isContentScriptSender(sender) ||
    items === null ||
    typeof items !== 'object' ||
    Array.isArray(items) ||
    Object.keys(items).length === 0 ||
    Object.keys(items).length > 16
  ) {
    throw Error('Content storage request is not permitted.');
  }
  for (const [key, value] of Object.entries(items)) {
    if (contentWritableKeys.has(key)) {
      if (key === 'stats' && !validateContentStats(value)) {
        throw Error('Content storage request is not permitted.');
      }
      if (key === 'dontShowToolTip' && typeof value !== 'boolean') {
        throw Error('Content storage request is not permitted.');
      }
      continue;
    }
    if (
      !/^[a-z0-9][a-z0-9-]{0,119}$/i.test(key) ||
      typeof value !== 'string' ||
      !/^\d{1,32}$/.test(value)
    ) {
      throw Error('Content storage request is not permitted.');
    }
  }
  await chrome.storage.local.set(items);
  return { ok: true };
}
async function contentConnectionSnapshot() {
  const [identity, state] = await Promise.all([
    credentialManager.getIdentity(),
    chrome.storage.local.get([
      'leethub_hook',
      'mode_type',
      'leetogit_auth_attempt',
      'leetogit_sync_enabled',
    ]),
  ]);
  const connected =
    identity.connected &&
    identity.connectionGeneration === state.leetogit_auth_attempt &&
    typeof state.leethub_hook === 'string';
  return {
    connected,
    leethub_hook: connected ? state.leethub_hook : null,
    mode_type: connected ? state.mode_type : null,
    leetogit_auth_attempt: connected ? identity.connectionGeneration : null,
    leetogit_sync_enabled: state.leetogit_sync_enabled,
    accountLogin: connected ? identity.accountLogin : null,
    accountId: connected ? identity.accountId : null,
    authStatus: connected ? identity.status : 'disconnected',
  };
}
async function recordContentActivity(event, sender) {
  if (
    !isContentScriptSender(sender) ||
    !event ||
    typeof event !== 'object' ||
    Array.isArray(event) ||
    ![
      'success',
      'updated',
      'unchanged',
      'repaired',
      'metadata',
      'failure',
      'rejected',
      'unverified',
    ].includes(event.kind) ||
    typeof event.repo !== 'string' ||
    typeof event.generation !== 'string'
  ) {
    throw Error('Activity record is not permitted.');
  }
  const connection = await contentConnectionSnapshot();
  if (
    !connection.connected ||
    connection.leethub_hook.toLowerCase() !== event.repo.toLowerCase() ||
    connection.leetogit_auth_attempt !== event.generation
  ) {
    throw Error('GitHub connection changed while recording activity.');
  }
  const clean = value => (typeof value === 'string' ? value.slice(0, 200) : '');
  const activity = {
    repo: event.repo.toLowerCase(),
    at: new Date().toISOString(),
    kind: event.kind,
    problem: clean(event.problem),
    language: clean(event.language),
    runtime: clean(event.runtime),
    submissionId: clean(event.submissionId),
  };
  await chrome.storage.local.set({
    [`leetogit_activity_v1:${crypto.randomUUID()}`]: activity,
  });
  return { ok: true };
}
async function workspaceState(sender) {
  const dashboardUrl = chrome.runtime.getURL('src/html/dashboard.html');
  const popupUrl = chrome.runtime.getURL('src/html/popup.html');
  if (
    sender?.id !== chrome.runtime.id ||
    !(
      sender.url === popupUrl ||
      sender.url === dashboardUrl ||
      sender.url?.startsWith(dashboardUrl + '#')
    )
  ) {
    throw Error('Workspace request is not permitted.');
  }
  await credentialManager.ready();
  const [state, identity] = await Promise.all([
    chrome.storage.local.get(null),
    credentialManager.getIdentity(),
  ]);
  for (const key of [
    LeetoGitCredentialManager.storageKey,
    'leethub_token',
    'leethub_refresh_token',
    'leetogit_refresh_token',
    'leetogit_token_expires_at',
    'leetogit_refresh_token_expires_at',
  ]) {
    delete state[key];
  }
  state.leetogit_connection = {
    connected: identity.connected,
    status: identity.status,
    accountLogin: identity.accountLogin,
    accountId: identity.accountId,
    connectionGeneration: identity.connectionGeneration,
  };
  return state;
}
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (!request) return;
  let pending;
  if (request.action === 'leetogitGetContentStorage') {
    pending = getContentStorage(request.keys, sender);
  } else if (request.action === 'leetogitSetContentStorage') {
    pending = setContentStorage(request.items, sender);
  } else if (request.action === 'leetogitGetContentConnection') {
    pending = isContentScriptSender(sender)
      ? contentConnectionSnapshot()
      : Promise.reject(Error('Content connection request is not permitted.'));
  } else if (request.action === 'leetogitRecordContentActivity') {
    pending = recordContentActivity(request.event, sender);
  } else if (request.action === 'leetogitGetWorkspaceState') {
    pending = workspaceState(sender);
  } else if (request.action === 'leetogitVerifySyncLease') {
    pending =
      isContentScriptSender(sender) &&
      typeof request.repo === 'string' &&
      typeof request.generation === 'string'
        ? syncCoordinator.assertOwner(sender, request.repo, request.generation)
        : Promise.reject(Error('Synchronization request is not permitted.'));
  } else {
    return;
  }
  Promise.resolve(pending).then(
    result => sendResponse({ ok: true, result }),
    error => sendResponse({ ok: false, error: error.message }),
  );
  return true;
});

/* Remove obsolete connection data from Chrome synchronized storage. */
async function purgeLegacySyncedCredentials() {
  const keys = ['leethub_token', 'leethub_username', 'leethub_hook', 'pipe_leethub', 'mode_type'];

  try {
    await chrome.storage.sync.remove(keys);
    return true;
  } catch {
    console.warn('[LeetoGit] Could not remove legacy synchronized connection data.');

    return false;
  }
}

chrome.runtime.onInstalled.addListener(details => {
  if (details.reason === 'install' || details.reason === 'update') {
    void purgeLegacySyncedCredentials();
  }
});

chrome.runtime.onStartup.addListener(() => {
  void purgeLegacySyncedCredentials();
});

// Only navigation reloads share the connection queue; read-only health checks do not.
globalThis.LeetoGitPageHealth?.install(chrome, undefined, task =>
  queueConnectionWork(async () => {
    await syncCoordinator.ensureIdle();
    return task();
  }),
);
