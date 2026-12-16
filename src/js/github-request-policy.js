/* Validate future GitHub messages before dispatch. No runtime listener here. */
(() => {
  'use strict';

  // Match the current uploader's language and difficulty folder conventions.
  const languages = new Set([
    'C',
    'C++',
    'C#',
    'Bash',
    'Cangjie',
    'Dart',
    'Elixir',
    'Erlang',
    'Go',
    'Java',
    'JavaScript',
    'Javascript',
    'Kotlin',
    'MySQL',
    'MS SQL Server',
    'Oracle',
    'PHP',
    'Pandas',
    'PostgreSQL',
    'Python',
    'Python3',
    'Racket',
    'Ruby',
    'Rust',
    'Scala',
    'Swift',
    'TypeScript',
  ]);
  const extensions = new Set(
    'c cpp cs sh cj dart ex erl go java js kt sql php py rkt rb rs scala swift ts'.split(' '),
  );
  const difficulties = new Set(['Easy', 'Medium', 'Hard']);
  const metadata = new Set(['README.md', 'NOTES.md', 'Solution.md']);
  const maxBytes = 1024 * 1024;

  function fail() {
    throw Error('GitHub operation is not permitted.');
  }

  function hasShape(value, required, optional = []) {
    return (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      required.every(key => Object.hasOwn(value, key)) &&
      Object.keys(value).every(key => required.includes(key) || optional.includes(key))
    );
  }

  function validPart(part) {
    return (
      typeof part === 'string' &&
      part.length > 0 &&
      part.length <= 255 &&
      part === part.trim() &&
      !part.startsWith('.') &&
      !/[\\/%]/u.test(part) &&
      !hasControlCharacter(part)
    );
  }

  function hasControlCharacter(value) {
    return [...value].some(character => {
      const code = character.charCodeAt(0);
      return code < 0x20 || code === 0x7f;
    });
  }

  function problemMatches(folder, slug) {
    // Frontend IDs can be numeric or regional identifiers such as LCR 001.
    if (!validPart(folder) || !folder.endsWith('-' + slug)) return false;
    const id = folder.slice(0, -(slug.length + 1));
    return /^(?:0*[1-9][0-9]*|(?:LCR|LCP|LCS|剑指 Offer(?: II)?|面试题) [0-9]+(?:\.[0-9]+)?)$/u.test(
      id,
    );
  }

  function validPrefix(parts) {
    return (
      parts.length === 0 ||
      (parts.length === 1 && (parts[0] === 'LeetCode' || languages.has(parts[0]))) ||
      (parts.length === 2 &&
        difficulties.has(parts[1]) &&
        (parts[0] === 'LeetCode' || languages.has(parts[0])))
    );
  }

  function solutionMatches(filename, folder) {
    const dot = filename.lastIndexOf('.');
    if (dot <= 0 || !extensions.has(filename.slice(dot + 1))) return false;
    const stem = filename.slice(0, dot);
    return stem.startsWith(folder) && /^[A-Za-z0-9_-]*$/.test(stem.slice(folder.length));
  }

  function validatePath(parts, slug, directory) {
    const max = directory ? 3 : 4;
    if (
      !Array.isArray(parts) ||
      parts.length < (directory ? 1 : 2) ||
      parts.length > max ||
      !Array.from(parts).every(validPart)
    )
      fail();

    const folderIndex = parts.length - (directory ? 1 : 2);
    const folder = parts[folderIndex];
    if (!validPrefix(parts.slice(0, folderIndex)) || !problemMatches(folder, slug)) fail();
    if (!directory) {
      const filename = parts[parts.length - 1];
      if (!metadata.has(filename) && !solutionMatches(filename, folder)) fail();
    }
    return parts.slice();
  }

  function validatePayload(payload) {
    if (
      !hasShape(payload, ['content', 'message'], ['sha']) ||
      typeof payload.content !== 'string' ||
      payload.content.length > Math.ceil(maxBytes / 3) * 4 ||
      typeof payload.message !== 'string' ||
      !payload.message.trim() ||
      payload.message.length > 4096 ||
      (Object.hasOwn(payload, 'sha') &&
        (typeof payload.sha !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(payload.sha)))
    )
      fail();
    try {
      if (atob(payload.content).length > maxBytes) fail();
    } catch {
      fail();
    }
    return {
      content: payload.content,
      message: payload.message,
      ...(Object.hasOwn(payload, 'sha') ? { sha: payload.sha } : {}),
    };
  }

  function authorize(request, sender, extensionId) {
    if (!globalThis.LeetoGitGitHubMessagePolicy.isAuthorizedSender(sender, extensionId)) fail();
    const slug = new URL(sender.url).pathname.split('/')[2];
    if (!request || !Object.hasOwn(request, 'operation')) fail();

    switch (request.operation) {
      case 'readFile':
      case 'readCommitHistory': {
        if (!hasShape(request, ['operation', 'parts'])) fail();
        return {
          operation: request.operation,
          parts: validatePath(request.parts, slug, request.operation === 'readCommitHistory'),
        };
      }
      case 'writeFile': {
        if (!hasShape(request, ['operation', 'parts', 'payload'])) fail();
        return {
          operation: 'writeFile',
          parts: validatePath(request.parts, slug, false),
          payload: validatePayload(request.payload),
        };
      }
      case 'updateTopics': {
        // The future worker must merge topics itself, not accept raw root README content.
        if (
          !hasShape(request, ['operation', 'problem', 'topics', 'parts', 'difficulty']) ||
          !problemMatches(request.problem, slug) ||
          !difficulties.has(request.difficulty) ||
          !Array.isArray(request.topics) ||
          request.topics.length === 0 ||
          request.topics.length > 64 ||
          !Array.from(request.topics).every(
            topic =>
              typeof topic === 'string' &&
              topic.length <= 100 &&
              topic === topic.trim() &&
              /^[\p{L}\p{N}][\p{L}\p{N} &-]*$/u.test(topic),
          )
        )
          fail();
        const parts = validatePath(request.parts, slug, true);
        if (
          parts.at(-1) !== request.problem ||
          (parts.length === 3 && parts[1] !== request.difficulty)
        )
          fail();
        return {
          operation: 'updateTopics',
          problem: request.problem,
          parts,
          difficulty: request.difficulty,
          topics: [...new Set(request.topics)],
        };
      }
      default:
        fail();
    }
  }

  globalThis.LeetoGitGitHubRequestPolicy = Object.freeze({ authorize });
})();
