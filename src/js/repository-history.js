/* Repository commit activity is evidence of saved files, not LeetCode acceptance. */
(() => {
  'use strict';
  const PAGE_SIZE = 100,
    MAX_COMMITS = 500,
    MAX_FILE_PAGES = 10;
  const CACHE_MS = 300_000,
    WINDOW_MS = 366 * 86400_000,
    REQUEST_MS = 10_000;
  const activeKey = 'leetogit_registry_active';
  const connectionKeys = ['leethub_hook', 'leethub_username', 'leetogit_auth_attempt', activeKey];
  const extensions = new Set(
    'c cc cpp cs cxx dart ex erl go h hpp java js kt lua m mm php pl py r rb rs scala sh swift ts tsx vb'.split(
      ' ',
    ),
  );
  const successKinds = new Set(['success', 'updated', 'unchanged', 'repaired', 'metadata']);
  const validRepo = repo =>
    typeof repo === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/.test(repo) &&
    !['.', '..'].includes(repo.split('/')[1]);
  const cacheKey = (repo, branch) =>
    `leetogit_history_v2:${repo.toLowerCase()}:${encodeURIComponent(branch)}`;
  const localDay = date =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

  const identity = problem => globalThis.LeetoGitDate.problemIdentity(problem);

  function isUsableSnapshot(
    snapshot,
    { repo, repositoryId, branch, accountId, accountLogin } = {},
  ) {
    return (
      typeof repo === 'string' &&
      snapshot?.repo === repo.toLowerCase() &&
      snapshot?.branch === branch &&
      Number.isSafeInteger(repositoryId) &&
      Number.isSafeInteger(snapshot?.repositoryId) &&
      snapshot.repositoryId === repositoryId &&
      (!Number.isSafeInteger(accountId) || snapshot.accountId === accountId) &&
      (!accountLogin || snapshot.accountLogin === accountLogin) &&
      typeof snapshot.partial === 'boolean' &&
      Array.isArray(snapshot?.events)
    );
  }

  function merge(local, history) {
    const seen = new Set(
      local
        .filter(event => successKinds.has(event.kind) && event.problem)
        .map(event => `${localDay(new Date(event.at))}:${identity(event.problem)}`),
    );
    const result = [...local];
    for (const event of history || []) {
      if (!event.problem || !Number.isFinite(Date.parse(event.at))) continue;
      const key = `${localDay(new Date(event.at))}:${identity(event.problem)}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push(event);
      }
    }
    return result.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }

  function describePath(path) {
    if (typeof path !== 'string' || path.length > 1024) return null;
    const parts = path.split('/');
    if (
      parts.length < 2 ||
      parts.some(
        part =>
          !part ||
          part === '.' ||
          part === '..' ||
          part.includes('\\') ||
          [...part].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127),
      )
    )
      return null;
    const filename = parts[parts.length - 1];
    const extension = filename.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
    if (!extension || !extensions.has(extension)) return null;

    for (let index = parts.length - 2; index >= 0; index--) {
      const folder = parts[index].match(/^(\d+)-([a-z0-9][a-z0-9-]*)$/i);
      if (!folder || folder[1].replace(/^0+(?=\d)/, '') === '0') continue;
      const id = folder[1].replace(/^0+(?=\d)/, '');
      const filenameId = filename.match(/^(\d+)-/);
      if (filenameId && filenameId[1].replace(/^0+(?=\d)/, '') !== id) return null;
      return {
        path,
        problem: parts[index],
        canonicalId: `id:${id}`,
        language: extension,
      };
    }

    const parent = parts[parts.length - 2];
    const slug = parent.toLowerCase();
    const isLegacyLayout =
      parts.length >= 3 &&
      ['problems', 'solutions'].includes(parts[parts.length - 3].toLowerCase());
    const fileStem = filename.slice(0, -(extension.length + 1)).toLowerCase();
    if (
      isLegacyLayout &&
      /^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(slug) &&
      (fileStem === slug || ['solution', 'main', 'index'].includes(fileStem))
    ) {
      return { path, problem: parent, canonicalId: `slug:${slug}`, language: extension };
    }
    return null;
  }

  function apiError(response) {
    const status = response.status;
    const headers = response.headers;
    const retryAfter = headers?.get?.('retry-after');
    const remaining = headers?.get?.('x-ratelimit-remaining');
    const reset = Number(headers?.get?.('x-ratelimit-reset'));
    if (status === 401)
      return Error('GitHub authorization failed (401). Reconnect GitHub and try again.');
    if (status === 403 || status === 429) {
      if (status === 429 || retryAfter || remaining === '0') {
        const wait = retryAfter
          ? ` Retry after ${retryAfter} seconds.`
          : Number.isFinite(reset) && reset > 0
            ? ` Retry after ${new Date(reset * 1000).toLocaleTimeString()}.`
            : '';
        return Error(`GitHub rate limit reached (${status}).${wait}`);
      }
      return Error(
        'GitHub denied repository history access (403). Verify repository access and reconnect if needed.',
      );
    }
    if (status === 404)
      return Error(
        'GitHub could not find this repository, branch, or commit (404). Verify the selected repository and branch.',
      );
    if (status >= 500)
      return Error(`GitHub is temporarily unavailable (HTTP ${status}). Try again later.`);
    return Error(`GitHub history request failed (HTTP ${status}).`);
  }

  function changedError() {
    return Error(
      'Repository or GitHub connection changed during history refresh. Retry history for the current repository.',
    );
  }

  function create({ storage, credentialManager, onChanged, now = Date.now }) {
    const pending = new Map();

    function identityRelevant(changes) {
      for (const key of connectionKeys) {
        const change = changes[key];
        if (!change) continue;
        if (
          key !== activeKey ||
          ['repo', 'branch', 'repositoryId'].some(
            field => change.oldValue?.[field] !== change.newValue?.[field],
          )
        )
          return true;
      }
      return false;
    }

    onChanged?.addListener?.(changes => {
      if (!identityRelevant(changes)) return;
      for (const task of pending.values()) task.controller.abort();
    });

    async function read() {
      const [data, identity] = await Promise.all([
        storage.get(connectionKeys),
        credentialManager.getIdentity(),
      ]);
      const active = data[activeKey];
      const repo = data.leethub_hook;
      if (
        !identity.connected ||
        identity.connectionGeneration !== data.leetogit_auth_attempt ||
        !validRepo(repo) ||
        !active?.branch ||
        !active.counts ||
        active.repo !== repo.toLowerCase()
      ) {
        throw Error('Verify repository counts and GitHub connection first.');
      }
      return {
        ...data,
        accountLogin: identity.accountLogin,
        accountId: identity.accountId,
        connectionGeneration: identity.connectionGeneration,
      };
    }

    const contextSignature = data =>
      JSON.stringify([
        data.accountId ?? null,
        data.accountLogin?.toLowerCase() ?? null,
        data.leethub_hook?.toLowerCase() ?? null,
        data[activeKey]?.repositoryId ?? null,
        data[activeKey]?.branch ?? null,
        data.connectionGeneration ?? null,
      ]);

    async function refresh() {
      const data = await read();
      const signature = contextSignature(data);
      if (pending.has(signature)) return pending.get(signature).promise;
      const controller = new AbortController();
      const task = { controller, promise: null };
      task.promise = run(data, signature, controller).finally(() => {
        if (pending.get(signature) === task) pending.delete(signature);
      });
      pending.set(signature, task);
      return task.promise;
    }

    async function run(data, signature, controller) {
      let expectedSignature = signature;
      const { branch, repositoryId } = data[activeKey];
      const repo = data.leethub_hook;
      const key = cacheKey(repo, branch);
      const old = (await storage.get([key]))[key];
      let resolvedRepositoryId = null;
      let resolvedAccountId = Number.isSafeInteger(data.accountId) ? data.accountId : null;

      async function assertCurrent() {
        if (controller.signal.aborted) throw changedError();
        const current = await read();
        if (contextSignature(current) !== expectedSignature) throw changedError();
        const currentRepositoryId = current[activeKey]?.repositoryId;
        if (
          resolvedRepositoryId !== null &&
          currentRepositoryId != null &&
          currentRepositoryId !== resolvedRepositoryId
        )
          throw changedError();
        if (
          repositoryId != null &&
          resolvedRepositoryId !== null &&
          repositoryId !== resolvedRepositoryId
        ) {
          throw Error(
            'The selected repository was replaced. Refresh repository counts before retrying history.',
          );
        }
      }

      const deadline = now() + 25_000;
      async function get(path) {
        await assertCurrent();
        const remaining = deadline - now();
        if (remaining <= 0)
          throw Error('GitHub history request timed out. Retry when the network is available.');
        let response;
        try {
          const timeout = AbortSignal.timeout(Math.max(1, Math.min(REQUEST_MS, remaining)));
          response = await credentialManager.authorizedFetch(
            `https://api.github.com${path}`,
            {
              headers: { Accept: 'application/vnd.github+json' },
              signal: AbortSignal.any([controller.signal, timeout]),
            },
            data.connectionGeneration,
          );
        } catch (error) {
          if (controller.signal.aborted) throw changedError();
          if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
            throw Error('GitHub history request timed out. Retry when the network is available.');
          }
          throw Error(
            `GitHub history could not reach the network (${error?.message || 'network error'}). Check your connection and retry.`,
          );
        }
        await assertCurrent();
        if (!response.ok) throw apiError(response);
        let body;
        try {
          body = await response.json();
        } catch {
          throw Error('GitHub returned an unreadable history response. Retry shortly.');
        }
        await assertCurrent();
        return { body, response };
      }

      const metadata = (await get(`/repos/${repo}`)).body;
      if (
        !Number.isSafeInteger(metadata?.id) ||
        metadata.id <= 0 ||
        typeof metadata.full_name !== 'string' ||
        metadata.full_name.toLowerCase() !== repo.toLowerCase()
      ) {
        throw Error(
          'GitHub repository identity could not be verified. Refresh repository counts and retry.',
        );
      }
      resolvedRepositoryId = metadata.id;
      if (repositoryId != null && repositoryId !== resolvedRepositoryId) {
        throw Error(
          'The selected repository was replaced. Refresh repository counts before retrying history.',
        );
      }

      if (resolvedAccountId === null) {
        const user = (await get('/user')).body;
        if (
          !Number.isSafeInteger(user?.id) ||
          user.id <= 0 ||
          typeof user.login !== 'string' ||
          !user.login ||
          (data.accountLogin && user.login.toLowerCase() !== data.accountLogin.toLowerCase())
        ) {
          throw Error(
            'The authenticated GitHub account could not be verified. Reconnect GitHub and retry.',
          );
        }
        resolvedAccountId = user.id;
        const identity = await credentialManager.updateAccountIdentity(
          user.login,
          user.id,
          data.connectionGeneration,
        );
        data.accountLogin = identity.accountLogin;
        data.accountId = identity.accountId;
        expectedSignature = contextSignature(data);
      }

      const since = new Date(now() - WINDOW_MS).toISOString();
      const until = new Date(now()).toISOString();
      const query = page => {
        const params = new URLSearchParams({
          sha: branch,
          since,
          until,
          per_page: String(PAGE_SIZE),
          page: String(page),
        });
        return `/repos/${repo}/commits?${params}`;
      };
      const first = await get(query(1));
      if (!Array.isArray(first.body))
        throw Error('GitHub returned an invalid commit history response.');
      const headSha = first.body[0]?.sha || null;
      const cacheIsValid =
        old?.repo === repo.toLowerCase() &&
        old?.repositoryId === resolvedRepositoryId &&
        old?.accountId === resolvedAccountId &&
        old?.branch === branch &&
        typeof old?.partial === 'boolean' &&
        Array.isArray(old?.events) &&
        Number.isFinite(Date.parse(old.refreshedAt)) &&
        now() >= Date.parse(old.refreshedAt) &&
        now() - Date.parse(old.refreshedAt) < CACHE_MS;
      if (cacheIsValid && old.headSha === headSha) {
        await assertCurrent();
        return old;
      }

      const commits = [],
        seenCommits = new Set();
      let page = 1,
        pageBody = first.body,
        partial = false;
      while (true) {
        for (const commit of pageBody) {
          if (/^[0-9a-f]{40,64}$/i.test(commit?.sha || '') && !seenCommits.has(commit.sha)) {
            seenCommits.add(commit.sha);
            commits.push(commit);
          } else {
            partial = true;
          }
        }
        if (pageBody.length < PAGE_SIZE) break;
        if (commits.length >= MAX_COMMITS) {
          partial = true;
          break;
        }
        page++;
        pageBody = (await get(query(page))).body;
        if (!Array.isArray(pageBody))
          throw Error('GitHub returned an invalid paginated commit response.');
      }
      const boundedCommits = commits.slice(0, MAX_COMMITS);
      const result = await collect(
        boundedCommits,
        async sha => {
          const files = [];
          let detail = null,
            filePage = 1,
            filePartial = false;
          while (filePage <= MAX_FILE_PAGES) {
            const params = new URLSearchParams({
              per_page: String(PAGE_SIZE),
              page: String(filePage),
            });
            const response = (
              await get(`/repos/${repo}/commits/${encodeURIComponent(sha)}?${params}`)
            ).body;
            if (
              response?.sha?.toLowerCase() !== sha.toLowerCase() ||
              !Array.isArray(response.files)
            ) {
              throw Error('GitHub returned invalid commit file details.');
            }
            detail = response;
            files.push(...response.files);
            if (response.files.length < PAGE_SIZE) break;
            filePage++;
          }
          if (filePage > MAX_FILE_PAGES) filePartial = true;
          return { commit: detail, files, partial: filePartial };
        },
        now(),
      );
      result.partial = result.partial || partial;
      await assertCurrent();
      const snapshot = {
        ...result,
        repo: repo.toLowerCase(),
        repositoryId: resolvedRepositoryId,
        accountId: resolvedAccountId,
        accountLogin: data.accountLogin || null,
        connectionGeneration: data.connectionGeneration ?? null,
        branch,
        headSha,
        refreshedAt: new Date(now()).toISOString(),
      };
      await assertCurrent();
      await storage.set({ [key]: snapshot });
      return snapshot;
    }

    return Object.freeze({ refresh });
  }

  async function collect(commits, readCommit, now = Date.now()) {
    const since = now - WINDOW_MS;
    const events = [];
    let partial = false,
      next = 0,
      stopped = false;
    await Promise.all(
      Array.from({ length: Math.min(4, commits.length) }, async () => {
        while (!stopped && next < commits.length) {
          const summary = commits[next++];
          try {
            const detail = await readCommit(summary.sha);
            if (detail?.partial) partial = true;
            if (!Array.isArray(detail?.files)) {
              throw Error('GitHub returned invalid commit file details.');
            }
            const commit = detail?.commit;
            const timestamp = commit?.commit?.committer?.date;
            const millis = Date.parse(timestamp);
            if (!Number.isFinite(millis)) {
              partial = true;
              continue;
            }
            if (millis < since || millis > now) continue;
            for (const file of detail.files) {
              if (file?.status === 'removed') continue;
              const solution = describePath(file?.filename);
              if (!solution) continue;
              events.push({
                problem: solution.problem,
                canonicalId: solution.canonicalId,
                at: timestamp,
                kind: 'repository',
                language: solution.language,
                runtime: '',
              });
            }
          } catch (error) {
            stopped = true;
            throw error;
          }
        }
      }),
    );
    const distinct = new Map();
    for (const event of events) {
      const key = `${event.canonicalId}:${event.at}`;
      if (!distinct.has(key)) distinct.set(key, event);
    }
    return {
      events: [...distinct.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
      partial,
      scanned: commits.length,
      total: commits.length,
    };
  }

  globalThis.LeetoGitRepositoryHistory = Object.freeze({
    create,
    collect,
    merge,
    identity,
    isUsableSnapshot,
    describePath,
    cacheKey,
  });
})();
