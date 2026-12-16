/* LeetoGit - Shared preference defaults */
(() => {
  'use strict';

  const defaults = Object.freeze({
    leetogit_sync_enabled: true,
    useDifficultyFolder: false,
    useLanguageFolder: false,
    useTimestampFilename: false,
    autoCommitSolutionPost: true,
    leetogit_reduce_motion: false,
    leetogit_theme: null,
    custom_commit_message: null,
  });

  globalThis.LeetoGitPreferences = Object.freeze({
    defaults,

    async reset() {
      await chrome.storage.local.set({ ...defaults });
    },
  });
})();

// Shared reset action
(() => {
  const button = document.getElementById('reset-preferences');
  const status = document.getElementById('reset-preferences-status');

  if (!button || !status) return;

  button.addEventListener('click', async () => {
    if (!confirm('Restore default preferences? Your connection and history will remain unchanged.'))
      return;

    button.disabled = true;

    try {
      await LeetoGitPreferences.reset();

      const fields = {
        'sync-enabled': 'leetogit_sync_enabled',
        'use-difficulty-folder': 'useDifficultyFolder',
        'use-language-folder': 'useLanguageFolder',
        'use-timestamp-filename': 'useTimestampFilename',
        'auto-commit-solution-post': 'autoCommitSolutionPost',
      };

      for (const [id, key] of Object.entries(fields)) {
        const field = document.getElementById(id);

        if (field) {
          field.checked = LeetoGitPreferences.defaults[key];
        }
      }

      for (const id of ['custom-commit-msg', 'commit']) {
        const field = document.getElementById(id);

        if (field) {
          field.value = '';
          field.placeholder = 'Time: {time}, Space: {space}';
        }
      }

      globalThis.LeetoGitFeedback?.show(status, 'Default preferences restored.', 'success');
      if (!globalThis.LeetoGitFeedback) status.textContent = 'Default preferences restored.';
    } catch {
      globalThis.LeetoGitFeedback?.show(
        status,
        'Could not restore preferences. Please retry.',
        'error',
        true,
      );
      if (!globalThis.LeetoGitFeedback)
        status.textContent = 'Could not restore preferences. Please retry.';
    } finally {
      button.disabled = false;
    }
  });
})();

// Shared popup preference updates
(() => {
  const defaults = LeetoGitPreferences.defaults;

  const fields = {
    'sync-enabled': 'leetogit_sync_enabled',
    'use-difficulty-folder': 'useDifficultyFolder',
    'use-language-folder': 'useLanguageFolder',
    'use-timestamp-filename': 'useTimestampFilename',
    'auto-commit-solution-post': 'autoCommitSolutionPost',
  };

  function apply(data) {
    for (const [id, key] of Object.entries(fields)) {
      const field = document.getElementById(id);

      if (field) {
        field.checked = data[key] ?? defaults[key];
      }
    }

    const template = document.getElementById('custom-commit-msg');

    if (template && document.activeElement !== template) {
      template.value = data.custom_commit_message || '';
    }
  }

  async function refresh() {
    const data = await chrome.storage.local.get(Object.keys(defaults));
    apply(data);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;

    if (Object.keys(changes).some(key => Object.hasOwn(defaults, key))) {
      refresh().catch(() => {});
    }
  });

  refresh().catch(() => {});
})();

// Automatic synchronization preference
(() => {
  const toggle = document.getElementById('sync-enabled');
  const status = document.getElementById('sync-preference-status');

  if (!toggle || !status) return;

  async function refresh() {
    const data = await chrome.storage.local.get({
      leetogit_sync_enabled: true,
    });

    toggle.checked = data.leetogit_sync_enabled !== false;

    const message = toggle.checked
      ? 'Automatic synchronization active.'
      : 'Automatic synchronization paused. Manual push is available.';
    if (globalThis.LeetoGitFeedback)
      LeetoGitFeedback.show(status, message, toggle.checked ? 'info' : 'warning');
    else status.textContent = message;
  }

  toggle.addEventListener('change', async () => {
    toggle.disabled = true;

    try {
      await chrome.storage.local.set({
        leetogit_sync_enabled: toggle.checked,
      });

      await refresh();
    } catch {
      toggle.checked = !toggle.checked;
      if (globalThis.LeetoGitFeedback)
        LeetoGitFeedback.show(status, 'Could not save preference.', 'error', true);
      else status.textContent = 'Could not save preference.';
    } finally {
      toggle.disabled = false;
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.leetogit_sync_enabled) {
      refresh().catch(() => {
        if (globalThis.LeetoGitFeedback)
          LeetoGitFeedback.show(status, 'Could not read synchronization preference.', 'error');
        else status.textContent = 'Could not read synchronization preference.';
      });
    }
  });

  refresh().catch(() => {
    if (globalThis.LeetoGitFeedback)
      LeetoGitFeedback.show(status, 'Could not read synchronization preference.', 'error');
    else status.textContent = 'Could not read synchronization preference.';
  });
})();
