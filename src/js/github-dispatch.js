/* Background message routing. Callers cannot supply API URLs, tokens or root README bytes. */
(() => {
  'use strict';
  const action = 'leetogitGitHubOperation';
  const start = '<!---LeetCode Topics Start-->';
  const end = '<!---LeetCode Topics End-->';
  const header = '# LeetCode Topics';
  const columns = '| Problem Name | Difficulty |';
  const separator = '| ------- | ------- |';
  const denied = 'GitHub operation is not permitted.';
  const invalidIndex = 'GitHub topics README could not be verified';
  const knownErrors = new Set([
    denied,
    invalidIndex,
    'No GitHub connection. Reconnect GitHub.',
    'GitHub authorization expired. Reconnect GitHub.',
    'GitHub authorization must be renewed. Reconnect GitHub to continue.',
    'GitHub refresh authorization expired or was revoked. Reconnect GitHub.',
    'GitHub renewal could not be confirmed. Reconnect GitHub before retrying.',
    'GitHub token renewal is temporarily unavailable. Retry after a short wait.',
    'GitHub is temporarily limiting token renewal. Retry after a short wait.',
    'GitHub could not renew authorization. Reconnect GitHub to continue.',
    'GitHub connection changed. Retry the operation.',
    'GitHub account changed. Retry the operation.',
    'GitHub API request is invalid.',
    'GitHub API request is not permitted.',
    'GitHub renewal is not configured correctly. Contact the LeetoGit maintainer.',
    'GitHub returned an incomplete renewal response. Reconnect GitHub before retrying.',
    'GitHub credentials could not be saved safely. Reconnect GitHub before retrying.',
    'No valid GitHub repository selected.',
    'GitHub connection changed. Reconnect before retrying.',
    'GitHub repository is not writable.',
    'GitHub file content could not be verified',
    'GitHub write result could not be verified',
    'Invalid GitHub commit response.',
  ]);

  function shape(value, keys) {
    return (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every(key => Object.hasOwn(value, key))
    );
  }

  function validateEnvelope(message) {
    if (
      !shape(message, ['action', 'connection', 'request']) ||
      message.action !== action ||
      !shape(message.connection, ['repo', 'generation']) ||
      typeof message.connection.repo !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/.test(message.connection.repo) ||
      (message.connection.generation !== null &&
        (typeof message.connection.generation !== 'string' ||
          !message.connection.generation ||
          message.connection.generation.length > 128))
    )
      throw Error(denied);
    return { repo: message.connection.repo, generation: message.connection.generation };
  }

  function safeError(error) {
    const message = error?.message;
    return typeof message === 'string' &&
      (knownErrors.has(message) || /^[45][0-9]{2}$/.test(message))
      ? message
      : 'GitHub operation failed. Retry synchronization.';
  }

  function decode(content) {
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        Uint8Array.from(atob(content), ch => ch.charCodeAt(0)),
      );
    } catch {
      throw Error(invalidIndex);
    }
  }

  function encode(content) {
    const bytes = new TextEncoder().encode(content);
    if (bytes.length > 1024 * 1024) throw Error(invalidIndex);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    return btoa(binary);
  }

  // Modify only the marked index; never regenerate unrelated README content.
  function mergeTopics(original, request) {
    const nl = original.includes('\r\n') ? '\r\n' : '\n';
    let readme = original;
    const starts = readme.split(start).length - 1;
    const ends = readme.split(end).length - 1;
    if (!starts && !ends) {
      readme +=
        (readme && !readme.endsWith(nl) ? nl : '') + nl + start + nl + header + nl + end + nl;
    } else if (starts !== 1 || ends !== 1 || readme.indexOf(start) > readme.indexOf(end)) {
      throw Error(invalidIndex);
    }
    const begin = readme.indexOf(start) + start.length;
    const finish = readme.indexOf(end);
    const lines = readme.slice(begin, finish).split(/\r?\n/);
    if (lines[0] !== '' || lines.at(-1) !== '' || lines[1] !== header) throw Error(invalidIndex);
    const link = './' + request.parts.map(encodeURIComponent).join('/') + '/';
    const row = `| [${request.problem}](${link}) | ${request.difficulty} |`;
    const label = `| [${request.problem}](`;
    for (const topic of request.topics) {
      const heading = '## ' + topic;
      const matches = lines.flatMap((line, i) => (line === heading ? [i] : []));
      if (matches.length > 1) throw Error(invalidIndex);
      if (!matches.length) {
        lines.splice(lines.length - 1, 0, '', heading, columns, separator, row, '');
        continue;
      }
      const i = matches[0];
      if (lines[i + 1] !== columns || !/^\|\s*-+\s*\|\s*-+\s*\|$/.test(lines[i + 2] || ''))
        throw Error(invalidIndex);
      let stop = i + 3;
      while (lines[stop]?.startsWith('|')) stop++;
      const rows = lines.slice(i + 3, stop);
      if (rows.some(line => !/^\| \[[^\]]+\]\([^\n]+\) \| (?:Easy|Medium|Hard) \|$/.test(line)))
        throw Error(invalidIndex);
      if (rows.some(line => line.startsWith(label))) continue;
      const number = request.problem.match(/^\d+/)?.[0];
      const insert =
        number === undefined
          ? -1
          : rows.findIndex(line => {
              const existing = line.match(/^\| \[(\d+)-/)?.[1];
              return existing !== undefined && Number(existing) > Number(number);
            });
      lines.splice(insert < 0 ? stop : i + 3 + insert, 0, row);
    }
    return readme.slice(0, begin) + lines.join(nl) + readme.slice(finish);
  }

  async function updateTopics(session, request) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const file = await session.getFile(['README.md']);
      const original = file
        ? decode(file.content)
        : 'Contains topicwise list of solved problems.\n\n';
      const merged = mergeTopics(original, request);
      if (file && original === merged) return 'unchanged';
      if (!file) await session.verifyWritableRepository();
      try {
        await session.putFile(['README.md'], {
          content: encode(merged),
          message: 'Add ' + request.problem + ' to topics.',
          ...(file ? { sha: file.sha } : {}),
        });
        return file ? 'updated' : 'created';
      } catch (error) {
        if (attempt !== 0 || error?.message !== '409') throw error;
      }
    }
  }

  async function dispatch(message, sender, extensionId, operations) {
    const connection = validateEnvelope(message);
    const request = globalThis.LeetoGitGitHubRequestPolicy.authorize(
      message.request,
      sender,
      extensionId,
    );
    const session = await operations.open(connection);
    switch (request.operation) {
      case 'readFile':
        return session.getFile(request.parts);
      case 'writeFile':
        if (!Object.hasOwn(request.payload, 'sha')) await session.verifyWritableRepository();
        return session.putFile(request.parts, request.payload);
      case 'readCommitHistory':
        return session.getCommitMessages(request.parts);
      case 'updateTopics':
        return updateTopics(session, request);
      default:
        throw Error(denied);
    }
  }

  function register(runtime, operations, schedule = task => task()) {
    runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message?.action !== action) return;
      let connection;
      try {
        connection = validateEnvelope(message);
      } catch (error) {
        sendResponse({ ok: false, error: safeError(error) });
        return;
      }
      schedule(() => dispatch(message, sender, runtime.id, operations), sender, connection).then(
        result => sendResponse({ ok: true, result }),
        error => sendResponse({ ok: false, error: safeError(error) }),
      );
      return true;
    });
  }

  globalThis.LeetoGitGitHubDispatch = Object.freeze({ register });
})();
