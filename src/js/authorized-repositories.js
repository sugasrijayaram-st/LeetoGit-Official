/* LeetoGit - Shared authorized repository discovery */
(() => {
  'use strict';

  async function listWithRequest(request, signal) {
    async function get(path) {
      const response = await request(path, signal);
      if (!response.ok) {
        throw Error(`GitHub returned HTTP ${response.status}`);
      }
      return response.json();
    }

    async function paginate(path, key) {
      const items = [];

      for (let page = 1; page <= 100; page++) {
        const data = await get(`${path}?per_page=100&page=${page}`);

        if (!Array.isArray(data[key])) {
          throw Error('Unexpected GitHub response.');
        }

        items.push(...data[key]);

        if (data[key].length < 100) {
          return items;
        }
      }

      throw Error('Repository listing exceeds pagination limit.');
    }

    const installations = await paginate('/user/installations', 'installations');

    const repositories = new Map();

    for (const installation of installations) {
      if (
        !Number.isSafeInteger(installation.id) ||
        installation.id <= 0 ||
        installation.suspended_at ||
        installation.permissions?.contents !== 'write'
      )
        continue;

      const accessible = await paginate(
        `/user/installations/${installation.id}/repositories`,
        'repositories',
      );

      for (const repo of accessible) {
        if (
          !LeetoGitRepositorySwitch.valid(repo.full_name) ||
          repo.permissions?.push !== true ||
          repo.archived ||
          repo.disabled
        )
          continue;

        repositories.set(repo.full_name.toLowerCase(), {
          full_name: repo.full_name,
          private: repo.private === true,
          installationId: installation.id,
        });
      }
    }

    return [...repositories.values()].sort((a, b) => a.full_name.localeCompare(b.full_name));
  }

  async function list(token, signal) {
    if (!token) throw Error('Connect GitHub first.');
    return listWithRequest(
      (path, requestSignal) =>
        fetch(`https://api.github.com${path}`, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
          },
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
          signal: requestSignal
            ? AbortSignal.any([requestSignal, AbortSignal.timeout(20000)])
            : AbortSignal.timeout(20000),
        }),
      signal,
    );
  }

  globalThis.LeetoGitAuthorizedRepositories = Object.freeze({ list, listWithRequest });
})();
