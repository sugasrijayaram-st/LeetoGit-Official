(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const all = selector => [...document.querySelectorAll(selector)];
  const text = (id, value, level, reveal = false) => {
    const target = $(id);
    if (level || target.hasAttribute('data-feedback'))
      LeetoGitFeedback.show(target, value, level, reveal);
    else target.textContent = value;
  };
  const node = (tag, value, cls) => {
    const n = document.createElement(tag);
    if (value !== undefined) n.textContent = value;
    if (cls) n.className = cls;
    return n;
  };
  const nav = all('[data-page]');
  let repositoryRefreshReady = false;
  let currentPage = 'overview';
  function go(id) {
    document.querySelector('.heat-tooltip')?.remove();
    if (!nav.some(n => n.dataset.page === id)) id = 'overview';
    all('.page').forEach(p => p.classList.toggle('active', p.id === id));
    nav.forEach(n =>
      n.dataset.page === id
        ? n.setAttribute('aria-current', 'page')
        : n.removeAttribute('aria-current'),
    );
    text('toolbarTitle', nav.find(n => n.dataset.page === id).textContent.trim());
    currentPage = id;
    if (repositoryRefreshReady) {
      maybeRefreshRepositories();
      maybeRefreshDashboard();
      maybeRefreshHistory();
    }
  }
  function navigate(id) {
    location.hash = id;
    go(id);
  }
  nav.forEach(n => n.addEventListener('click', () => navigate(n.dataset.page)));
  all('[data-go]').forEach(n => n.addEventListener('click', () => navigate(n.dataset.go)));
  window.addEventListener('hashchange', () => go(location.hash.slice(1)));
  go(location.hash.slice(1));
  const defaults = LeetoGitPreferences.defaults;
  const theme = value => {
    const light =
      value === 'light' || (!value && matchMedia('(prefers-color-scheme: light)').matches);
    document.body.classList.toggle('light', light);
    for (const id of ['theme', 'themeSelect']) {
      $(id).setAttribute('aria-pressed', String(light));
      $(id).setAttribute('aria-label', light ? 'Switch to dark mode' : 'Switch to light mode');
      $(id).title = $(id).getAttribute('aria-label');
    }
  };
  for (const id of ['theme', 'themeSelect'])
    $(id).addEventListener('click', async () => {
      const value = document.body.classList.contains('light') ? 'dark' : 'light';
      theme(value);
      try {
        await chrome.storage.local.set({ leetogit_theme: value });
      } catch {
        text('settings-status', 'Could not save theme.', 'error');
      }
    });
  function applyPrefs(data) {
    theme(data.leetogit_theme);
    all('[data-pref]').forEach(n => {
      n.checked = data[n.dataset.pref] ?? defaults[n.dataset.pref];
    });
    document.body.classList.toggle('reduce-motion', Boolean(data.leetogit_reduce_motion));
    if (document.activeElement !== $('commit'))
      $('commit').value = data.custom_commit_message || '';
  }
  all('[data-pref]').forEach(n =>
    n.addEventListener('change', async () => {
      try {
        await chrome.storage.local.set({ [n.dataset.pref]: n.checked });
        text(
          'settings-status',
          n.dataset.pref === 'leetogit_sync_enabled' && !n.checked
            ? 'Automatic synchronization paused. Manual push remains available.'
            : 'Preference saved.',
          n.dataset.pref === 'leetogit_sync_enabled' && !n.checked ? 'warning' : 'success',
        );
      } catch {
        n.checked = !n.checked;
        text('settings-status', 'Preference could not be saved.', 'error', true);
      }
    }),
  );
  async function saveTemplate(value) {
    try {
      await chrome.storage.local.set({ custom_commit_message: value });
      $('commit').value = value || '';
      text('settings-status', 'Commit template saved.', 'success', true);
    } catch {
      text('settings-status', 'Could not save template.', 'error', true);
    }
  }
  $('save-commit').addEventListener('click', () => saveTemplate($('commit').value.trim() || null));
  $('reset-commit').addEventListener('click', () => saveTemplate(null));
  const successful = new Set([
    'success',
    'updated',
    'unchanged',
    'repaired',
    'metadata',
    'repository',
  ]);
  const labels = {
    success: 'Synced',
    updated: 'Updated',
    unchanged: 'Already synced',
    repaired: 'Repaired',
    metadata: 'Files updated',
    failure: 'Incomplete',
    rejected: 'Not accepted',
    unverified: 'Not verified',
    repository: 'GitHub activity',
  };
  let events = [];
  let historyLoaded = false;
  let historyComplete = false;
  let renderedActivityKey = null;
  const localDay = d => LeetoGitDate.localDay(d);
  const parseDay = s => LeetoGitDate.parseLocalDay(s);
  function addDays(d, n) {
    return LeetoGitDate.addLocalDays(d, n);
  }
  const formatDay = d =>
    d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  function table() {
    const filter = $('filter').value;
    const rows = events.filter(
      e =>
        filter === 'all' ||
        (filter === 'synced' && successful.has(e.kind) && e.kind !== 'repository') ||
        (filter === 'repository' && e.kind === 'repository') ||
        (filter === 'failed' && e.kind === 'failure') ||
        (filter === 'other' && !successful.has(e.kind) && e.kind !== 'failure'),
    );
    const body = $('activity-body');
    body.replaceChildren();
    if (!rows.length) {
      const message = !historyLoaded
        ? 'GitHub history is not available yet. Retry history or check the status below.'
        : 'No recorded activity matches this filter.';
      const tr = node('tr'),
        td = node('td', message, 'muted');
      td.colSpan = 4;
      tr.append(td);
      body.append(tr);
      return;
    }
    for (const e of rows) {
      const tr = node('tr'),
        td = node('td');
      td.append(
        node('strong', e.problem || 'Unknown problem'),
        node('br'),
        node('small', formatDay(new Date(e.at))),
      );
      tr.append(
        td,
        node('td', e.language || '\u2014'),
        node('td', e.runtime || '\u2014'),
        node(
          'td',
          labels[e.kind] || e.kind,
          successful.has(e.kind) ? 'green' : e.kind === 'failure' ? 'red' : 'muted',
        ),
      );
      body.append(tr);
    }
  }
  $('filter').addEventListener('change', table);
  function heat(id, weeks, byDay, streaks) {
    const root = $(id),
      today = parseDay(localDay(new Date())),
      start = addDays(today, -((today.getDay() + 6) % 7) - 7 * (weeks - 1));
    const range = [...byDay.entries()]
      .filter(([k]) => k >= localDay(start) && k <= localDay(today))
      .reduce((s, [, m]) => s + m.size, 0);
    const contributionValue = historyLoaded ? String(range) : '—';
    const currentValue = historyComplete
      ? `${streaks.current} day${streaks.current === 1 ? '' : 's'}`
      : '—';
    const longestValue = historyComplete
      ? `${streaks.longest} day${streaks.longest === 1 ? '' : 's'}`
      : '—';
    root.innerHTML = `<div class="row between heading-small"><div><h3>Daily contributions</h3><small>Unique problem activity per day</small></div><small>Last ${weeks} weeks</small></div><div class="heat-summary"><div><strong>${contributionValue}</strong><small>Problem-days in range</small></div><div><strong>${currentValue}</strong><small>Current streak</small></div><div><strong>${longestValue}</strong><small>Longest tracked streak</small></div></div><div class="heat-scroll"><div class="heat-layout"><div class="heat-weekdays"><span></span><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span><span>Sun</span></div><div class="heat-main"><div class="heat-months" aria-hidden="true"></div><div class="heat-cells" role="group" aria-label="Choose an activity date"></div></div></div></div><div class="row heat-legend"><small>Less</small>${[0, 1, 2, 3, 4].map(n => `<span class="heat-key" data-level="${n}"></span>`).join('')}<small>More</small></div><div class="heat-detail" aria-live="polite"></div><small>GitHub solution-file commit dates and local successful syncs. Commit dates do not establish LeetCode acceptance dates. <span data-history-status></span></small>`;
    const months = root.querySelector('.heat-months'),
      cells = root.querySelector('.heat-cells'),
      detail = root.querySelector('.heat-detail');
    let selected,
      lastMonth = -1;
    function dayContent(d, container, limit = Infinity) {
      const list = [...(byDay.get(localDay(d)) || new Map()).values()];
      container.replaceChildren();
      const head = node('div', undefined, 'heat-day-header');
      head.append(
        node(
          'span',
          d.toLocaleDateString(undefined, {
            weekday: 'long',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
          'heat-date',
        ),
        node(
          'strong',
          `${list.length} problem${list.length === 1 ? '' : 's'} active`,
          list.length ? 'green' : 'muted',
        ),
      );
      container.append(head);
      if (!list.length)
        container.append(node('p', 'No recorded problem activity on this day.', 'heat-empty'));
      const items = node('div', undefined, 'heat-day-list');
      for (const e of list.slice(0, limit)) {
        const row = node('div', undefined, 'heat-problem'),
          info = node('div');
        const name = String(e.problem).replace(/-/g, ' ');
        info.append(
          node('strong', name),
          node(
            'small',
            [e.language, e.runtime, e.kind === 'repository' ? 'GitHub commit' : null]
              .filter(Boolean)
              .join(' \u00b7 ') || 'Language unavailable',
          ),
        );
        row.append(node('span', '\u2713', 'heat-check'), info);
        items.append(row);
      }
      if (items.childElementCount) container.append(items);
      if (list.length > limit)
        container.append(
          node('small', `+${list.length - limit} more \u00b7 select this day to view all`, 'muted'),
        );
    }
    function select(d, b) {
      selected?.setAttribute('aria-pressed', 'false');
      selected = b;
      b.setAttribute('aria-pressed', 'true');
      dayContent(d, detail);
    }
    function hideTooltip() {
      document.querySelector('.heat-tooltip')?.remove();
    }
    function showTooltip(d, b) {
      hideTooltip();
      const tip = node('div', undefined, 'heat-tooltip');
      tip.id = 'heat-tooltip';
      tip.setAttribute('role', 'tooltip');
      dayContent(d, tip, 4);
      document.body.append(tip);
      const r = b.getBoundingClientRect(),
        t = tip.getBoundingClientRect();
      tip.style.left = `${Math.max(8, Math.min(innerWidth - t.width - 8, r.left + r.width / 2 - t.width / 2))}px`;
      tip.style.top = `${Math.max(8, r.top - t.height - 10 >= 8 ? r.top - t.height - 10 : Math.min(innerHeight - t.height - 8, r.bottom + 10))}px`;
      b.setAttribute('aria-describedby', tip.id);
    }
    for (let w = 0; w < weeks; w++) {
      const d = addDays(start, w * 7);
      months.append(
        node(
          'span',
          d.getMonth() !== lastMonth ? d.toLocaleDateString(undefined, { month: 'short' }) : '',
        ),
      );
      lastMonth = d.getMonth();
    }
    for (let i = 0; i < weeks * 7; i++) {
      const d = addDays(start, i),
        key = localDay(d),
        n = byDay.get(key)?.size || 0,
        b = node('button', undefined, 'heat-cell');
      b.type = 'button';
      b.dataset.level = n === 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 5 ? 3 : 4;
      b.setAttribute('aria-pressed', 'false');
      b.setAttribute('aria-label', `${formatDay(d)}: ${n} recorded problems`);
      b.dataset.date = key;
      if (key > localDay(today)) {
        b.classList.add('future');
        b.disabled = true;
      } else {
        b.addEventListener('click', () => {
          select(d, b);
          hideTooltip();
        });
        b.addEventListener('mouseenter', () => showTooltip(d, b));
        b.addEventListener('mouseleave', () => {
          hideTooltip();
          b.removeAttribute('aria-describedby');
        });
        b.addEventListener('focus', () => showTooltip(d, b));
        b.addEventListener('blur', () => {
          hideTooltip();
          b.removeAttribute('aria-describedby');
        });
      }
      cells.append(b);
      if (key === localDay(today)) select(d, b);
    }
  }
  function activity() {
    document.querySelector('.heat-tooltip')?.remove();
    table();
    const recent = $('recent-activity');
    recent.replaceChildren();
    if (!events.length)
      recent.append(
        node(
          'p',
          historyLoaded
            ? 'No qualifying GitHub activity or local syncs were found.'
            : 'GitHub history is not available yet. Activity will appear after history loads.',
          'muted',
        ),
      );
    for (const e of events.slice(0, 4)) {
      const row = node('div', undefined, 'row between activity-item'),
        info = node('div');
      info.append(
        node('strong', e.problem || 'Unknown problem'),
        node('br'),
        node('small', `${e.language || '\u2014'} \u00b7 ${formatDay(new Date(e.at))}`),
      );
      row.append(
        info,
        node('span', labels[e.kind] || e.kind, successful.has(e.kind) ? 'green' : 'muted'),
      );
      recent.append(row);
    }
    const last = events.find(e => e.runtime);
    text('last-result', last?.runtime || '\u2014');
    text(
      'last-description',
      last ? `${last.problem} \u00b7 ${last.language || '\u2014'}` : 'No recorded runtime',
    );
    const byDay = LeetoGitDate.activityByDay(events),
      streaks = LeetoGitDate.calculateStreaks(byDay.keys()),
      languages = new Map();
    for (const e of events.filter(e => successful.has(e.kind) && e.problem)) {
      if (e.kind !== 'repository' && e.language)
        languages.set(e.language, (languages.get(e.language) || 0) + 1);
    }
    heat('overviewHeat', 12, byDay, streaks);
    heat('analyticsHeat', 52, byDay, streaks);
    const chart = $('weekly-chart');
    chart.replaceChildren();
    const today = parseDay(localDay(new Date())),
      days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6)),
      counts = days.map(d => (historyLoaded ? byDay.get(localDay(d))?.size || 0 : null)),
      max = Math.max(1, ...counts.filter(Number.isFinite));
    days.forEach((d, i) => {
      const col = node('div'),
        bar = node('i');
      bar.style.height = `${((counts[i] || 0) / max) * 75}%`;
      bar.title = counts[i] === null ? 'History not loaded' : `${counts[i]} recorded problems`;
      col.append(
        node('small', counts[i] === null ? '—' : String(counts[i])),
        bar,
        node('small', d.toLocaleDateString(undefined, { weekday: 'short' })),
      );
      chart.append(col);
    });
    const lang = $('language-breakdown');
    lang.replaceChildren();
    const total = [...languages.values()].reduce((a, b) => a + b, 0);
    if (!total) lang.append(node('p', 'No recorded successful local syncs yet.', 'muted'));
    for (const [name, count] of [...languages].sort((a, b) => b[1] - a[1])) {
      const row = node('div', undefined, 'row between');
      row.append(node('span', name), node('strong', `${Math.round((count / total) * 100)}%`));
      lang.append(row);
    }
  }
  function repositionHeatTooltip() {
    const tip = document.getElementById('heat-tooltip');
    if (!tip) return;

    const anchor =
      document.querySelector('.heat-cell[aria-describedby="heat-tooltip"]:hover') ||
      document.querySelector('.heat-cell[aria-describedby="heat-tooltip"]:focus');

    if (!anchor) {
      tip.remove();
      return;
    }

    const r = anchor.getBoundingClientRect();

    if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) {
      tip.remove();
      anchor.removeAttribute('aria-describedby');
      return;
    }

    const t = tip.getBoundingClientRect();

    tip.style.left = `${Math.max(
      8,
      Math.min(innerWidth - t.width - 8, r.left + r.width / 2 - t.width / 2),
    )}px`;

    tip.style.top = `${Math.max(
      8,
      r.top - t.height - 10 >= 8
        ? r.top - t.height - 10
        : Math.min(innerHeight - t.height - 8, r.bottom + 10),
    )}px`;
  }

  window.addEventListener('scroll', repositionHeatTooltip, true);
  window.addEventListener('resize', repositionHeatTooltip);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') document.querySelector('.heat-tooltip')?.remove();
  });
  // Connection management actions
  let connectionActionBusy = false;
  let connectionCheckBusy = false;
  let repositoryListBusy = false;
  let connected = false;
  let lastAutoRefresh = -Infinity;
  const autoRefreshInterval = 60_000;

  // Only refresh when the repository page is visible. Never poll in the background.
  function maybeRefreshRepositories() {
    if (
      !repositoryRefreshReady ||
      currentPage !== 'repos' ||
      document.hidden ||
      !connected ||
      switching ||
      connectionActionBusy ||
      connectionCheckBusy ||
      repositoryListBusy ||
      Date.now() - lastAutoRefresh < autoRefreshInterval
    )
      return;
    lastAutoRefresh = Date.now();
    refreshConnection();
    refreshRepositories();
  }

  // Refresh GitHub connection
  let connectionCheckRevision = 0;

  async function refreshConnection(manual = false) {
    if (connectionCheckBusy || connectionActionBusy || switching || !connected) return;
    connectionCheckBusy = true;

    const revision = ++connectionCheckRevision;
    const button = $('refresh-connection');

    button.disabled = true;
    text(
      'connection-verification-status',
      'Checking GitHub authorization and repository access...',
    );

    try {
      const result = await chrome.runtime.sendMessage({
        action: 'leetogitVerifyConnection',
      });

      if (revision !== connectionCheckRevision) return;

      if (!result?.ok) {
        throw Error(result?.error || 'Connection verification unavailable.');
      }

      text('connection-repository-visibility', `Repository visibility: ${result.visibility}`);

      text('connection-default-branch', `Default branch: ${result.branch}`);

      text(
        'connection-verification-status',
        `Verified as ${result.username}. Repository is writable. Checked: ${new Date(result.verifiedAt).toLocaleString()}`,
        'success',
        manual,
      );
    } catch (error) {
      if (revision === connectionCheckRevision) {
        text('connection-repository-visibility', 'Repository visibility: Not verified');
        text('connection-default-branch', 'Default branch: Not verified');
        text('connection-verification-status', error.message, 'error', manual);
      }
    } finally {
      connectionCheckBusy = false;
      button.disabled = !connected;
      if (lastAutoRefresh === -Infinity) maybeRefreshRepositories();
    }
  }
  $('refresh-connection').addEventListener('click', () => refreshConnection(true));

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;

    if (changes.leethub_hook || changes.leetogit_auth_attempt) {
      connectionCheckRevision++;
      connected = false;
      lastAutoRefresh = -Infinity;
      clearRepositoryList('Connection changed. Checking authorized repositories when connected.');

      text('connection-repository-visibility', 'Repository visibility: Not verified');

      text('connection-default-branch', 'Default branch: Not verified');

      text('connection-verification-status', 'Connection changed. Verification pending.');
    }
  });

  async function disconnectConnection(reconnect) {
    if (connectionActionBusy) return;

    const message = reconnect
      ? 'Disconnect the current local session and start fresh authorization? Your GitHub files and history will remain unchanged.'
      : 'Disconnect GitHub from LeetoGit? Your GitHub files, preferences and history will remain unchanged.';

    if (!confirm(message)) return;

    connectionActionBusy = true;
    $('disconnect-github').disabled = true;
    $('reconnect-github').disabled = true;

    text('connection-action-status', 'Disconnecting local session...');

    try {
      const result = await chrome.runtime.sendMessage({
        action: 'leetogitDisconnectGitHub',
      });

      if (!result?.ok) {
        throw Error(result?.error || 'Could not disconnect');
      }

      text(
        'connection-action-status',
        'Disconnected locally. Manage GitHub authorization to revoke access on GitHub.',
        'success',
        !reconnect,
      );

      await load();

      if (reconnect) {
        location.href = 'device-auth.html';
      }
    } catch (error) {
      text('connection-action-status', error.message, 'error', true);
    } finally {
      connectionActionBusy = false;
      $('disconnect-github').disabled = false;
      $('reconnect-github').disabled = false;
      if (lastAutoRefresh === -Infinity) maybeRefreshRepositories();
    }
  }

  $('disconnect-github').addEventListener('click', () => disconnectConnection(false));

  $('reconnect-github').addEventListener('click', async () => {
    const data = await chrome.runtime.sendMessage({ action: 'leetogitGetWorkspaceState' });
    if (!data?.ok || !data.result.leetogit_connection?.connected) {
      location.href = 'device-auth.html';
      return;
    }

    await disconnectConnection(true);
  });
  // Authorized repository picker
  let repositoryListRevision = 0;

  function clearRepositoryList(message) {
    repositoryListRevision++;
    const select = $('authorized-repositories');

    select.replaceChildren(new Option('Repositories not loaded', ''));

    select.disabled = true;
    text('repository-list-status', message);
  }

  async function refreshRepositories(manual = false) {
    if (repositoryListBusy || connectionActionBusy || switching || !connected) return;
    repositoryListBusy = true;
    const button = $('refresh-repositories');
    const select = $('authorized-repositories');

    const revision = ++repositoryListRevision;
    text('repository-list-status', 'Checking authorized repositories...');
    button.disabled = true;

    try {
      const result = await chrome.runtime.sendMessage({
        action: 'leetogitListRepositories',
      });

      if (revision !== repositoryListRevision) return;

      if (!result?.ok) {
        throw Error(result?.error || 'Could not load repositories.');
      }

      const repositories = result.repositories;
      const selected = select.value;

      select.replaceChildren(new Option('Select a repository', ''));

      for (const repo of repositories) {
        select.append(
          new Option(`${repo.full_name} (${repo.private ? 'Private' : 'Public'})`, repo.full_name),
        );
      }

      if (repositories.some(repo => repo.full_name === selected)) select.value = selected;
      select.disabled = repositories.length === 0;

      text(
        'repository-list-status',
        repositories.length
          ? `${repositories.length} writable repositories found.`
          : 'No writable repositories found. Manage GitHub repository access and refresh.',
        repositories.length ? 'success' : 'warning',
        manual,
      );
    } catch (error) {
      if (revision === repositoryListRevision) {
        text(
          'repository-list-status',
          `${error.message}${select.options.length > 1 ? ' Last loaded list shown; verify access before switching.' : ''}`,
          'error',
          manual,
        );
      }
    } finally {
      repositoryListBusy = false;
      button.disabled = !connected;
      if (lastAutoRefresh === -Infinity) maybeRefreshRepositories();
    }
  }
  $('refresh-repositories').addEventListener('click', () => refreshRepositories(true));

  $('authorized-repositories').addEventListener('change', event => {
    $('new-repository').value = event.target.value;
  });

  let switching = false;
  $('switch-form').addEventListener('submit', async e => {
    e.preventDefault();
    if (switching) return;
    const input = $('new-repository'),
      repo = input.value.trim();
    if (
      !/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/.test(repo) ||
      ['.', '..'].includes(repo.split('/')[1])
    ) {
      text('switch-status', 'Enter a valid owner/repository name.', 'warning');
      input.focus();
      return;
    }
    switching = true;
    input.disabled = true;
    $('switch-repository').disabled = true;
    text('switch-status', 'Verifying repository access\u2026');
    try {
      const result = await chrome.runtime.sendMessage({
        action: 'leetogitSwitchRepository',
        repository: repo,
      });
      if (!result?.ok) throw Error(result?.error || 'Repository switch unavailable');
      text(
        'switch-status',
        `Destination: ${result.repository}. ${result.changed ? 'Future uploads will use this repository.' : 'Already configured.'}`,
        'success',
        true,
      );
      input.value = '';
      await load();
      await view.refresh();
    } catch (error) {
      text(
        'switch-status',
        error.message + ' Check the active repository before retrying.',
        'warning',
        true,
      );
    } finally {
      switching = false;
      input.disabled = false;
      $('switch-repository').disabled = !connected;
      if (lastAutoRefresh === -Infinity) maybeRefreshRepositories();
    }
  });
  let revision = 0;
  async function load() {
    const version = ++revision;
    const response = await chrome.runtime.sendMessage({ action: 'leetogitGetWorkspaceState' });
    if (!response?.ok) throw Error(response?.error || 'Workspace state is unavailable.');
    const data = response.result;
    if (version !== revision) return;
    applyPrefs(data);
    text(
      'connected-account',
      data.leetogit_connection?.connected
        ? `Connected account: ${data.leethub_username || 'GitHub user'}`
        : 'No GitHub account connected',
    );
    const repo =
      data.leetogit_connection?.connected &&
      typeof data.leethub_hook === 'string' &&
      /^[\w.-]+\/[\w.-]+$/.test(data.leethub_hook)
        ? data.leethub_hook
        : null;
    connected = Boolean(repo);
    $('refresh-connection').disabled = !connected || connectionCheckBusy;
    $('refresh-repositories').disabled = !connected || repositoryListBusy;
    const recentRepos = $('recent-repositories');
    recentRepos.replaceChildren();
    for (const name of Array.isArray(data.leetogit_recent_repositories)
      ? data.leetogit_recent_repositories
      : []) {
      if (typeof name === 'string') {
        const opt = node('option');
        opt.value = name;
        recentRepos.append(opt);
      }
    }
    $('switch-repository').disabled = switching || !repo;
    const snap = data.leetogit_registry_active;
    const verified = repo && snap?.repo === repo.toLowerCase() && snap.counts;
    all('[data-repo]').forEach(n => (n.textContent = repo || 'No repository connected'));
    text('repo-count', repo ? '1' : '0');
    text(
      'connection-status',
      verified
        ? 'Repository counts verified'
        : repo
          ? 'Connection saved \u00b7 verification pending'
          : 'Connect GitHub to start',
    );
    text('side-status', repo ? 'Repository configured' : 'Not connected');
    text(
      'repo-status',
      verified ? 'Verified counts available' : repo ? 'Not verified' : 'Disconnected',
    );
    text(
      'repo-meta',
      verified
        ? `${snap.branch} \u00b7 ${new Date(snap.refreshedAt).toLocaleString()}`
        : 'No verified branch',
    );
    $('repo-link').hidden = !repo;
    if (repo) $('repo-link').href = `https://github.com/${repo}`;
    else $('repo-link').removeAttribute('href');
    for (const name of ['easy', 'medium', 'hard']) {
      const count = verified && Number.isSafeInteger(snap.counts[name]) ? snap.counts[name] : null;
      all(`[data-count="${name}"]`).forEach(n => (n.textContent = count ?? '\u2014'));
      $(`${name}-bar`).style.width =
        `${count !== null && snap.counts.solved ? (100 * count) / snap.counts.solved : 0}%`;
    }
    const localEvents = repo
      ? Object.entries(data)
          .filter(
            ([k, v]) =>
              k.startsWith('leetogit_activity_v1:') &&
              v?.repo === repo.toLowerCase() &&
              Number.isFinite(Date.parse(v.at)),
          )
          .map(([, v]) => v)
          .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      : [];
    const imported =
      verified && snap.branch
        ? data[LeetoGitRepositoryHistory.cacheKey(snap.repo, snap.branch)]
        : null;
    const usable = Boolean(
      verified &&
        snap.branch &&
        LeetoGitRepositoryHistory.isUsableSnapshot(imported, {
          repo,
          repositoryId: snap.repositoryId,
          branch: snap.branch,
          accountId: data.leethub_user_id,
          accountLogin: data.leethub_username,
        }),
    );
    historyLoaded = Boolean(usable);
    historyComplete = Boolean(usable && imported.partial === false);
    events = LeetoGitRepositoryHistory.merge(localEvents, usable ? imported.events : []);
    const target =
      verified && snap.branch
        ? JSON.stringify([
            data.leethub_user_id ?? data.leethub_username ?? null,
            snap.repo,
            snap.repositoryId ?? null,
            snap.branch,
            data.leetogit_auth_attempt ?? null,
          ])
        : null;
    if (target !== historyTarget) {
      historyTarget = target;
      historyLastAttempt = -Infinity;
      historyError = '';
    }
    historyInfo = usable
      ? `${imported.partial ? 'Partial GitHub history' : imported.events.length ? 'GitHub history' : 'No qualifying GitHub solution activity'} · ${imported.scanned} commits checked · ${new Date(imported.refreshedAt).toLocaleString()}.`
      : 'GitHub history not loaded; contribution totals are unavailable.';
    const activityKey = JSON.stringify([
      repo?.toLowerCase() || null,
      localDay(new Date()),
      historyLoaded,
      historyComplete,
      events,
    ]);

    if (renderedActivityKey !== activityKey) {
      activity();
      renderedActivityKey = activityKey;
    }
    showHistoryStatus();
    if (repositoryRefreshReady) maybeRefreshHistory();
  }
  let historyTarget = null,
    historyLastAttempt = -Infinity,
    historyInFlight = null,
    historyInfo = '',
    historyError = '',
    lastDashboardRefresh = -Infinity;
  const dashboardVisible = () =>
    !document.hidden && ['overview', 'analytics', 'activity'].includes(currentPage);
  function showHistoryStatus() {
    const note = [
      historyError && historyLoaded ? 'Cached history retained.' : '',
      historyInfo,
      historyInFlight ? 'Checking GitHub history…' : '',
      historyError,
    ]
      .filter(Boolean)
      .join(' ');
    all('[data-history-status]').forEach(n => (n.textContent = note));
    const retry = $('retry-history');
    retry.disabled = Boolean(historyInFlight) || !historyTarget;
  }
  function maybeRefreshHistory(force = false) {
    if (
      !repositoryRefreshReady ||
      !connected ||
      (!force && !dashboardVisible()) ||
      !historyTarget ||
      historyInFlight ||
      (!force && Date.now() - historyLastAttempt < 60_000)
    )
      return;
    const target = historyTarget;
    historyLastAttempt = Date.now();
    historyError = '';
    historyInFlight = Promise.resolve().then(() =>
      chrome.runtime.sendMessage({ action: 'leetogitRefreshRepositoryHistory' }),
    );
    showHistoryStatus();
    historyInFlight
      .then(
        result => {
          if (historyTarget === target && !result?.ok)
            historyError = `History not refreshed: ${result?.error || 'Unavailable'}.`;
          else if (historyTarget === target)
            load().catch(() => {
              historyError =
                'History refreshed, but the workspace could not reload its saved history.';
            });
        },
        () => {
          if (historyTarget === target) historyError = 'History not refreshed. Check connection.';
        },
      )
      .finally(() => {
        historyInFlight = null;
        showHistoryStatus();
        if (historyTarget !== target) maybeRefreshHistory();
      });
  }
  $('retry-history').addEventListener('click', () => maybeRefreshHistory(true));
  function maybeRefreshDashboard() {
    if (
      !repositoryRefreshReady ||
      !connected ||
      !dashboardVisible() ||
      switching ||
      Date.now() - lastDashboardRefresh < 60_000
    )
      return;
    lastDashboardRefresh = Date.now();
    view.refresh();
    maybeRefreshHistory();
  }
  const view = LeetoGitRegistryView.create({
    button: $('refresh-counts'),
    status: (message, level) => text('registry-status', message, level),
  });
  $('refresh-counts').addEventListener('click', () => {
    historyLastAttempt = -Infinity;
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (
      Object.entries(changes).some(
        ([key, change]) =>
          key.startsWith('leetogit_activity_v1:') && successful.has(change.newValue?.kind),
      )
    )
      historyLastAttempt = -Infinity;
    load()
      .then(() => {
        if (lastAutoRefresh === -Infinity) maybeRefreshRepositories();
      })
      .catch(() => text('registry-status', 'Could not load local workspace data.', 'error'));
  });
  const refreshVisible = () => {
    maybeRefreshRepositories();
    maybeRefreshDashboard();
    maybeRefreshHistory();
  };
  window.addEventListener('focus', refreshVisible);
  document.addEventListener('visibilitychange', refreshVisible);
  setInterval(() => {
    if (dashboardVisible()) {
      maybeRefreshDashboard();
      maybeRefreshHistory();
    }
  }, 60_000);
  load()
    .then(() => {
      repositoryRefreshReady = true;
      lastDashboardRefresh = Date.now();
      view
        .start()
        .then(() => load())
        .then(() => maybeRefreshHistory(true))
        .catch(() => text('registry-status', 'Could not reload workspace data.', 'error'));
      maybeRefreshRepositories();
    })
    .catch(() => text('registry-status', 'Could not initialize workspace.', 'error'));
})();
