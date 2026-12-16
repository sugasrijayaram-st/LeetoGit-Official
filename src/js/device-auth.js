/* LeetoGit - GitHub Device Authentication */
/* global LeetoGitGitHubAppConfig */

const DEVICE_URL = 'https://github.com/login/device/code';

const TOKEN_URL = 'https://github.com/login/oauth/access_token';

const repositoryInput = document.getElementById('repository-name');

const startButton = document.getElementById('start-auth');

const statusText = document.getElementById('status');

const deviceInfo = document.getElementById('device-info');

const userCode = document.getElementById('user-code');

const verificationLink = document.getElementById('verification-link');

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Authorization stopped', 'AbortError'));
      return;
    }

    function cancel() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      reject(new DOMException('Authorization stopped', 'AbortError'));
    }

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, ms);

    signal?.addEventListener('abort', cancel, { once: true });
  });

// Authorization lifecycle
let authorizationController = null;
let authorizationTimer = null;
let authorizationDeadline = 0;
let authorizationExpired = false;

const countdown = document.getElementById('authorization-countdown');

const progress = document.getElementById('authorization-progress');

const cancelButton = document.getElementById('cancel-authorization');

function stopCountdown() {
  clearInterval(authorizationTimer);
  authorizationTimer = null;
}

function updateCountdown() {
  const remaining = Math.max(0, Math.ceil((authorizationDeadline - Date.now()) / 1000));

  const minutes = String(Math.floor(remaining / 60)).padStart(2, '0');

  const seconds = String(remaining % 60).padStart(2, '0');

  countdown.textContent = `${minutes}:${seconds}`;
  progress.value = remaining;

  if (remaining === 0) {
    authorizationExpired = true;
    stopCountdown();
    authorizationController?.abort();
  }
}

function beginCountdown(expiresIn) {
  stopCountdown();

  authorizationDeadline = Date.now() + Math.min(expiresIn, 180) * 1000;

  updateCountdown();
  authorizationTimer = setInterval(updateCountdown, 250);
}

cancelButton.addEventListener('click', () => {
  cancelButton.disabled = true;
  stopCountdown();
  authorizationController?.abort();
  verificationLink.removeAttribute('href');
  deviceInfo.hidden = true;
});
async function postRequest(url, params) {
  const response = await fetch(url, {
    method: 'POST',
    signal: authorizationController?.signal,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(params),
  });

  const data = await response.json();

  if (!response.ok && !data.error) {
    throw new Error(`HTTP ${response.status}`);
  }

  return data;
}

async function pollForToken(device) {
  let interval = Math.max(device.interval || 5, 5);
  const deadline = authorizationDeadline;

  while (Date.now() < deadline && !authorizationController.signal.aborted) {
    await sleep(
      Math.min(interval * 1000, Math.max(0, deadline - Date.now())),
      authorizationController.signal,
    );

    if (authorizationController.signal.aborted)
      throw new DOMException('Authorization stopped', 'AbortError');
    if (Date.now() >= deadline) break;

    const data = await postRequest(TOKEN_URL, {
      client_id: LeetoGitGitHubAppConfig.clientId,
      device_code: device.device_code,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    });

    if (authorizationController.signal.aborted)
      throw new DOMException('Authorization stopped', 'AbortError');
    if (Date.now() >= deadline) break;

    if (data.access_token) {
      return data;
    }

    if (data.error === 'authorization_pending') {
      continue;
    }

    if (data.error === 'slow_down') {
      interval = Math.max(interval + 5, data.interval || 0);
      continue;
    }

    throw new Error(data.error || 'Authentication failed');
  }

  throw new Error('Authorization window expired. Generate a new device code.');
}

async function githubRequest(action, token, repository) {
  const response = await chrome.runtime.sendMessage({
    action,
    token,
    ...(repository ? { repository } : {}),
  });
  if (!response?.ok) throw Error(response?.error || 'GitHub authorization could not be verified.');
  return response;
}

