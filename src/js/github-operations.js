/* Internal background-only GitHub operations. No runtime message handler. */
(() => {
  'use strict';
  const keys = ['leethub_hook', 'mode_type', 'leetogit_auth_attempt'];

  function checkConnection(data, identity) {
    if (!identity?.connected) throw Error('No GitHub connection. Reconnect GitHub.');
    if (
      data.mode_type !== 'commit' ||
      typeof data.leethub_hook !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/.test(data.leethub_hook) ||
      ['.', '..'].includes(data.leethub_hook.split('/')[1])
    ) {
      throw Error('No valid GitHub repository selected.');
    }
    if (
      typeof identity.connectionGeneration !== 'string' ||
      identity.connectionGeneration !== (data.leetogit_auth_attempt ?? null)
    ) {
      throw Error('GitHub connection changed. Reconnect before retrying.');
    }
  }

  function encodePath(parts) {
    if (
      !Array.isArray(parts) ||
      !parts.length ||
      parts.some(
        part =>
          typeof part !== 'string' ||
          !part ||
          part === '.' ||
          part === '..' ||
          part.includes('/') ||
          part.includes('\\') ||
          hasControlCharacter(part),
      )
    ) {
      throw Error('Invalid repository file path.');
    }
    return parts.map(part => encodeURIComponent(part)).join('/');
  }

  function hasControlCharacter(value) {
    return [...value].some(character => {
      const code = character.charCodeAt(0);
      return code < 0x20 || code === 0x7f;
    });
  }

  function validBase64(content) {
    if (typeof content !== 'string') return false;
    try {
      atob(content);
      return true;
    } catch {
      return false;
    }
  }

  function create({ readConnection, credentialManager }) {
    async function open(expected) {
      const data = await readConnection(keys);
      const initial = Object.fromEntries(keys.map(key => [key, data[key]]));
      const identity = await credentialManager.getIdentity();
      checkConnection(initial, identity);
      if (
        expected !== undefined &&
        (expected.repo?.toLowerCase() !== initial.leethub_hook.toLowerCase() ||
          expected.generation !== identity.connectionGeneration)
      ) {
        throw Error('GitHub connection changed. Reconnect before retrying.');
      }
      const base = 'https://api.github.com/repos/' + initial.leethub_hook;

      async function assertCurrent() {
        const [current, currentIdentity] = await Promise.all([
          readConnection(keys),
          credentialManager.getIdentity(),
        ]);
        if (
          keys.some(key => initial[key] !== current[key]) ||
          currentIdentity.connectionGeneration !== identity.connectionGeneration
        ) {
          throw Error('GitHub connection changed. Reconnect before retrying.');
        }
        checkConnection(current, currentIdentity);
      }

      async function call(path, method, payload) {
        await assertCurrent();
        const headers = { Accept: 'application/vnd.github+json' };
        if (payload) headers['Content-Type'] = 'application/json';
        const response = await credentialManager.authorizedFetch(
          base + path,
          {
            method,
            headers,
            ...(payload ? { body: JSON.stringify(payload) } : {}),
            signal: AbortSignal.timeout(20000),
          },
          identity.connectionGeneration,
        );
        await assertCurrent();
        return response;
      }

      async function getFile(parts) {
        const response = await call('/contents/' + encodePath(parts), 'GET');
        if (response.status === 404) return null;
        if (!response.ok) throw Error(String(response.status));
        const file = await response.json();
        await assertCurrent();
        if (
          file?.type !== 'file' ||
          typeof file.sha !== 'string' ||
          !file.sha ||
          file.encoding !== 'base64' ||
          !validBase64(file.content)
        ) {
          throw Error('GitHub file content could not be verified');
        }
        return { type: 'file', encoding: 'base64', sha: file.sha, content: file.content };
      }

      async function putFile(parts, { content, message, sha } = {}) {
        const path = encodePath(parts);
        if (
          !validBase64(content) ||
          typeof message !== 'string' ||
          !message.trim() ||
          (sha !== undefined && (typeof sha !== 'string' || !sha))
        ) {
          throw Error('Invalid repository write payload.');
        }
        const response = await call('/contents/' + path, 'PUT', { content, message, sha });
        if (response.status !== 200 && response.status !== 201) {
          throw Error(String(response.status));
        }
        const result = await response.json();
        await assertCurrent();
        if (typeof result?.content?.sha !== 'string' || !result.content.sha) {
          throw Error('GitHub write result could not be verified');
        }
        return { sha: result.content.sha };
      }

      async function getCommitMessages(parts) {
        encodePath(parts);
        const query = new URLSearchParams({ path: parts.join('/'), per_page: '10' });
        const response = await call('/commits?' + query, 'GET');
        if (!response.ok) throw Error(String(response.status));
        const commits = await response.json();
        await assertCurrent();
        if (
          !Array.isArray(commits) ||
          commits.some(item => typeof item?.commit?.message !== 'string')
        ) {
          throw Error('Invalid GitHub commit response.');
        }
        return commits.map(item => item.commit.message);
      }

      async function verifyWritableRepository() {
        const response = await call('', 'GET');
        if (!response.ok) throw Error(String(response.status));
        const repo = await response.json();
        await assertCurrent();
        if (
          typeof repo?.full_name !== 'string' ||
          repo.full_name.toLowerCase() !== initial.leethub_hook.toLowerCase() ||
          repo.permissions?.push !== true ||
          repo.archived ||
          repo.disabled
        ) {
          throw Error('GitHub repository is not writable.');
        }
      }

      return Object.freeze({ getFile, putFile, getCommitMessages, verifyWritableRepository });
    }
    return Object.freeze({ open });
  }
  globalThis.LeetoGitGitHubOperations = Object.freeze({ create });
})();
