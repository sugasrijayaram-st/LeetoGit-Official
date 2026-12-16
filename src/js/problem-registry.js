/* LeetoGit: repository-backed unique problem registry (schema 1). */
(() => {
  'use strict';
  const extensions = new Set(
    'c cpp cs sh cj dart ex erl go java js kt sql php py rkt rb rs scala swift ts'.split(' '),
  );
  const repositoryPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
  function storageKey(repo, branch) {
    if (!repositoryPattern.test(repo) || typeof branch !== 'string' || !branch)
      throw Error('Invalid repository context');
    return `leetogit_registry_v1:${repo.toLowerCase()}:${encodeURIComponent(branch)}`;
  }
  function summarize(problems) {
    const counts = { solved: 0, easy: 0, medium: 0, hard: 0 };
    for (const level of Object.values(problems)) {
      if (!['easy', 'medium', 'hard'].includes(level)) throw Error('Invalid problem difficulty');
      counts[level]++;
      counts.solved++;
    }
    return counts;
  }
  async function buildRegistry(tree, readBlob, cachedDifficulties = {}) {
    if (
      !tree ||
      tree.truncated ||
      !Array.isArray(tree.tree) ||
      typeof tree.sha !== 'string' ||
      !tree.sha
    )
      throw Error('Incomplete repository listing');
    const folders = new Map();
    for (const item of tree.tree) {
      if (item.type !== 'blob' || typeof item.path !== 'string') continue;
      const slash = item.path.lastIndexOf('/');
      if (slash < 0) continue;
      const folder = item.path.slice(0, slash);
      const match = folder
        .split('/')
        .pop()
        .match(/^(\d+)-[^/]+$/);
      if (!match) continue;
      const id = match[1].replace(/^0+(?=\d)/, '');
      if (id === '0') continue;
      const name = item.path.slice(slash + 1);
      const entry = folders.get(folder) || { id, hasCode: false, paths: [] };
      if (name === 'README.md') entry.readme = item.sha;
      const code = name.match(/^(\d+)-.+\.([a-z0-9]+)$/i);
      if (
        code &&
        code[1].replace(/^0+(?=\d)/, '') === id &&
        extensions.has(code[2].toLowerCase())
      ) {
        entry.hasCode = true;
        entry.paths.push(item.path);
      }
      folders.set(folder, entry);
    }
    const problems = Object.create(null);
    const difficulties = new Map();
    const solutionPaths = [];
    for (const entry of folders.values()) {
      if (!entry.hasCode || !entry.readme) continue;
      if (!difficulties.has(entry.readme) && Object.hasOwn(cachedDifficulties, entry.readme)) {
        const level = cachedDifficulties[entry.readme];
        if (['easy', 'medium', 'hard'].includes(level)) difficulties.set(entry.readme, level);
      }
      if (!difficulties.has(entry.readme)) {
        const blob = await readBlob(entry.readme);
        if (blob?.encoding !== 'base64' || typeof blob.content !== 'string')
          throw Error('Unsupported README encoding');
        const level = atob(blob.content)
          .match(/<h3>\s*(Easy|Medium|Hard)\s*<\/h3>/i)?.[1]
          .toLowerCase();
        if (!level) throw Error(`Cannot identify difficulty for problem ${entry.id}`);
        difficulties.set(entry.readme, level);
      }
      const level = difficulties.get(entry.readme);
      if (problems[entry.id] && problems[entry.id] !== level)
        throw Error(`Conflicting difficulty for problem ${entry.id}`);
      problems[entry.id] = level;
      solutionPaths.push(...entry.paths);
    }
    return {
      schema: 1,
      treeSha: tree.sha,
      problems,
      solutionPaths: [...new Set(solutionPaths)].sort(),
      counts: summarize(problems),
      readmeDifficulties: Object.fromEntries(difficulties),
    };
  }
  globalThis.LeetoGitRegistry = Object.freeze({ storageKey, summarize, buildRegistry });
})();
