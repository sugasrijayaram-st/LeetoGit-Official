/* global LeetoGitDate, LeetoGitRepositoryHistory */
(() => {
  'use strict';

  const successful = new Set(['success', 'updated', 'unchanged', 'repaired', 'metadata']);
  let revision = 0;
  let historyRefreshRequested = false;
  let historyError = '';

  async function render() {
    const version = ++revision;
    const response = await chrome.runtime.sendMessage({ action: 'leetogitGetWorkspaceState' });
    if (!response?.ok) throw Error(response?.error || 'Workspace state is unavailable.');
    const data = response.result;
    if (version !== revision) return;

    const repository = data.leetogit_connection?.connected ? data.leethub_hook : null;
    const repo = repository?.toLowerCase() || null;
    const active = data.leetogit_registry_active;
    const verified = Boolean(repo && active?.repo === repo && active.branch && active.counts);
    const imported = verified
      ? data[LeetoGitRepositoryHistory.cacheKey(repo, active.branch)]
      : null;
    const usable = Boolean(
      verified &&
        LeetoGitRepositoryHistory.isUsableSnapshot(imported, {
          repo,
          repositoryId: active.repositoryId,
          branch: active.branch,
          accountId: data.leethub_user_id,
          accountLogin: data.leethub_username,
        }),
    );
    const localEvents = Object.entries(data)
      .filter(
        ([key, event]) =>
          key.startsWith('leetogit_activity_v1:') &&
          repo &&
          event?.repo === repo &&
          Number.isFinite(Date.parse(event.at)),
      )
      .map(([, event]) => event)
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    const events = LeetoGitRepositoryHistory.merge(localEvents, usable ? imported.events : []);
    const byDay = LeetoGitDate.activityByDay(events);
    const streaks = LeetoGitDate.calculateStreaks(byDay.keys());
    const historyComplete = usable && imported.partial === false;

    document.getElementById('popup-streak').textContent = historyComplete
      ? `${streaks.current} day${streaks.current === 1 ? '' : 's'}`
      : '—';

    const historyStatus = document.getElementById('popup-history-status');
    historyStatus.textContent = historyError
      ? historyComplete
        ? `Refresh failed; showing cached history. ${historyError}`
        : `History unavailable: ${historyError}`
      : historyComplete
        ? ''
        : usable
          ? 'History is incomplete; streak is unavailable.'
          : 'GitHub history is not loaded.';
    historyStatus.hidden = !historyStatus.textContent;

    const latest = localEvents.find(event => successful.has(event.kind));
    document.getElementById('popup-latest-problem').textContent = latest
      ? latest.problem.replace(/-/g, ' ')
      : 'No recorded sync';
    document.getElementById('popup-latest-detail').textContent = latest
      ? [latest.language, latest.runtime].filter(Boolean).join(' · ') || 'Successfully synced'
      : 'Activity will appear here.';

    const repoLabel = document.getElementById('repo_url');
    if (repo && /^[\w.-]+\/[\w.-]+$/.test(repository)) {
      const link = document.createElement('a');
      link.href = `https://github.com/${repository}`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = repository;
      repoLabel.replaceChildren(link);
    } else {
      repoLabel.textContent = 'No repository connected';
    }

    if (verified && !historyRefreshRequested) {
      historyRefreshRequested = true;
      chrome.runtime.sendMessage({ action: 'leetogitRefreshRepositoryHistory' }).then(
        result => {
          historyError = result?.ok ? '' : result?.error || 'Could not refresh GitHub history.';
          refresh();
        },
        error => {
          historyError = error?.message || 'Could not reach the history service.';
          refresh();
        },
      );
    }
  }

  function refresh() {
    render().catch(() => {
      document.getElementById('popup-streak').textContent = '—';
      document.getElementById('popup-history-status').textContent =
        'GitHub history could not be loaded.';
      document.getElementById('popup-history-status').hidden = false;
      document.getElementById('popup-latest-problem').textContent = 'Activity unavailable';
      document.getElementById('popup-latest-detail').textContent =
        'Open workspace to review activity.';
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const keys = Object.keys(changes);
    const connectionChanged = keys.some(key =>
      [
        'leethub_hook',
        'leethub_username',
        'leethub_user_id',
        'leetogit_auth_attempt',
        'leetogit_registry_active',
      ].includes(key),
    );
    if (connectionChanged) historyRefreshRequested = false;
    if (
      connectionChanged ||
      keys.some(
        key => key.startsWith('leetogit_activity_v1:') || key.startsWith('leetogit_history_v2:'),
      )
    ) {
      refresh();
    }
  });

  refresh();
})();