async function chooseRepository(auth, user, retryMessage = '') {
  const panel = document.getElementById('repository-selection');
  const refresh = document.getElementById('refresh-auth-repositories');
  const confirm = document.getElementById('confirm-repository');
  const cancel = document.getElementById('cancel-repository-selection');
  const message = document.getElementById('auth-repository-status');
  const signal = authorizationController.signal;

  panel.hidden = false;
  cancel.disabled = false;

  document.getElementById('authorized-account').textContent = `Authorized as ${user.login}`;

  LeetoGitFeedback.show(
    statusText,
    retryMessage || 'GitHub authorized. Choose a repository.',
    retryMessage ? 'warning' : 'info',
    Boolean(retryMessage),
  );

  const listeners = new AbortController();

  try {
    return await new Promise((resolve, reject) => {
      async function loadRepositories(manual = false) {
        if (signal.aborted) return;

        refresh.disabled = true;
        confirm.disabled = true;
        repositoryInput.disabled = true;

        repositoryInput.replaceChildren(new Option('Loading repositories...', ''));

        LeetoGitFeedback.show(message, 'Checking GitHub repository access...');

        try {
          const result = await githubRequest('leetogitAuthRepositories', auth.access_token);
          const repositories = result.repositories;

          if (signal.aborted) return;

          repositoryInput.replaceChildren(new Option('Select a repository', ''));

          for (const repo of repositories) {
            repositoryInput.append(
              new Option(
                `${repo.full_name} (${repo.private ? 'Private' : 'Public'})`,
                repo.full_name,
              ),
            );
          }

          repositoryInput.disabled = repositories.length === 0;

          LeetoGitFeedback.show(
            message,
            repositories.length
              ? `${repositories.length} writable repositories found.`
              : 'No writable repositories found. Manage access on GitHub and refresh.',
            repositories.length ? 'success' : 'warning',
            manual,
          );
        } catch (error) {
          if (!signal.aborted) LeetoGitFeedback.show(message, error.message, 'error', manual);
        } finally {
          if (!signal.aborted) refresh.disabled = false;
        }
      }

      signal.addEventListener(
        'abort',
        () => {
          reject(new DOMException('Authorization stopped', 'AbortError'));
        },
        { once: true, signal: listeners.signal },
      );

      refresh.addEventListener('click', () => loadRepositories(true), {
        signal: listeners.signal,
      });

      repositoryInput.addEventListener(
        'change',
        () => {
          confirm.disabled = !repositoryInput.value;
        },
        { signal: listeners.signal },
      );

      confirm.addEventListener(
        'click',
        () => {
          if (!repositoryInput.value || signal.aborted) return;

          confirm.disabled = true;
          refresh.disabled = true;
          cancel.disabled = true;
          repositoryInput.disabled = true;

          resolve(repositoryInput.value);
        },
        { signal: listeners.signal },
      );

      cancel.addEventListener(
        'click',
        () => {
          authorizationController.abort();
        },
        { signal: listeners.signal },
      );

      loadRepositories();
    });
  } finally {
    listeners.abort();
  }
}

