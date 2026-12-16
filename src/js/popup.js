/* global oAuth2, LeetoGitRegistryView */

(() => {
  'use strict';

  const byId = id => document.getElementById(id);

  const show = id => {
    const element = byId(id);
    if (element) element.style.display = '';
  };

  const hide = id => {
    const element = byId(id);
    if (element) element.style.display = 'none';
  };

  const defaultMessage = 'Time: {time}, Space: {space} - LeetHub';

  let action = false;
  let successTimer;

  const messageInput = byId('custom-commit-msg');

  byId('authenticate').addEventListener('click', () => {
    if (action) oAuth2.begin();
  });

  for (const id of ['welcome_URL', 'hook_URL']) {
    byId(id).href = chrome.runtime.getURL('src/html/dashboard.html#repos');
  }

  function toggleSection(name) {
    const icon = byId(`collapsible-${name}-icon`);

    const container = byId(`collapsible-${name}-container`);

    const opening = getComputedStyle(container).display === 'none';

    container.style.display = opening ? '' : 'none';

    icon.classList.toggle('open', opening);

    icon.setAttribute('aria-expanded', String(opening));

    return opening;
  }

  byId('collapsible-commit-message-icon').addEventListener('click', async () => {
    if (!toggleSection('commit-message')) return;

    const data = await chrome.storage.local.get('custom_commit_message');

    const message = data.custom_commit_message || '';

    messageInput.placeholder = message || defaultMessage;

    messageInput.value = message;
  });

  const preferences = [
    {
      section: 'difficulty',
      input: 'use-difficulty-folder',
      key: 'useDifficultyFolder',
      defaultValue: false,
    },
    {
      section: 'language',
      input: 'use-language-folder',
      key: 'useLanguageFolder',
      defaultValue: false,
    },
    {
      section: 'timestamp',
      input: 'use-timestamp-filename',
      key: 'useTimestampFilename',
      defaultValue: false,
    },
    {
      section: 'solution-post',
      input: 'auto-commit-solution-post',
      key: 'autoCommitSolutionPost',
      defaultValue: true,
    },
  ];

  for (const preference of preferences) {
    const input = byId(preference.input);

    byId(`collapsible-${preference.section}-icon`).addEventListener('click', async () => {
      if (!toggleSection(preference.section)) return;

      const data = await chrome.storage.local.get({
        [preference.key]: preference.defaultValue,
      });

      input.checked = Boolean(data[preference.key]);
    });

    input.addEventListener('change', () => {
      chrome.storage.local.set({
        [preference.key]: input.checked,
      });
    });
  }

  byId('msg-save-btn').addEventListener('click', () => {
    chrome.runtime.sendMessage({
      action: 'customCommitMessageUpdated',
      message: messageInput.value.trim(),
    });

    clearTimeout(successTimer);

    show('success-message');

    successTimer = setTimeout(() => hide('success-message'), 3000);
  });

  byId('msg-reset-btn').addEventListener('click', () => {
    messageInput.value = '';
    messageInput.placeholder = defaultMessage;

    chrome.runtime.sendMessage({
      action: 'customCommitMessageUpdated',
      message: null,
    });
  });

  document.querySelectorAll('.commit-variable').forEach(button => {
    button.addEventListener('click', () => {
      messageInput.value += `{${button.id}} `;
    });
  });

  const registryView = LeetoGitRegistryView.create({
    button: byId('refresh-counts'),
    status: (message, level) => {
      const node = byId('refresh-status');

      node.hidden = false;
      LeetoGitFeedback.show(node, message, level);
    },
  });

  function showAuthentication() {
    action = true;
    hide('commit_mode');
    hide('hook_mode');
    show('auth_mode');
  }

  function renderRepository(repository) {
    const container = byId('repo_url');

    if (typeof repository !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
      container.textContent = 'No repository connected';
      return;
    }

    const link = document.createElement('a');

    link.href = `https://github.com/${repository}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = repository;
    link.style.color = 'cadetblue';
    link.style.fontSize = '0.8em';

    container.replaceChildren(link);
  }

  function showVerificationFailure(data, message) {
    if (data.mode_type === 'commit' && data.leethub_hook) {
      show('commit_mode');

      renderRepository(data.leethub_hook);

      const status = byId('refresh-status');
      status.hidden = false;
      LeetoGitFeedback.show(status, message, 'error');

      return;
    }

    show('hook_mode');
  }

  async function initialize() {
    const workspace = await chrome.runtime.sendMessage({
      action: 'leetogitGetWorkspaceState',
    });
    if (!workspace?.ok) throw Error(workspace?.error || 'Workspace is unavailable.');
    const data = workspace.result;
    if (!data.leetogit_connection?.connected) {
      showAuthentication();
      return;
    }

    const verification = await chrome.runtime.sendMessage({
      action: 'leetogitVerifyConnection',
    });
    if (!verification?.ok) {
      showVerificationFailure(
        data,
        verification?.error || 'GitHub unavailable. Open workspace to retry.',
      );
      return;
    }

    if (data.mode_type === 'commit') {
      show('commit_mode');
      renderRepository(data.leethub_hook);
      registryView.start();
    } else {
      show('hook_mode');
    }
  }

  initialize().catch(() => {
    showAuthentication();
  });
})();