async function startAuthentication() {
  if (startButton.disabled) return;

  authorizationDeadline = 0;
  authorizationController = new AbortController();
  authorizationExpired = false;

  const controller = authorizationController;
  const signal = controller.signal;
  const panel = document.getElementById('repository-selection');

  cancelButton.disabled = false;
  document.getElementById('copy-feedback').textContent = '';

  startButton.disabled = true;
  panel.hidden = true;
  deviceInfo.hidden = true;

  try {
    const transaction = await chrome.runtime.sendMessage({
      action: 'leetogitBeginAuth',
    });

    if (!transaction?.ok) {
      const error = Error(transaction?.error || 'Could not start authentication.');
      error.code = transaction?.code;
      throw error;
    }

    LeetoGitFeedback.show(statusText, 'Requesting device code...');

    const device = await postRequest(DEVICE_URL, {
      client_id: LeetoGitGitHubAppConfig.clientId,
      scope: 'offline_access',
    });

    if (
      !device.device_code ||
      !device.user_code ||
      !Number.isFinite(device.expires_in) ||
      device.expires_in <= 0
    ) {
      throw Error(device.error || 'Unable to obtain device code');
    }

    userCode.textContent = device.user_code;
    verificationLink.href = 'https://github.com/login/device';

    beginCountdown(device.expires_in);
    deviceInfo.hidden = false;

    LeetoGitFeedback.show(statusText, 'Complete authorization on GitHub.');

    const auth = await pollForToken(device);

    stopCountdown();
    cancelButton.disabled = true;
    deviceInfo.hidden = true;
    verificationLink.removeAttribute('href');
    userCode.textContent = '';

    if (!Number.isSafeInteger(auth.expires_in) || auth.expires_in <= 0) {
      throw Error('GitHub did not provide a valid access token lifetime.');
    }

    const userResponse = await githubRequest('leetogitAuthUser', auth.access_token);
    const user = userResponse.user;

    startButton.textContent = 'GitHub authorized';

    let retryMessage = '';
    while (true) {
      const repository = await chooseRepository(auth, user, retryMessage);

      LeetoGitFeedback.show(statusText, 'Verifying repository access...');

      if (signal.aborted) {
        throw Error('Authorization expired or cancelled. Start again.');
      }

      // Recheck installation membership before saving the destination.
      const authorizedResult = await githubRequest('leetogitAuthRepositories', auth.access_token);
      const authorized = authorizedResult.repositories;

      if (!authorized.some(repo => repo.full_name.toLowerCase() === repository.toLowerCase())) {
        throw Error('Repository access changed. Authorize again.');
      }

      signal.throwIfAborted();

      const result = await chrome.runtime.sendMessage({
        action: 'leetogitFinishAuth',
        attempt: transaction.attempt,
        auth,
        username: user.login,
        userId: user.id,
        repository,
      });

      if (result?.code === 'LEETOGIT_SYNC_BUSY') {
        retryMessage =
          'GitHub is authorized. Finish the active LeetoGit submission or upload, then select your repository and verify again. No new code is needed.';
        continue;
      }
      if (!result?.ok) {
        throw Error(result?.error || 'Could not save connection.');
      }
      break;
    }

    panel.hidden = true;

    LeetoGitFeedback.show(statusText, `Successfully connected as ${user.login}!`, 'success');
    document.getElementById('auth-instructions').hidden = true;

    startButton.textContent = 'Connected';
    document.getElementById('continue-workspace').hidden = false;
  } catch (error) {
    if (authorizationController !== controller) return;
    stopCountdown();

    const authenticationError = authorizationExpired
      ? Error('Authorization window expired. Generate a new device code.')
      : error.name === 'AbortError'
        ? Error('Authorization cancelled.')
        : error;

    authorizationController.abort();
    authorizationDeadline = 0;

    verificationLink.removeAttribute('href');
    userCode.textContent = '';

    panel.hidden = true;
    deviceInfo.hidden = true;

    startButton.textContent = 'Generate new code';
    startButton.disabled = false;

    const cancelled = authenticationError.message === 'Authorization cancelled.';
    LeetoGitFeedback.show(
      statusText,
      authenticationError.code === 'LEETOGIT_SYNC_BUSY'
        ? `${authenticationError.message} Then click Generate new code.`
        : cancelled
          ? authenticationError.message
          : `Authentication failed: ${authenticationError.message}`,
      authenticationError.code === 'LEETOGIT_SYNC_BUSY' ? 'warning' : cancelled ? 'info' : 'error',
      !cancelled,
    );
  }
}

startButton.addEventListener('click', startAuthentication);

// Copy GitHub device code
document.getElementById('copy-device-code').addEventListener('click', async () => {
  const code = userCode.textContent.trim();
  const feedback = document.getElementById('copy-feedback');

  if (!code || deviceInfo.hidden) return;

  try {
    await navigator.clipboard.writeText(code);
    LeetoGitFeedback.show(feedback, 'Code copied successfully.', 'success');
  } catch {
    LeetoGitFeedback.show(
      feedback,
      'Could not copy automatically. Select and copy the code manually.',
      'warning',
      true,
    );
  }
});
