/* global LeetoGitContentStorage */
/* Helper function to get the current LeetCode base URL */
function getLeetCodeBaseUrl() {
  const hostname = window.location.hostname;
  return `https://${hostname.includes('leetcode.cn') ? 'leetcode.cn' : 'leetcode.com'}`;
}

/* Enum for languages supported by LeetCode. */
const languages = {
  C: '.c',
  'C++': '.cpp',
  'C#': '.cs',
  Bash: '.sh',
  Cangjie: '.cj', // LeetCode CN specific
  Dart: '.dart',
  Elixir: '.ex',
  Erlang: '.erl',
  Go: '.go',
  Java: '.java',
  JavaScript: '.js',
  Javascript: '.js',
  Kotlin: '.kt',
  MySQL: '.sql',
  'MS SQL Server': '.sql',
  Oracle: '.sql',
  PHP: '.php',
  Pandas: '.py',
  PostgreSQL: '.sql',
  Python: '.py',
  Python3: '.py',
  Racket: '.rkt',
  Ruby: '.rb',
  Rust: '.rs',
  Scala: '.scala',
  Swift: '.swift',
  TypeScript: '.ts',
};

// Repo readme section markers for adding problems topic wise

// SubFolder
const basePath = 'LeetCode';

/* Difficulty of most recenty submitted question */
let difficulty = '';
/* Difficulty of most recenty submitted question */
let last_language = '';

/* state of upload for progress */
let uploadState = { uploading: false };

async function githubOperation(request) {
  const connection = await LeetoGitContentStorage.getConnection();
  if (!connection?.connected || !connection.leethub_hook || !connection.leetogit_auth_attempt) {
    throw Error('No GitHub connection. Reconnect GitHub.');
  }
  const response = await chrome.runtime.sendMessage({
    action: 'leetogitGitHubOperation',
    connection: {
      repo: connection.leethub_hook,
      generation: connection.leetogit_auth_attempt,
    },
    request,
  });
  if (!response?.ok) throw Error(response?.error || 'GitHub operation failed.');
  return response.result;
}

/* returns today's date in MM-DD-YYYY format */
function getTodaysDate() {
  const today = new Date();
  const month = today.getMonth() + 1; // fix months are zero-indexed
  const day = today.getDate();
  const year = today.getFullYear();

  const formattedMonth = month < 10 ? '0' + month : month;
  const formattedDay = day < 10 ? '0' + day : day;

  return `${formattedMonth}-${formattedDay}-${year}`;
}

/* returns time in hh-mm-ss format */
function getTime() {
  const today = new Date();
  const hours = today.getHours();
  const minutes = today.getMinutes();
  const seconds = today.getSeconds();

  const formattedHours = hours < 10 ? '0' + hours : hours;
  const formattedMinutes = minutes < 10 ? '0' + minutes : minutes;
  const formattedSeconds = seconds < 10 ? '0' + seconds : seconds;

  return `${formattedHours}-${formattedMinutes}-${formattedSeconds}`;
}
/**
 * Constructs the full GitHub API URL to upload a file to a specific path in the repository.
 *
 * @param {string} hook - GitHub repository path in the format "username/repo".
 * @param {string} basePath - Base folder path where the file will be uploaded (e.g., "algorithm/LeetCode").
 * @param {string} difficulty - Problem difficulty (e.g., "Easy", "Medium", "Hard").
 * @param {string} problem - Problem slug or directory name (e.g., "0001-two-sum").
 * @param {string} filename - Name of the file to upload (e.g., "0001-two-sum.js").
 * @param {boolean} [useDifficultyFolder=true] - Whether to include the difficulty as a subfolder.
 * @param {boolean} useLanguageFolder - Whether to include the language as a subfolder.
 * @returns {string} Full GitHub API URL for the file upload.
 */

function constructGitHubParts(
  basePath,
  difficulty,
  problem,
  filename,
  useDifficultyFolder,
  useLanguageFolder = false,
) {
  const language = useLanguageFolder && last_language ? [last_language] : [];
  const root = language.length ? language : basePath ? basePath.split('/') : [];
  return [
    ...root,
    ...(useDifficultyFolder ? [difficulty] : []),
    ...(problem ? [problem] : []),
    ...(filename ? [filename] : []),
  ];
}

const parseCustomCommitMessage = (text, problemContext) => {
  return text.replace(/{(\w+)}/g, (match, key) => {
    return Object.prototype.hasOwnProperty.call(problemContext, key) ? problemContext[key] : match;
  });
};

/* returns custom commit message or null if doesn't exist */
const getCustomCommitMessage = problemContext => {
  return LeetoGitContentStorage.get('custom_commit_message').then(result => {
    if (!result.custom_commit_message || !result.custom_commit_message.trim()) return null;
    return parseCustomCommitMessage(result.custom_commit_message, problemContext);
  });
};

/**
 * Appends a problem to the README file for a specific topic.
 * Creates a new topic if it doesn't exist. Creates a new README.md if it doesn't exist.
 *
 * @param {Array} topicTags - The topic tags in which the @p problemName is to be added.
 * @param {string} problemName - The name of the problem to be added.
 */
async function updateReadmeTopicTagsWithProblem(topicTags, problemName) {
  if (!topicTags?.length) return 'skipped';
  const { useDifficultyFolder = false, useLanguageFolder = false } =
    await LeetoGitContentStorage.get(['useDifficultyFolder', 'useLanguageFolder']);
  return githubOperation({
    operation: 'updateTopics',
    problem: problemName,
    parts: constructGitHubParts(
      basePath,
      difficulty,
      problemName,
      '',
      useDifficultyFolder,
      useLanguageFolder,
    ),
    difficulty,
    topics: topicTags.map(topic => topic.name),
  });
}

/* Main function for uploading code to GitHub repo, and callback cb is called if success */
const upload = (
  code,
  problem,
  filename,
  sha,
  commitMsg,
  cb = undefined,
  useDifficultyFolder,
  useLanguageFolder,
) => {
  const parts = constructGitHubParts(
    basePath,
    difficulty,
    problem,
    filename,
    useDifficultyFolder,
    useLanguageFolder,
  );
  return githubOperation({
    operation: 'writeFile',
    parts,
    payload: {
      message: commitMsg,
      content: code,
      ...(sha ? { sha } : {}),
    },
  })
    .then(async result => {
      await globalThis.LeetoGitSyncClient?.assertCurrent();
      const stats = await getAndInitializeStats(problem);
      stats.shas[problem][filename] = result.sha;
      return LeetoGitContentStorage.set({ stats });
    })
    .then(() => {
      console.log(`Successfully committed ${filename} to github`);
      if (cb != undefined) {
        cb();
      }
    });
};

const getAndInitializeStats = problem => {
  return LeetoGitContentStorage.get('stats').then(({ stats }) => {
    stats = normalizeStats(stats);
    if (stats.shas[problem] == null) {
      stats.shas[problem] = {};
    }

    return stats;
  });
};

function normalizeStats(stats) {
  const value =
    stats && typeof stats === 'object' && !Array.isArray(stats)
      ? stats
      : { solved: 0, easy: 0, medium: 0, hard: 0, shas: {} };
  for (const key of ['solved', 'easy', 'medium', 'hard']) {
    if (!Number.isSafeInteger(value[key]) || value[key] < 0) value[key] = 0;
  }
  if (!value.shas || typeof value.shas !== 'object' || Array.isArray(value.shas)) {
    value.shas = {};
  }
  return value;
}

const incrementStats = () => {
  return LeetoGitContentStorage.get('stats').then(async ({ stats }) => {
    await globalThis.LeetoGitSyncClient?.assertCurrent();
    stats = normalizeStats(stats);
    stats.solved += 1;
    stats.easy += difficulty === 'Easy' ? 1 : 0;
    stats.medium += difficulty === 'Medium' ? 1 : 0;
    stats.hard += difficulty === 'Hard' ? 1 : 0;
    return LeetoGitContentStorage.set({ stats });
  });
};

const checkAlreadyCompleted = async problemName => {
  const { stats } = await LeetoGitContentStorage.get('stats');
  return stats?.shas?.[problemName] ?? false;
};

/* Main function for updating code on GitHub Repo */
/* Read from existing file on GitHub */
/* Discussion posts prepended at top of README */
/* Future implementations may require appending to bottom of file */
const update = async (
  addition,
  problem,
  filename,
  commitMsg,
  shouldPreprendDiscussionPosts,
  cb = undefined,
  useDifficultyFolder,
  useLanguageFolder,
) => {
  // On conflict, re-read the latest README and rebuild the merged content.
  for (let attempt = 0; attempt < 2; attempt++) {
    const remote = await getUpdatedData(problem, filename, useDifficultyFolder, useLanguageFolder);
    const existingContent = decodeURIComponent(escape(atob(remote.content)));
    const merged = shouldPreprendDiscussionPosts ? addition + existingContent : existingContent;
    const newContent = btoa(unescape(encodeURIComponent(merged)));
    try {
      await upload(
        newContent,
        problem,
        filename,
        remote.sha,
        commitMsg,
        undefined,
        useDifficultyFolder,
        useLanguageFolder,
      );
    } catch (error) {
      if (attempt === 0 && error?.message === '409') continue;
      throw error;
    }
    if (cb !== undefined) cb();
    return;
  }
};

// Compare remote bytes, not the local SHA cache, before a normal file upload.
async function uploadLeetoGitChangedFile(
  code,
  problem,
  filename,
  commitMsg,
  cb,
  useDifficultyFolder,
  useLanguageFolder,
) {
  const parts = constructGitHubParts(
    basePath,
    difficulty,
    problem,
    filename,
    useDifficultyFolder,
    useLanguageFolder,
  );
  for (let attempt = 0; attempt < 2; attempt++) {
    const remote = await githubOperation({ operation: 'readFile', parts });
    let sha;
    if (remote) {
      sha = remote.sha;
      if ((filename === 'README.md' && problem) || atob(remote.content) === atob(code)) {
        await globalThis.LeetoGitSyncClient?.assertCurrent();
        const stats = await getAndInitializeStats(problem);
        stats.shas[problem][filename] = sha;
        await LeetoGitContentStorage.set({ stats });
        console.log('[LeetoGit] Unchanged file; commit skipped:', filename);
        if (cb !== undefined) cb();
        return 'unchanged';
      }
    }
    try {
      await upload(
        code,
        problem,
        filename,
        sha,
        commitMsg,
        cb,
        useDifficultyFolder,
        useLanguageFolder,
      );
      return sha ? 'updated' : 'created';
    } catch (error) {
      if (attempt !== 0 || error?.message !== '409') throw error;
    }
  }
}

function uploadGit(
  code,
  problemName,
  fileName,
  commitMsg,
  action,
  shouldPrependDiscussionPosts = false,
  cb = undefined,
  _diff = undefined,
) {
  // Assign difficulty
  if (_diff && _diff !== undefined) {
    difficulty = _diff.trim();
  }

  let useDifficultyFolder = false;
  let useLanguageFolder = false;

  return Promise.all([
    LeetoGitContentStorage.getConnection(),
    LeetoGitContentStorage.get(['useDifficultyFolder', 'useLanguageFolder']),
  ]).then(([connection, preferences]) => {
    globalThis.LeetoGitSyncClient?.verify(connection);

    if (connection.mode_type !== 'commit') {
      throw Error('leethub mode is not commit');
    }

    if (!connection.leethub_hook) {
      throw Error('leethub hook not defined');
    }

    useDifficultyFolder = preferences.useDifficultyFolder || false;

    useLanguageFolder = preferences.useLanguageFolder || false;

    if (action === 'upload') {
      return uploadLeetoGitChangedFile(
        code,
        problemName,
        fileName,
        commitMsg,
        cb,
        useDifficultyFolder,
        useLanguageFolder,
      );
    } else if (action === 'update') {
      return update(
        code,
        problemName,
        fileName,
        commitMsg,
        shouldPrependDiscussionPosts,
        cb,
        useDifficultyFolder,
        useLanguageFolder,
      );
    }
    throw Error('Unsupported GitHub upload action.');
  });
}

/* Gets updated GitHub data for the specific file in repo in question */
async function getUpdatedData(problem, filename, useDifficultyFolder, useLanguageFolder) {
  const parts = constructGitHubParts(
    basePath,
    difficulty,
    problem,
    filename,
    useDifficultyFolder,
    useLanguageFolder,
  );
  const remote = await githubOperation({ operation: 'readFile', parts });
  if (!remote) throw Error('404');
  return remote;
}

/* Checks if an elem/array exists and has length */
function checkElem(elem) {
  return elem && elem.length > 0;
}

function convertToSlug(string) {
  const a = 'àáâäæãåāăąçćčđďèéêëēėęěğǵḧîïíīįìłḿñńǹňôöòóœøōõőṕŕřßśšşșťțûüùúūǘůűųẃẍÿýžźż·/_,:;';
  const b = 'aaaaaaaaaacccddeeeeeeeegghiiiiiilmnnnnoooooooooprrsssssttuuuuuuuuuwxyyzzz------';
  const p = new RegExp(a.split('').join('|'), 'g');

  return string
    .toString()
    .toLowerCase()
    .replace(/\s+/g, '-') // Replace spaces with -
    .replace(p, c => b.charAt(a.indexOf(c))) // Replace special characters
    .replace(/&/g, '-and-') // Replace & with 'and'
    .replace(/[^\w-]+/g, '') // Remove all non-word characters
    .replace(/--+/g, '-') // Replace multiple - with single -
    .replace(/^-+/, '') // Trim - from start of text
    .replace(/-+$/, ''); // Trim - from end of text
}

function addLeadingZeros(title) {
  const maxTitlePrefixLength = 4;
  var len = title.split('-')[0].length;
  if (len < maxTitlePrefixLength) {
    return '0'.repeat(4 - len) + title;
  }
  return title;
}

function formatStats(time, timePercentile, space, spacePercentile) {
  return `Time: ${time} (${timePercentile}%), Space: ${space} (${spacePercentile}%) - LeetHub`;
}

function getGitIcon() {
  // Create an SVG element
  var gitSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  gitSvg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  gitSvg.setAttribute('width', '24');
  gitSvg.setAttribute('height', '24');
  gitSvg.setAttribute('viewBox', '0 0 114.8625 114.8625');

  // Create a path element inside the SVG
  var gitPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  gitPath.setAttribute('fill', '#100f0d');
  gitPath.setAttribute(
    'd',
    'm112.693375 52.3185-50.149-50.146875c-2.886625-2.88875-7.57075-2.88875-10.461375 0l-10.412625 10.4145 13.2095 13.2095C57.94975 24.759 61.47025 25.45475 63.9165 27.9015c2.461 2.462 3.150875 6.01275 2.087375 9.09375l12.732 12.7305c3.081-1.062 6.63325-.3755 9.09425 2.088875 3.4375 3.4365 3.4375 9.007375 0 12.44675-3.44 3.4395-9.00975 3.4395-12.45125 0-2.585375-2.587875-3.225125-6.387125-1.914-9.57275l-11.875-11.874V74.06075c.837375.415 1.628375.96775 2.326625 1.664 3.4375 3.437125 3.4375 9.007375 0 12.44975-3.4375 3.436-9.01125 3.436-12.44625 0-3.4375-3.442375-3.4375-9.012625 0-12.44975.849625-.848625 1.8335-1.490625 2.88325-1.920375V42.26925c-1.04975-.42975-2.03125-1.066375-2.88325-1.920875-2.6035-2.602625-3.23-6.424375-1.894625-9.622125L36.55325 17.701875 2.1660125 52.086125c-2.88818 2.891125-2.88818 7.57525 0 10.463875l50.1513625 50.146975c2.88725 2.88818125 7.569875 2.88818125 10.461375 0l49.914625-49.9146c2.889625-2.889125 2.889625-7.575625 0-10.463875',
  );

  gitSvg.appendChild(gitPath);
  return gitSvg;
}

function getToolTip() {
  var toolTip = document.createElement('div');
  toolTip.id = 'toolTip';
  toolTip.className = 'hidden';

  LeetoGitContentStorage.get('dontShowToolTip').then(({ dontShowToolTip }) => {
    if (dontShowToolTip) {
      return toolTip;
    } else {
      toolTip.textContent =
        'You may select from earlier submissions to push. \r\n\r\n You may maintain multiple versions by adding a suffix with a right-click.';
      toolTip.className =
        'fixed bg-sd-popover text-sd-popover-foreground rounded-sd-md z-modal text-xs text-left font-normal whitespace-pre-line shadow w-48 p-2 border-sd-border border cursor-default translate-y-20 transition-opacity opacity-0 duration-300 group-hover:opacity-100';
      toolTip.appendChild(getDontShowContainer());
      toolTip.addEventListener('click', event => event.stopPropagation());
    }
  });
  return toolTip;
}

function getDontShowContainer() {
  var dontShowContainer = document.createElement('div');
  dontShowContainer.className = 'flex item-center justify-center gap-1 mt-2';

  var lable = document.createElement('label');
  lable.htmlFor = 'dontShowCheckBox';
  lable.textContent = 'dont show it again';

  var checkBox = document.createElement('input');
  checkBox.type = 'checkbox';
  checkBox.id = 'dontShowCheckBox';
  checkBox.addEventListener('click', function (event) {
    event.stopPropagation();
    if (this.checked) {
      LeetoGitContentStorage.set({ dontShowToolTip: true });
      document.getElementById('toolTip').className = document
        .getElementById('toolTip')
        .className.replace('group-hover:opacity-100', '');
    }
  });

  dontShowContainer.appendChild(checkBox);
  dontShowContainer.appendChild(lable);
  return dontShowContainer;
}

/* Discussion Link - When a user makes a new post, the link is prepended to the README for that problem.*/
document.addEventListener('click', event => {
  const element = event.target;
  const oldPath = window.location.pathname;

  /* Act on Post button click */
  /* Complex since "New" button shares many of the same properties as "Post button */
  if (
    element.classList.contains('icon__3Su4') ||
    (element.parentElement != null &&
      (element.parentElement.classList.contains('icon__3Su4') ||
        element.parentElement.classList.contains('btn-content-container__214G') ||
        element.parentElement.classList.contains('header-right__2UzF')))
  ) {
    const expected = LeetoGitSyncClient.snapshot();
    setTimeout(async function () {
      if (!(await isAutomaticSyncEnabled())) return;
      /* Only post if post button was clicked and url changed */
      if (
        oldPath !== window.location.pathname &&
        oldPath === window.location.pathname.substring(0, oldPath.length) &&
        !Number.isNaN(window.location.pathname.charAt(oldPath.length))
      ) {
        const date = new Date();
        const currentDate = `${date.getDate()}/${date.getMonth()}/${date.getFullYear()} at ${date.getHours()}:${date.getMinutes()}`;
        const addition = `[Discussion Post (created on ${currentDate})](${window.location})  \n`;
        const problemName = window.location.pathname.split('/')[2]; // must be true.

        await runLeetoGitProtectedTask(expected, () =>
          uploadGit(
            addition,
            problemName,
            'README.md',
            `Prepend discussion post: ${problemName}`,
            'update',
            true,
          ),
        );
      }
    }, 1000);
  }
});

function LeetCodeV1() {
  this.progressSpinnerElementId = 'leethub_progress_elem';
  this.progressSpinnerElementClass = 'leethub_progress';
  this.injectSpinnerStyle();
}
LeetCodeV1.prototype.init = async function () {};
/* Function for finding and parsing the full code. */
/* - At first find the submission details url. */
/* - Then send a request for the details page. */
/* - Parse the code from the html reponse. */
/* - Parse the stats from the html response (explore section) */
LeetCodeV1.prototype.findAndUploadCode = function (
  problemName,
  fileName,
  commitMsg,
  action,
  cb = undefined,
) {
  /* Get the submission details url from the submission page. */
  let submissionURL;
  const e = document.getElementsByClassName('status-column__3SUg');
  if (checkElem(e)) {
    // for normal problem submisson
    const submissionRef = e[1].innerHTML.split(' ')[1];
    submissionURL = getLeetCodeBaseUrl() + submissionRef.split('=')[1].slice(1, -1);
  } else {
    // for a submission in explore section
    const submissionRef = document.getElementById('result-state');
    submissionURL = submissionRef.href;
  }

  if (submissionURL == undefined) {
    return;
  }
  /* Request for the submission details page */
  return fetch(submissionURL)
    .then(res => {
      if (res.status == 200) {
        return res.text();
      } else {
        throw new Error('' + res.status);
      }
    })
    .then(responseText => {
      const doc = new DOMParser().parseFromString(responseText, 'text/html');
      /* the response has a js object called pageData. */
      /* Pagedata has the details data with code about that submission */
      const scripts = doc.getElementsByTagName('script');
      for (let i = 0; i < scripts.length; i++) {
        const text = scripts[i].innerText;
        if (text.includes('pageData')) {
          /* Extract the full code */
          const firstIndex = text.indexOf('submissionCode');
          const lastIndex = text.indexOf('editCodeUrl');
          let slicedText = text.slice(firstIndex, lastIndex);
          /* slicedText has form "submissionCode: 'Details code'" */
          /* Find the index of first and last single inverted coma. */
          const firstInverted = slicedText.indexOf("'");
          const lastInverted = slicedText.lastIndexOf("'");
          /* Extract only the code */
          const codeUnicoded = slicedText.slice(firstInverted + 1, lastInverted);
          /* The code has some unicode. Replacing all unicode with actual characters */
          const code = codeUnicoded.replace(/\\u[\dA-F]{4}/gi, function (match) {
            return String.fromCharCode(parseInt(match.replace(/\\u/g, ''), 16));
          });

          /* For a submission in explore section we do not get probStat beforehand.
            So, parse statistics from submisson page */
          if (!commitMsg) {
            slicedText = text.slice(text.indexOf('runtime'), text.indexOf('memory'));
            const resultRuntime = slicedText.slice(
              slicedText.indexOf("'") + 1,
              slicedText.lastIndexOf("'"),
            );
            slicedText = text.slice(text.indexOf('memory'), text.indexOf('total_correct'));
            const resultMemory = slicedText.slice(
              slicedText.indexOf("'") + 1,
              slicedText.lastIndexOf("'"),
            );
            commitMsg = `Time: ${resultRuntime}, Memory: ${resultMemory} - LeetHub`;
          }
          if (code != null) {
            return uploadGit(
              btoa(unescape(encodeURIComponent(code))),
              problemName,
              fileName,
              commitMsg,
              action,
              false,
              cb,
            );
          }
        }
      }
    });
};
// Returns the language extension
LeetCodeV1.prototype.getLanguageExtension = function () {
  const tag = [
    ...document.getElementsByClassName('ant-select-selection-selected-value'),
    ...document.getElementsByClassName('Select-value-label'),
  ];
  if (tag && tag.length > 0) {
    for (let i = 0; i < tag.length; i += 1) {
      const elem = tag[i].textContent;
      if (elem !== undefined && languages[elem] !== undefined) {
        return languages[elem];
      }
    }
  }
  return null;
};
LeetCodeV1.prototype.getLanguage = function () {
  const tag = [
    ...document.getElementsByClassName('ant-select-selection-selected-value'),
    ...document.getElementsByClassName('Select-value-label'),
  ];
  if (tag && tag.length > 0) {
    for (let i = 0; i < tag.length; i += 1) {
      const elem = tag[i].textContent;
      if (elem !== undefined && languages[elem] !== undefined) {
        return elem;
      }
    }
  }
  return '';
};
/* function to get the notes if there is any
 the note should be opened atleast once for this to work
 this is because the dom is populated after data is fetched by opening the note */
LeetCodeV1.prototype.getNotesIfAny = function () {
  // there are no notes on expore
  if (document.URL.startsWith(`${getLeetCodeBaseUrl()}/explore/`)) return '';

  let notes = '';
  if (
    checkElem(document.getElementsByClassName('notewrap__eHkN')) &&
    checkElem(
      document
        .getElementsByClassName('notewrap__eHkN')[0]
        .getElementsByClassName('CodeMirror-code'),
    )
  ) {
    const notesdiv = document
      .getElementsByClassName('notewrap__eHkN')[0]
      .getElementsByClassName('CodeMirror-code')[0];
    if (notesdiv) {
      for (let i = 0; i < notesdiv.childNodes.length; i++) {
        if (notesdiv.childNodes[i].childNodes.length == 0) continue;
        const text = notesdiv.childNodes[i].childNodes[0].innerText;
        if (text) {
          notes = `${notes}\n${text.trim()}`.trim();
        }
      }
    }
  }
  return notes.trim();
};
// Returns a slugged num+title variation e.g. 0001-two-sum
LeetCodeV1.prototype.getProblemNameSlug = function () {
  const questionElem = document.getElementsByClassName('content__u3I1 question-content__JfgR');
  const questionDescriptionElem = document.getElementsByClassName('question-description__3U1T');
  let questionTitle = 'unknown-problem';
  if (checkElem(questionElem)) {
    let qtitle = document.getElementsByClassName('css-v3d350');
    if (checkElem(qtitle)) {
      questionTitle = qtitle[0].innerHTML;
    }
  } else if (checkElem(questionDescriptionElem)) {
    let qtitle = document.getElementsByClassName('question-title');
    if (checkElem(qtitle)) {
      questionTitle = qtitle[0].innerText;
    }
  }
  return addLeadingZeros(convertToSlug(questionTitle));
};
/* Gets the success state of the solution and updates html elements with new classes */
LeetCodeV1.prototype.getSuccessStateAndUpdate = function () {
  const successTag = document.getElementsByClassName('success__3Ai7');
  const resultState = document.getElementById('result-state');

  // check success state for a normal problem
  if (
    checkElem(successTag) &&
    successTag[0].className === 'success__3Ai7' &&
    successTag[0].innerText.trim() === 'Success'
  ) {
    console.log(successTag[0]);
    successTag[0].classList.add('marked_as_success');
    return true;
  }
  // check success state for a explore section problem
  else if (
    resultState &&
    resultState.className === 'text-success' &&
    resultState.innerText === 'Accepted'
  ) {
    resultState.classList.add('marked_as_success');
    return true;
  }

  return false;
};
/* Parser function for time/space stats */
LeetCodeV1.prototype.parseStats = function () {
  const probStats = document.getElementsByClassName('data__HC-i');
  if (!checkElem(probStats)) {
    return null;
  }
  const time = probStats[0].textContent;
  const timePercentile = probStats[1].textContent;
  const space = probStats[2].textContent;
  const spacePercentile = probStats[3].textContent;

  return `Time: ${time} (${timePercentile}), Space: ${space} (${spacePercentile}) - LeetHub`;
};
/* Parser function for the question, question title, question difficulty, and tags */
LeetCodeV1.prototype.parseQuestion = function () {
  let questionUrl = window.location.href;
  if (questionUrl.endsWith('/submissions/')) {
    questionUrl = questionUrl.substring(0, questionUrl.lastIndexOf('/submissions/') + 1);
  }
  const questionElem = document.getElementsByClassName('content__u3I1 question-content__JfgR');
  const questionDescriptionElem = document.getElementsByClassName('question-description__3U1T');
  if (checkElem(questionElem)) {
    const qbody = questionElem[0].innerHTML;

    // Problem title.
    let qtitle = document.getElementsByClassName('css-v3d350');
    if (checkElem(qtitle)) {
      qtitle = qtitle[0].innerHTML;
    } else {
      qtitle = 'unknown-problem';
    }

    // Problem difficulty, each problem difficulty has its own class.
    const isHard = document.getElementsByClassName('css-t42afm');
    const isMedium = document.getElementsByClassName('css-dcmtd5');
    const isEasy = document.getElementsByClassName('css-14oi08n');

    if (checkElem(isEasy)) {
      difficulty = 'Easy';
    } else if (checkElem(isMedium)) {
      difficulty = 'Medium';
    } else if (checkElem(isHard)) {
      difficulty = 'Hard';
    }
    // Final formatting of the contents of the README for each problem
    const markdown = `<h2><a href="${questionUrl}">${qtitle}</a></h2><h3>${difficulty}</h3><hr>${qbody}`;
    return markdown;
  } else if (checkElem(questionDescriptionElem)) {
    let questionTitle = document.getElementsByClassName('question-title');
    if (checkElem(questionTitle)) {
      questionTitle = questionTitle[0].innerText;
    } else {
      questionTitle = 'unknown-problem';
    }

    const questionBody = questionDescriptionElem[0].innerHTML;
    const markdown = `<h2>${questionTitle}</h2><hr>${questionBody}`;

    return markdown;
  }
};
/* Injects a spinner on left side to the "Run Code" button */
LeetCodeV1.prototype.startSpinner = function () {
  try {
    let elem = document.getElementById('leethub_progress_anchor_element');
    if (!elem) {
      elem = document.createElement('span');
      elem.id = 'leethub_progress_anchor_element';
      elem.style = 'margin-right: 20px;padding-top: 2px;';
    }
    elem.innerHTML = `<div id="${this.progressSpinnerElementId}" class="${this.progressSpinnerElementClass}"></div>`;
    this.insertToAnchorElement(elem);
    uploadState.uploading = true;
  } catch (error) {
    console.log(error);
  }
};
/* Injects css style required for the upload progress indicator */
LeetCodeV1.prototype.injectSpinnerStyle = function () {
  const style = document.createElement('style');
  style.textContent = `.${this.progressSpinnerElementClass} {pointer-events: none;width: 2.0em;height: 2.0em;border: 0.4em solid transparent;border-color: #eee;border-top-color: #3E67EC;border-radius: 50%;animation: loadingspin 1s linear infinite;} @keyframes loadingspin { 100% { transform: rotate(360deg) }}`;
  document.head.append(style);
};
/* Inserts an anchor element that is specific to the page you are on (e.g. Explore) */
LeetCodeV1.prototype.insertToAnchorElement = function (elem) {
  if (document.URL.startsWith('${getLeetCodeBaseUrl()}/explore/')) {
    const action = document.getElementsByClassName('action');
    if (
      checkElem(action) &&
      checkElem(action[0].getElementsByClassName('row')) &&
      checkElem(action[0].getElementsByClassName('row')[0].getElementsByClassName('col-sm-6')) &&
      action[0].getElementsByClassName('row')[0].getElementsByClassName('col-sm-6').length > 1
    ) {
      const target = action[0]
        .getElementsByClassName('row')[0]
        .getElementsByClassName('col-sm-6')[1];
      elem.className = 'pull-left';
      if (target.childNodes.length > 0) target.childNodes[0].prepend(elem);
    }
  } else {
    if (checkElem(document.getElementsByClassName('action__38Xc'))) {
      const target = document.getElementsByClassName('action__38Xc')[0];
      elem.className = 'runcode-wrapper__8rXm';
      if (target.childNodes.length > 0) target.childNodes[0].prepend(elem);
    }
  }
};
/* Creates a ✔️ tick mark before "Run Code" button signaling LeetHub has done its job */
LeetCodeV1.prototype.markUploaded = function () {
  const elem = document.getElementById(this.progressSpinnerElementId);
  if (elem) {
    elem.className = '';
    elem.style =
      'display: inline-block;transform: rotate(45deg);height:24px;width:12px;border-bottom:7px solid #78b13f;border-right:7px solid #78b13f;';
  }
};
/* Creates a ❌ failed tick mark before "Run Code" button signaling that upload failed */
LeetCodeV1.prototype.markUploadFailed = function () {
  const elem = document.getElementById(this.progressSpinnerElementId);
  if (elem) {
    elem.className = '';
    elem.style =
      'display: inline-block;transform: rotate(45deg);height:24px;width:12px;border-bottom:7px solid red;border-right:7px solid red;';
  }
};
/**
 * Injects the interceptor script into the page's "Main World"
 * and listens for messages from the injected script.
 */
LeetCodeV2.prototype.injectAndListen = function () {
  // Reserve before LeetCode's response can arrive. A rejected reservation is
  // never retried against a newer destination by the automatic path.
  const reservations = new Map();
  let lastRequestId = 0;
  window.addEventListener('leetogitSubmissionStarted', event => {
    const requestId = event.detail?.requestId;
    if (
      !Number.isSafeInteger(requestId) ||
      requestId < 1 ||
      reservations.has(requestId) ||
      reservations.size >= 32
    )
      return;
    const expected = LeetoGitSyncClient.snapshot();
    const reservation = LeetoGitSyncClient.reserve(expected).then(
      lease => ({ lease }),
      error => ({ error }),
    );
    reservations.set(requestId, reservation);
  });
  window.addEventListener('leetHubSubmissionId', async event => {
    const { requestId, submissionId } = event.detail || {};
    const reservation = reservations.get(requestId);
    reservations.delete(requestId);
    if (
      Number.isSafeInteger(requestId) &&
      requestId >= lastRequestId &&
      /^\d+$/.test(String(submissionId ?? ''))
    ) {
      lastRequestId = requestId;
      window.leethubLastSubmissionId = submissionId;
    }
    if (!reservation) {
      this.leetoGitPendingNotice?.cancel();
      if (LeetoGitSyncClient.snapshot())
        showLeetoGitAdmissionWarning(
          this,
          Error('Submission started before LeetoGit could reserve its destination.'),
        );
      return;
    }
    const { lease, error } = await reservation;
    if (!lease) {
      this.leetoGitPendingNotice?.cancel();
      if (error) showLeetoGitAdmissionWarning(this, error);
      return;
    }
    await this.processSubmission(submissionId, lease);
  });
  window.addEventListener('leetogitSubmissionFinished', event => {
    const requestId = event.detail?.requestId;
    const reservation = reservations.get(requestId);
    reservations.delete(requestId);
    if (reservation) void reservation.then(({ lease }) => lease?.release());
  });

  window.addEventListener('leetHubSolutionPost', async event => {
    const { requestId, questionSlug, content, title } = event.detail || {};
    const reservation = reservations.get(requestId);
    reservations.delete(requestId);
    if (!reservation) return;
    const { lease, error } = await reservation;
    if (!lease) {
      if (error) showLeetoGitAdmissionWarning(this, error);
      return;
    }
    await this.handleSolutionPost(questionSlug, content, title, lease);
  });
};

/**
 * The main function that handles the entire commit process based on the submissionId.
 */
// Automatic synchronization guard
async function isAutomaticSyncEnabled() {
  try {
    const data = await LeetoGitContentStorage.get('leetogit_sync_enabled');
    return data.leetogit_sync_enabled !== false;
  } catch {
    return false;
  }
}
LeetCodeV2.prototype.processSubmission = async function (submissionId, lease) {
  let handedOff = false;
  try {
    const key = String(submissionId ?? '');
    if (!/^\d+$/.test(key) || !lease) return;
    // A reservation belongs to this ID even if another response arrives later.
    if (!(await isAutomaticSyncEnabled())) {
      this.leetoGitPendingNotice?.cancel();
      return;
    }
    if (
      (this.leetoGitBusy && this.leetoGitActiveSubmissionId === key) ||
      this.leetoGitCompletedIds?.has(key)
    ) {
      this.leetoGitPendingNotice?.cancel();
      return;
    }
    this.leetoGitLease = lease;
    this.leetoGitLeaseSubmissionId = submissionId;
    loader(this);
    handedOff = true;
  } catch (error) {
    this.leetoGitBusy = false;
    showLeetoGitAdmissionWarning(this, error);
  } finally {
    if (!handedOff) await lease?.release();
  }
};

function LeetCodeV2() {
  this.submissionData;
  this.progressSpinnerElementId = 'leethub_progress_elem';
  this.progressSpinnerElementClass = 'leethub_progress';
  this.injectSpinnerStyle();
  this.injectAndListen();
  // Optional UI must not prevent the submission listener from loading.
  try {
    this.addManualSubmitButton();
  } catch {
    /* Toolbar may still be rendering. */
  }
}
// Verify server-provided acceptance before any repository write.
function classifyLeetoGitResult(data, isCN) {
  if (!data || typeof data !== 'object') return 'unknown';
  if (isCN) {
    if (data.isMine !== true) return 'unknown';
    if (['Accepted', '通过'].includes(data.statusDisplay)) return 'accepted';
    if (
      [
        'Wrong Answer',
        'Runtime Error',
        'Time Limit Exceeded',
        'Memory Limit Exceeded',
        'Compile Error',
        'Compilation Error',
        '解答错误',
        '执行出错',
        '超出时间限制',
        '编译错误',
      ].includes(data.statusDisplay)
    )
      return 'rejected';
    return 'unknown';
  }
  if (data.statusCode === 10 || data.statusCode === '10') return 'accepted';
  if (
    [11, 12, 13, 14, 15, 20].some(
      code => data.statusCode === code || data.statusCode === String(code),
    )
  )
    return 'rejected';
  return 'unknown';
}

async function verifyLeetoGitResult(
  read,
  isCN,
  pause = ms => new Promise(resolve => setTimeout(resolve, ms)),
) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const data = await read();
    const status = classifyLeetoGitResult(data, isCN);
    if (status === 'accepted') return data;
    if (status === 'rejected') throw Error('Submission not accepted; GitHub upload skipped.');
    if (attempt < 9) await pause(1000);
  }
  throw Error('Submission acceptance not verified; GitHub upload skipped.');
}

LeetCodeV2.prototype.init = async function (submissionId = window.leethubLastSubmissionId) {
  this.submissionData = undefined;
  this.questionDetails = undefined;
  if (!submissionId) {
    throw Error('Could not find a recent submission ID. Please submit again.');
  }
  // Query for getting the solution runtime and memory stats, the code, the coding language, the question id, question title and question difficulty
  const isCN = getLeetCodeBaseUrl() === 'https://leetcode.cn';
  const submissionDetailsQuery = {
    query: isCN
      ? `
query submissionDetails($submissionId: ID!) {
  submissionDetail(submissionId: $submissionId) {
    code
    timestamp
    statusDisplay
    isMine
    lang
    langVerboseName
    runtimeDisplay: runtime
    memoryDisplay: memory

    memory: rawMemory

    runtimePercentile
    memoryPercentile

    question {
      questionId
      titleSlug
      hasFrontendPreview
    }

    user {
      realName
      userAvatar
      userSlug
    }

    passedTestCaseCnt
    totalTestCaseCnt

    ... on GeneralSubmissionNode {
      outputDetail {
        codeOutput
        expectedOutput
        input
        compileError
        runtimeError # in outputDetail
        lastTestcase
      }
    }
  }
}`
      : '\n    query submissionDetails($submissionId: Int!) {\n  submissionDetails(submissionId: $submissionId) {\n    runtime\n    runtimeDisplay\n    runtimePercentile\n    runtimeDistribution\n    memory\n    memoryDisplay\n    memoryPercentile\n    memoryDistribution\n    code\n    timestamp\n    statusCode\n    lang {\n      name\n      verboseName\n    }\n    question {\n      questionId\n    questionFrontendId\n    title\n    titleSlug\n    content\n    difficulty\n    }\n    notes\n    topicTags {\n      tagId\n      slug\n      name\n    }\n    runtimeError\n  }\n}\n    ',
    variables: { submissionId: submissionId },
    operationName: 'submissionDetails',
  };
  const submissionDetailsOptions = {
    method: 'POST',
    headers: {
      cookie: document.cookie, // required to authorize the API request
      'content-type': 'application/json',
    },
    body: JSON.stringify(submissionDetailsQuery),
  };
  this.submissionData = await verifyLeetoGitResult(async () => {
    if (!hasLeetoGitContext()) throw Error('Extension context invalidated.');
    const res = await fetch(`${getLeetCodeBaseUrl()}/graphql/`, submissionDetailsOptions);
    if (!res.ok) throw Error('LeetCode HTTP ' + res.status);
    const body = await res.json();
    if (body.errors?.length) throw Error('Unable to verify submission result');
    return isCN ? body.data?.submissionDetail : body.data?.submissionDetails;
  }, isCN);
  console.info('[LeetoGit] Acceptance verified', String(submissionId));

  const questionDetailsQuery = {
    query:
      '\n    query questionDetail($titleSlug: String!) {\n  question(titleSlug: $titleSlug) {\n    title\n    titleSlug\n    questionId\n    questionFrontendId\n    questionTitle\n    translatedTitle\n    content\n    translatedContent\n    categoryTitle\n    difficulty\n    stats\n    topicTags {\n      name\n      slug\n      translatedName\n    }\n  }\n}\n',
    variables: { titleSlug: this.submissionData.question.titleSlug },
    operationName: 'questionDetail',
  };
  const questionDetailsOptions = {
    method: 'POST',
    headers: {
      cookie: document.cookie,
      'content-type': 'application/json',
    },
    body: JSON.stringify(questionDetailsQuery),
  };
  const questionDetailsData = await fetch(
    getLeetCodeBaseUrl() + '/graphql/',
    questionDetailsOptions,
  )
    .then(res => res.json())
    .then(res => res.data.question);
  this.questionDetails = questionDetailsData;
};
LeetCodeV2.prototype.findAndUploadCode = function (
  problemName,
  fileName,
  commitMsg,
  action,
  cb = undefined,
) {
  const code = this.getCode();
  if (!code) {
    throw new Error('No solution code found');
  }

  return uploadGit(
    btoa(unescape(encodeURIComponent(code))),
    problemName,
    fileName,
    commitMsg,
    action,
    false,
    cb,
  );
};
LeetCodeV2.prototype.getCode = function () {
  if (this.submissionData != null) {
    return this.submissionData.code;
  }

  const code = document.getElementsByTagName('code');
  if (!checkElem(code)) {
    return null;
  }

  return code[0].innerText;
};
LeetCodeV2.prototype.getLanguageExtension = function () {
  if (this.submissionData != null) {
    return languages[this.submissionData.lang.verboseName ?? this.submissionData.langVerboseName];
  }

  const tag = document.querySelector('button[id^="headlessui-listbox-button"]');
  if (!tag) {
    throw new Error('No language button found');
  }

  const lang = tag.innerText;
  if (languages[lang] === undefined) {
    throw new Error('Unknown Language: ' + { lang });
  }

  return languages[lang];
};
LeetCodeV2.prototype.getLanguage = function () {
  if (this.submissionData != null) {
    return this.submissionData.lang.verboseName;
  }
  return '';
};

LeetCodeV2.prototype.getNotesIfAny = function () {};

LeetCodeV2.prototype.extractQuestionNumber = function () {
  return this.submissionData.question.questionFrontendId ?? this.submissionData.question.questionId;
};

/**
 * Gets a formatted problem name slug from the LeetCodeV2 instance.
 * @returns {string} A string combining the problem number and the slug title.
 */
LeetCodeV2.prototype.getProblemNameSlug = function () {
  const slugTitle = this.submissionData.question.titleSlug;
  const qNum = this.extractQuestionNumber();
  return addLeadingZeros(qNum + '-' + slugTitle);
};

LeetCodeV2.prototype.getSuccessStateAndUpdate = function () {
  const successTag = document.querySelectorAll('[data-e2e-locator="submission-result"]');
  if (checkElem(successTag)) {
    console.log(successTag[0]);
    successTag[0].classList.add('marked_as_success');
    return true;
  }
  return false;
};
LeetCodeV2.prototype.parseStats = function () {
  if (this.submissionData != null) {
    const runtimePercentile =
      Math.round((this.submissionData.runtimePercentile + Number.EPSILON) * 100) / 100;
    const spacePercentile =
      Math.round((this.submissionData.memoryPercentile + Number.EPSILON) * 100) / 100;
    return {
      time: this.submissionData.runtimeDisplay,
      timePercentile: runtimePercentile,
      space: this.submissionData.memoryDisplay,
      spacePercentile: spacePercentile,
      problemTopic: this.questionDetails?.topicTags?.[0]?.name ?? 'UNKNOWN',
    };
  }

  // Doesn't work unless we wait for page to finish loading.
  setTimeout(() => {}, 1000);
  const probStats = document.getElementsByClassName('flex w-full pb-4')[0].innerText.split('\n');
  if (!checkElem(probStats)) {
    return null;
  }

  const time = probStats[1];
  const timePercentile = probStats[3];
  const space = probStats[5];
  const spacePercentile = probStats[7];

  return formatStats(time, timePercentile, space, spacePercentile);
};
LeetCodeV2.prototype.parseQuestion = function () {
  let markdown;
  if (this.submissionData != null) {
    const questionUrl = window.location.href.split('/submissions')[0];
    const qTitle = `${this.extractQuestionNumber()}. ${this.submissionData.question.title}`;
    const qBody = this.parseQuestionDescription();

    difficulty = this.submissionData.question.difficulty;

    // Final formatting of the contents of the README for each problem
    markdown = `<h2><a href="${questionUrl}">${qTitle}</a></h2><h3>${difficulty}</h3><hr>${qBody}`;
  } else {
    // TODO: get the README markdown via scraping. Right now this isn't possible.
    markdown = null;
  }

  return markdown;
};
LeetCodeV2.prototype.parseQuestionTitle = function () {
  if (this.submissionData != null) {
    return this.submissionData.question.title;
  }

  let questionTitle = document
    .getElementsByTagName('title')[0]
    .innerText.split(' ')
    .slice(0, -2)
    .join(' ');

  if (questionTitle === '') {
    questionTitle = 'unknown-problem';
  }

  return questionTitle;
};
LeetCodeV2.prototype.parseQuestionDescription = function () {
  if (this.submissionData != null) {
    return this.submissionData.question.content;
  }

  const description = document.getElementsByName('description');
  if (!checkElem(description)) {
    return null;
  }
  return description[0].content;
};
LeetCodeV2.prototype.parseDifficulty = function () {
  if (this.submissionData != null) {
    return this.submissionData.question.difficulty;
  }

  const diffElement = document.getElementsByClassName('mt-3 flex space-x-4');
  if (checkElem(diffElement)) {
    return diffElement[0].children[0].innerText;
  }
  // Else, we're not on the description page. Nothing we can do.
  return 'unknown';
};
LeetCodeV2.prototype.startSpinner = function () {
  let elem = document.getElementById('leethub_progress_anchor_element');
  if (!elem) {
    elem = document.createElement('span');
    elem.id = 'leethub_progress_anchor_element';
    elem.style = 'margin-right: 20px;padding-top: 2px;';
  }
  elem.innerHTML = `<div id="${this.progressSpinnerElementId}" class="${this.progressSpinnerElementClass}"></div>`;
  this.insertToAnchorElement(elem);
  uploadState.uploading = true;
};
LeetCodeV2.prototype.injectSpinnerStyle = function () {
  const style = document.createElement('style');
  style.textContent = `.${this.progressSpinnerElementClass} {pointer-events: none;width: 2.0em;height: 2.0em;border: 0.4em solid transparent;border-color: #eee;border-top-color: #3E67EC;border-radius: 50%;animation: loadingspin 1s linear infinite;} @keyframes loadingspin { 100% { transform: rotate(360deg) }}`;
  document.head.append(style);
};
LeetCodeV2.prototype.insertToAnchorElement = function (elem) {
  if (document.URL.startsWith('${getLeetCodeBaseUrl()}/explore/')) {
    // TODO: support spinner when answering problems on Explore pages
    //   action = document.getElementsByClassName('action');
    //   if (
    //     checkElem(action) &&
    //     checkElem(action[0].getElementsByClassName('row')) &&
    //     checkElem(action[0].getElementsByClassName('row')[0].getElementsByClassName('col-sm-6')) &&
    //     action[0].getElementsByClassName('row')[0].getElementsByClassName('col-sm-6').length > 1
    //   ) {
    //     target = action[0].getElementsByClassName('row')[0].getElementsByClassName('col-sm-6')[1];
    //     elem.className = 'pull-left';
    //     if (target.childNodes.length > 0) target.childNodes[0].prepend(elem);
    //   }
    return;
  }

  if (checkElem(document.getElementsByClassName('ml-auto'))) {
    const target = document.getElementsByClassName('ml-auto')[0];
    elem.className = 'runcode-wrapper__8rXm';
    if (target.childNodes.length > 0) target.prepend(elem);
  }
};
LeetCodeV2.prototype.markUploaded = function () {
  let elem = document.getElementById(this.progressSpinnerElementId);
  if (elem) {
    elem.className = '';
    elem.style =
      'display: inline-block;transform: rotate(45deg);height:24px;width:12px;border-bottom:7px solid #78b13f;border-right:7px solid #78b13f;';
  }
};
LeetCodeV2.prototype.markUploadFailed = function () {
  let elem = document.getElementById(this.progressSpinnerElementId);
  if (elem) {
    elem.className = '';
    elem.style =
      'display: inline-block;transform: rotate(45deg);height:24px;width:12px;border-bottom:7px solid red;border-right:7px solid red;';
  }
};

LeetCodeV2.prototype.addManualSubmitButton = function () {
  let elem = document.getElementById('manualGitSubmit');
  const domain = document.URL.match(/:\/\/(www\.)?(.[^/:]+)/)[2].split('.')[0];
  if (elem || domain != 'leetcode') {
    return;
  }

  var submitButton = document.createElement('button');
  submitButton.id = 'manualGitSubmit';
  submitButton.className =
    'relative inline-flex gap-2 items-center justify-center font-medium cursor-pointer focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 transition-colors bg-transparent enabled:hover:bg-fill-secondary enabled:active:bg-fill-primary text-caption rounded text-text-primary group ml-auto p-1';
  submitButton.textContent = 'Push ';
  submitButton.appendChild(getGitIcon());
  submitButton.appendChild(getToolTip());
  submitButton.addEventListener('click', () => startLeetoGitProtectedLoader(this));
  submitButton.addEventListener('contextmenu', event => {
    event.preventDefault();
    const suffix = prompt(
      'Add a suffix for this solution file, i.e., -bfs, -dfs. \r\nWe don\'recommend includes special character except for "-".',
    );
    if (isValidSuffix(suffix)) {
      startLeetoGitProtectedLoader(this, suffix);
    }
  });

  let notesIcon = document.querySelectorAll('.ml-auto svg.fa-bookmark');
  if (checkElem(notesIcon)) {
    const target = notesIcon[0].closest('button.ml-auto').parentElement;
    target.prepend(submitButton);
  }
};

/* Validate if string can be added as suffix. Can add more constrains if necessary. */
function isValidSuffix(string) {
  if (!string || string.length > 255) {
    return false;
  }
  return true;
}

LeetCodeV2.prototype.addUrlChangeListener = function () {
  window.navigation.addEventListener('navigate', _ => {
    const problem = window.location.href.match(/leetcode\.(com|cn)\/problems\/(.*)\/submissions/);
    const submissionId = window.location.href.match(/\/(\d+)(\/|\?|$)/);
    if (problem && problem.length > 2 && submissionId && submissionId.length > 1) {
      LeetoGitContentStorage.set({ [problem[2]]: submissionId[1] });
    }
  });
};

/* LeetoGit: stale extension context recovery */
function hasLeetoGitContext() {
  try {
    return typeof chrome.runtime.id === 'string' && chrome.runtime.id.length > 0;
  } catch {
    return false;
  }
}

function isLeetoGitContextError(error) {
  return /extension context invalidated/i.test(String(error?.message ?? error ?? ''));
}

// Keep stale-context diagnostics quiet; never create a refresh overlay.
function showLeetoGitContextWarning() {
  try {
    document.getElementById('leetogit-context-warning')?.remove();
    document.getElementById('leetogit-page-health-warning')?.remove();
  } catch {
    /* Old documents may no longer be accessible. */
  }
  console.warn('[LeetoGit] Extension connection unavailable.');
}

function showLeetoGitAdmissionWarning(leetCode, error) {
  const message =
    String(error?.message || 'Synchronization unavailable.') +
    ' Use Push after the current operation finishes to retry your submission.';
  if (leetCode?.leetoGitBusy) {
    leetCode.leetoGitDeferredMessage = message;
    return;
  }
  renderLeetoGitSubmissionNotice({}, 'busy', {}, message);
}
async function runLeetoGitProtectedTask(expected, task) {
  let lease;
  try {
    lease = await LeetoGitSyncClient.reserve(expected);
    if (lease) await task();
  } catch (error) {
    showLeetoGitAdmissionWarning(null, error);
  } finally {
    await lease?.release();
  }
}
async function startLeetoGitProtectedLoader(
  leetCode,
  suffix,
  automatic = false,
  expected = LeetoGitSyncClient.snapshot(automatic),
) {
  let lease;
  const submissionId = window.leethubLastSubmissionId;
  try {
    if (
      !automatic &&
      typeof leetCode.processSubmission === 'function' &&
      !/^\d+$/.test(String(submissionId ?? ''))
    )
      throw Error('No recent submission detected. Submit a solution first.');
    lease = await LeetoGitSyncClient.reserve(expected);
    if (!lease) return;
    leetCode.leetoGitLease = lease;
    leetCode.leetoGitLeaseSubmissionId = submissionId;
    loader(leetCode, suffix);
  } catch (error) {
    if (lease) {
      leetCode.leetoGitBusy = false;
      delete leetCode.leetoGitLease;
      delete leetCode.leetoGitLeaseSubmissionId;
      await lease.release();
    }
    showLeetoGitAdmissionWarning(leetCode, error);
  }
}

const loader = (leetCode, suffix) => {
  const lease = leetCode.leetoGitLease;
  delete leetCode.leetoGitLease;
  const submissionId =
    leetCode.leetoGitLeaseSubmissionId ??
    (typeof window !== 'undefined' ? window.leethubLastSubmissionId : undefined);
  delete leetCode.leetoGitLeaseSubmissionId;
  let settled = false;
  let refreshRegistry = false;
  // Record only observed outcomes for this submission attempt.
  const workspaceActivity = globalThis.LeetoGitWorkspaceActivity;
  const workspaceConnection = workspaceActivity?.connection().catch(() => null);
  const workspaceDetails = {
    problem: '',
    language: '',
    runtime: '',
    submissionId: String(submissionId ?? ''),
  };
  try {
    workspaceDetails.problem = new URL(location.href).pathname.split('/')[2] || '';
  } catch {
    /* Metadata is optional. */
  }
  let noticeState = {};
  // Compact feedback based on verified file outcomes.
  function notifySubmission(kind, detailOverride) {
    if (kind !== 'waiting' && kind !== 'syncing') {
      try {
        workspaceActivity?.record(workspaceConnection, kind, workspaceDetails).catch(() => {});
      } catch {
        /* Activity must never interrupt uploads. */
      }
    }
    renderLeetoGitSubmissionNotice(noticeState, kind, workspaceDetails, detailOverride);
  }
  // Advance only when the preceding operation has returned successfully.
  function showSyncStep(step, detail) {
    noticeState.syncStep = step;
    notifySubmission('syncing', detail);
  }
  let uploadStarted = false;
  if (!hasLeetoGitContext()) {
    leetCode.leetoGitPendingNotice?.cancel();
    showLeetoGitContextWarning();
    void lease?.release();
    return;
  }
  if (leetCode.leetoGitBusy) {
    console.warn('[LeetoGit] Previous submission still processing; retry after it finishes.');
    // Keep an active attempt visible instead of replacing its progress.
    if (!leetCode.leetoGitNoticeState?.node || !leetCode.leetoGitNoticeState.node.isConnected)
      notifySubmission('busy');
    else {
      const active = leetCode.leetoGitNoticeState;
      if (active.node.children[1])
        active.node.children[1].textContent +=
          ' Another submission was not queued; retry it after this one finishes.';
    }
    void lease?.release();
    return;
  }
  if (!lease) {
    notifySubmission('busy', 'Synchronization reservation is unavailable. Use Push to retry.');
    return;
  }
  leetCode.leetoGitBusy = true;
  if (leetCode.leetoGitPendingNotice) {
    noticeState = leetCode.leetoGitPendingNotice.state;
    leetCode.leetoGitPendingNotice.cancel(false);
  }
  leetCode.leetoGitNoticeState = noticeState;
  notifySubmission('waiting');
  leetCode.leetoGitActiveSubmissionId = submissionId == null ? undefined : String(submissionId);
  let iterations = 0;
  // start upload indicator here
  leetCode.startSpinner();
  const intervalId = setInterval(async () => {
    try {
      if (!hasLeetoGitContext()) throw new Error('Extension context invalidated.');
      const isSuccessfulSubmission = leetCode.getSuccessStateAndUpdate();
      if (!isSuccessfulSubmission) {
        iterations++;
        if (iterations <= 9) return;
        const canVerifyCapturedSubmission =
          typeof leetCode.processSubmission === 'function' &&
          /^\d+$/.test(String(submissionId ?? ''));
        if (!canVerifyCapturedSubmission) {
          clearInterval(intervalId);
          leetCode.leetoGitBusy = false;
          settled = true;
          notifySubmission('unverified');
          leetCode.markUploadFailed();
          return;
        }
        // The result element may be absent for rejected submissions. Ask the server instead.
      }

      // If successful, stop polling
      clearInterval(intervalId);

      // For v2, query LeetCode API for submission results
      await leetCode.init(submissionId);

      const probStats = leetCode.parseStats();
      if (!probStats) {
        throw new Error('Could not get submission stats');
      }

      const probStatement = leetCode.parseQuestion();
      if (!probStatement) {
        throw new Error('Could not find problem statement');
      }

      const problemName = leetCode.getProblemNameSlug();
      const alreadyCompleted = await checkAlreadyCompleted(problemName);
      const language = leetCode.getLanguageExtension();
      if (!language) {
        throw new Error('Could not find language');
      }
      last_language = leetCode.getLanguage();
      workspaceDetails.problem = problemName;
      workspaceDetails.language = String(last_language || language || '');
      workspaceDetails.runtime = String(probStats.time || '');

      uploadStarted = true;
      showSyncStep(1, 'Acceptance verified. Checking the problem README and saving it if needed.');
      /* Upload README */
      const readmeOutcome = await uploadGit(
        btoa(unescape(encodeURIComponent(probStatement))),
        problemName,
        'README.md',
        `Create readme : ${problemName}`,
        'upload',
        false,
      );

      /* Upload Notes if any*/
      let notes = leetCode.getNotesIfAny();
      let notesOutcome = 'skipped';
      if (notes != undefined && notes.length > 0) {
        showSyncStep(1, 'Checking and saving your problem notes if needed.');
        notesOutcome = await uploadGit(
          btoa(unescape(encodeURIComponent(notes))),
          problemName,
          'NOTES.md',
          `Attach Notes : ${problemName}`,
          'upload',
          false,
        );
      }

      showSyncStep(2, 'Preparing the solution and checking whether a new commit is needed.');
      const problemContext = {
        time: `${probStats.time} (${probStats.timePercentile}%)`,
        space: `${probStats.space} (${probStats.spacePercentile}%)`,
        language: language,
        problemName: problemName,
        difficulty: difficulty,
        date: getTodaysDate(),
        problemTopic: probStats.problemTopic,
      };
      const probStatsCommitMsg = `Time: ${probStats.time} (${probStats.timePercentile}%), Space: ${probStats.space} (${probStats.spacePercentile}%) - LeetHub`; // default commit
      const commitMsg = (await getCustomCommitMessage(problemContext)) || probStatsCommitMsg;

      const { useTimestampFilename = false } =
        await LeetoGitContentStorage.get('useTimestampFilename');

      let fileName;
      if (useTimestampFilename) {
        const timestamp = `${getTodaysDate()}-${getTime()}`.replace(/[:\s]/g, '--');
        fileName = suffix
          ? `${problemName}${suffix}-${timestamp}${language}`
          : `${problemName}-${timestamp}${language}`;
      } else {
        fileName = suffix ? `${problemName}${suffix}${language}` : `${problemName}${language}`;
      }

      /* Upload code to Git */
      showSyncStep(2, `Checking ${fileName} and committing only if needed.`);
      const codeOutcome = await leetCode.findAndUploadCode(
        problemName,
        fileName,
        commitMsg,
        'upload',
      );
      if (!['created', 'updated', 'unchanged'].includes(codeOutcome)) {
        throw Error('Solution file outcome could not be verified');
      }

      /* Group problem into its relevant topics */
      showSyncStep(3, 'Checking and updating the repository topic index.');
      const topicsOutcome = await updateReadmeTopicTagsWithProblem(
        leetCode.questionDetails?.topicTags,
        problemName,
      );

      showSyncStep(4, 'Repository operations finished. Updating local synchronization status.');
      uploadState.uploading = false;
      leetCode.markUploaded();

      if (!alreadyCompleted) {
        await incrementStats();
      }
      // Record only after the existing success path and statistics update finish.
      if (
        typeof leetCode.processSubmission === 'function' &&
        leetCode.leetoGitActiveSubmissionId !== undefined
      ) {
        const ids = (leetCode.leetoGitCompletedIds ??= new Set());
        ids.add(leetCode.leetoGitActiveSubmissionId);
        if (ids.size > 128) ids.delete(ids.values().next().value);
      }
      leetCode.leetoGitBusy = false;
      refreshRegistry = true;
      const supportingOutcomes = [readmeOutcome, notesOutcome, topicsOutcome];
      const changedSupportingFile = supportingOutcomes.some(
        outcome => outcome === 'created' || outcome === 'updated',
      );
      const kind =
        codeOutcome === 'created'
          ? 'success'
          : codeOutcome === 'updated'
            ? 'updated'
            : readmeOutcome === 'created'
              ? 'repaired'
              : changedSupportingFile
                ? 'metadata'
                : 'unchanged';
      settled = true;
      notifySubmission(
        kind,
        leetCode.leetoGitDeferredMessage
          ? 'Synchronization completed. Another submission was not synchronized; use Push to retry the latest submission.'
          : undefined,
      );
      delete leetCode.leetoGitDeferredMessage;
    } catch (err) {
      settled = true;
      leetCode.leetoGitBusy = false;
      uploadState.uploading = false;
      clearInterval(intervalId);
      if (isLeetoGitContextError(err) || !hasLeetoGitContext()) {
        showLeetoGitContextWarning();
        notifySubmission(
          uploadStarted ? 'failure' : 'unverified',
          uploadStarted
            ? 'Extension connection lost. Check GitHub before retrying; some files may already be uploaded.'
            : 'Extension connection lost. This submission was not uploaded.',
        );
      } else {
        // Explain GitHub authorization failures
        const reason = String(err?.message || '');

        if (
          uploadStarted &&
          (reason.includes('GitHub authorization expired') ||
            reason.includes('Reconnect GitHub') ||
            /^(401|GitHub file verification failed: 401)$/.test(reason))
        ) {
          notifySubmission(
            'failure',
            'GitHub authorization expired or was revoked. Reconnect GitHub before retrying. Some files may already have been uploaded.',
          );
        } else if (
          uploadStarted &&
          (reason.includes('GitHub connection changed') || reason.includes('No GitHub connection'))
        ) {
          notifySubmission(
            'failure',
            'GitHub connection is unavailable or changed. Check your connection before retrying.',
          );
        } else if (uploadStarted && /^(403|GitHub file verification failed: 403)$/.test(reason)) {
          notifySubmission(
            'failure',
            'GitHub denied access. Check repository permissions or API limits before retrying. Some files may already have been uploaded.',
          );
        } else if (uploadStarted && /^(429|GitHub file verification failed: 429)$/.test(reason)) {
          notifySubmission(
            'failure',
            'GitHub API rate limit reached. Retry later. Some files may already have been uploaded.',
          );
        } else {
          notifySubmission(
            uploadStarted
              ? 'failure'
              : reason === 'Submission not accepted; GitHub upload skipped.'
                ? 'rejected'
                : 'unverified',
          );
        }
      }
      leetCode.markUploadFailed();
      console.log(err);
    } finally {
      if (settled && lease) await lease.release();
      if (settled) {
        // Readiness recovery is independent of the commit outcome and never reloads or retries it.
        try {
          chrome.runtime?.sendMessage?.({ action: 'leetogitRecheckPage' })?.catch(() => {});
        } catch {
          /* A stale extension context cannot request background recovery. */
        }
      }
      if (refreshRegistry) {
        try {
          chrome.runtime?.sendMessage?.({ action: 'leetogitRefreshRegistry' })?.catch(() => {});
        } catch {
          /* Registry refresh is optional. */
        }
      }
    }
  }, 1000);
};

// Shared renderer: progress and final outcomes use the same notification node.
function renderLeetoGitSubmissionNotice(state, kind, workspaceDetails = {}, detailOverride) {
  const messages = {
    waiting: [
      'Waiting for LeetCode results',
      'Checking your submission before synchronizing to GitHub.',
      '#60a5fa',
    ],
    syncing: [
      'Synchronizing to GitHub',
      'Acceptance verified. Saving your solution and supporting files.',
      '#60a5fa',
    ],
    noId: [
      'Submission not detected yet',
      'No submission ID was received. Check the LeetCode result; synchronization may still start if the ID arrives.',
      '#f5c363',
    ],
    success: ['Solution synchronized', 'A new solution file was saved to GitHub.', '#56cc9c'],
    updated: ['Solution updated', 'Your modified solution was saved to GitHub.', '#56cc9c'],
    unchanged: [
      'Already synchronized',
      'No repository files changed. No new commit required.',
      '#f5c363',
    ],
    repaired: [
      'Synchronization repaired',
      'The solution was already saved; missing problem files were restored.',
      '#56cc9c',
    ],
    metadata: [
      'Repository files updated',
      'Your solution was unchanged; supporting files were updated.',
      '#56cc9c',
    ],
    rejected: [
      'Submission not accepted',
      'No GitHub upload was attempted for this submission.',
      '#ff8b91',
    ],
    unverified: [
      'Submission not verified',
      'Processing stopped before upload. Check the result before retrying.',
      '#f5c363',
    ],
    failure: [
      'Synchronization incomplete',
      'Check GitHub before retrying. Some files may already be uploaded.',
      '#ff8b91',
    ],
    busy: [
      'Submission not processed',
      'A previous submission is still processing. Retry when it finishes.',
      '#f5c363',
    ],
  };
  try {
    const [heading, message, color] = messages[kind];
    const inProgress = kind === 'waiting' || kind === 'syncing';
    if (state.dismissed && inProgress) return;
    const existing = document.getElementById('leetogit-submission-notice');
    const reuse = existing && existing === state.node;
    if (!reuse) existing?.remove();
    const notice = reuse ? existing : document.createElement('div');
    state.node = notice;
    const revision = (state.revision = (state.revision || 0) + 1);
    notice.id = 'leetogit-submission-notice';
    const complete = ['success', 'updated', 'unchanged', 'repaired', 'metadata'].includes(kind);
    notice.setAttribute('role', complete || inProgress ? 'status' : 'alert');
    notice.setAttribute('aria-live', complete || inProgress ? 'polite' : 'assertive');
    notice.setAttribute('aria-atomic', 'true');
    Object.assign(notice.style, {
      position: 'fixed',
      top: '20px',
      right: '20px',
      zIndex: '2147483646',
      width: '356px',
      maxWidth: 'calc(100vw - 40px)',
      boxSizing: 'border-box',
      background: '#1d2026',
      color: '#f4f4f5',
      border: '1px solid #3b404a',
      borderLeft: '3px solid ' + color,
      borderRadius: '14px',
      padding: '18px',
      boxShadow: '0 8px 28px #0008',
      font: '14px/1.5 system-ui,sans-serif',
    });
    // Honor the site's explicit theme, falling back to the system preference.
    const classes = document.documentElement?.classList;
    const light =
      classes?.contains('light') ||
      (!classes?.contains('dark') &&
        typeof matchMedia === 'function' &&
        matchMedia('(prefers-color-scheme: light)').matches);
    const accent = light
      ? inProgress
        ? '#1d4ed8'
        : complete && kind !== 'unchanged'
          ? '#166534'
          : kind === 'failure' || kind === 'rejected'
            ? '#b91c1c'
            : '#92400e'
      : color;
    if (light)
      Object.assign(notice.style, {
        background: '#ffffff',
        color: '#18181b',
        border: '1px solid #d4d4d8',
        borderLeft: '3px solid ' + accent,
        boxShadow: '0 8px 28px #0002',
      });
    const title = document.createElement('strong');
    title.textContent = 'LeetoGit — ' + heading;
    Object.assign(title.style, { color: accent, display: 'block', paddingRight: '32px' });
    const detail = document.createElement('p');
    detail.textContent = detailOverride || message;

    Object.assign(detail.style, {
      margin: '10px 0 0',
      color: light ? '#52525b' : '#a5a9b4',
      fontSize: '13px',
      lineHeight: '1.6',
      overflowWrap: 'anywhere',
    });
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Dismiss LeetoGit notification');
    Object.assign(close.style, {
      position: 'absolute',
      top: '8px',
      right: '8px',
      width: '32px',
      height: '32px',
      display: 'grid',
      placeItems: 'center',
      background: 'transparent',
      color: '#f4f4f5',
      border: '1px solid transparent',
      borderRadius: '7px',
      padding: '0',
      font: '24px/1 system-ui,sans-serif',
      cursor: 'pointer',
    });
    if (light) close.style.color = '#18181b';
    close.addEventListener('click', () => {
      state.dismissed = true;
      notice.remove();
    });
    if (reuse) notice.replaceChildren(title, detail, close);
    else notice.append(title, detail, close);
    if (inProgress) {
      // The current operation is already described by the live region and step list.
      // A rotating ring indicates activity, not a percentage or estimated time.
      const spinner = document.createElement('span');
      spinner.setAttribute('data-leetogit-loading', 'circle');
      spinner.setAttribute('aria-hidden', 'true');
      Object.assign(title.style, { minHeight: '26px', paddingLeft: '36px', lineHeight: '26px' });
      Object.assign(spinner.style, {
        position: 'absolute',
        top: '18px',
        left: '18px',
        display: 'block',
        width: '26px',
        height: '26px',
        boxSizing: 'border-box',
        borderRadius: '50%',
        border: '3px solid ' + (light ? '#d4d4d8' : '#52525b'),
        borderTopColor: light ? '#27272a' : '#ffffff',
        borderRightColor: light ? '#27272a' : '#ffffff',
        borderBottomColor: light ? '#27272a' : '#ffffff',
        pointerEvents: 'none',
      });
      notice.append(spinner);
      // Native Web Animations works without page-level CSS or timers.
      // Reduced-motion users retain a static ring and the same status text.
      try {
        const reduceMotion =
          typeof matchMedia === 'function' &&
          matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (!reduceMotion)
          spinner.animate?.([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], {
            duration: 850,
            iterations: Infinity,
            easing: 'linear',
          });
      } catch {
        /* A static indicator is sufficient if animation is unavailable. */
      }
    }

    // These are actual workflow milestones, not estimates of time or bytes uploaded.
    if (
      kind === 'syncing' &&
      Number.isInteger(state.syncStep) &&
      state.syncStep >= 1 &&
      state.syncStep <= 4
    ) {
      const panel = document.createElement('div');
      panel.setAttribute('aria-label', 'GitHub synchronization steps');
      Object.assign(panel.style, {
        marginTop: '14px',
        padding: '12px',
        borderRadius: '10px',
        background: light ? '#f4f4f5' : '#272b33',
        border: '1px solid ' + (light ? '#e4e4e7' : '#3b404a'),
        display: 'grid',
        gap: '7px',
      });
      const stepHeading = document.createElement('strong');
      stepHeading.textContent = `Step ${state.syncStep} of 4`;
      Object.assign(stepHeading.style, { fontSize: '12px', color: accent, marginBottom: '3px' });
      panel.append(stepHeading);
      const labels = [
        'Problem files (README / notes)',
        'Solution commit',
        'Repository topic index',
        'Finalize synchronization',
      ];
      labels.forEach((label, index) => {
        const number = index + 1;
        const done = number < state.syncStep;
        const current = number === state.syncStep;
        const row = document.createElement('div');
        if (current) row.setAttribute('aria-current', 'step');
        Object.assign(row.style, {
          display: 'flex',
          alignItems: 'center',
          gap: '9px',
          fontSize: '12px',
          lineHeight: '1.5',
        });
        const marker = document.createElement('span');
        marker.textContent = done ? '✓' : current ? '●' : '○';
        marker.setAttribute('aria-hidden', 'true');
        Object.assign(marker.style, {
          width: '18px',
          flex: '0 0 18px',
          textAlign: 'center',
          fontWeight: '700',
          color: done
            ? light
              ? '#166534'
              : '#56cc9c'
            : current
              ? accent
              : light
                ? '#71717a'
                : '#a5a9b4',
        });
        const text = document.createElement('span');
        text.textContent = label + (done ? ' — checked' : current ? ' — in progress' : '');
        Object.assign(text.style, {
          flex: '1',
          overflowWrap: 'anywhere',
          color: current
            ? accent
            : done
              ? light
                ? '#18181b'
                : '#f4f4f5'
              : light
                ? '#52525b'
                : '#a5a9b4',
          fontWeight: current ? '600' : '400',
        });
        row.append(marker, text);
        panel.append(row);
      });
      notice.append(panel);
    }

    // V3 submission metadata
    if (complete && workspaceDetails.problem) {
      const metadata = document.createElement('div');

      Object.assign(metadata.style, {
        marginTop: '13px',
        padding: '12px',
        background: light ? '#f4f4f5' : '#272b33',
        border: '1px solid #ffffff13',
        borderRadius: '9px',
      });

      const problem = document.createElement('strong');
      problem.textContent = String(workspaceDetails.problem).replace(/-/g, ' ');

      Object.assign(problem.style, {
        display: 'block',
        color: light ? '#18181b' : '#f4f4f5',
        fontSize: '13px',
        textTransform: 'capitalize',
        overflowWrap: 'anywhere',
      });

      const result = document.createElement('div');
      result.textContent = [workspaceDetails.language, workspaceDetails.runtime]
        .filter(Boolean)
        .join(' \u00b7 ');

      Object.assign(result.style, {
        marginTop: '4px',
        color: light ? '#52525b' : '#a5a9b4',
        fontSize: '12px',
      });

      metadata.append(problem, result);
      notice.append(metadata);
    }

    if (!reuse) (document.body || document.documentElement).append(notice);
    if (complete)
      setTimeout(() => {
        if (state.revision === revision) notice.remove();
      }, 6000);
  } catch {
    /* Feedback must never interrupt submission processing. */
  }
}

// Give immediate feedback on an actual Submit click without starting an upload.
// The intercepted submission ID remains the sole automatic V2 upload trigger.
function watchLeetoGitSubmitClick(leetCode) {
  let clickSequence = 0;
  document.addEventListener(
    'click',
    async event => {
      const button = event.target?.closest?.('[data-e2e-locator="console-submit-button"]');
      if (
        !button ||
        button.disabled ||
        button.getAttribute('aria-disabled') === 'true' ||
        leetCode.leetoGitBusy
      )
        return;
      const sequence = ++clickSequence;
      const previousId = window.leethubLastSubmissionId;
      try {
        if (!hasLeetoGitContext()) {
          showLeetoGitContextWarning();
          return;
        }
        const [prefs, connection] = await Promise.all([
          LeetoGitContentStorage.get('leetogit_sync_enabled'),
          LeetoGitContentStorage.getConnection(),
        ]);
        if (
          sequence !== clickSequence ||
          leetCode.leetoGitBusy ||
          previousId !== window.leethubLastSubmissionId ||
          prefs.leetogit_sync_enabled === false ||
          !connection.connected
        )
          return;
        leetCode.leetoGitPendingNotice?.cancel();
        const state = {};
        renderLeetoGitSubmissionNotice(state, 'waiting');
        const pending = {
          state,
          cancel(remove = true) {
            clearTimeout(timer);
            if (leetCode.leetoGitPendingNotice === pending) delete leetCode.leetoGitPendingNotice;
            if (remove) state.node?.remove();
          },
        };
        const timer = setTimeout(() => {
          if (leetCode.leetoGitPendingNotice !== pending) return;
          pending.cancel(false);
          // Do not resurrect a popup the user already dismissed.
          if (state.node && document.getElementById('leetogit-submission-notice') === state.node) {
            renderLeetoGitSubmissionNotice(state, 'noId');
          }
        }, 30000);
        leetCode.leetoGitPendingNotice = pending;
      } catch (error) {
        if (isLeetoGitContextError(error) || !hasLeetoGitContext()) showLeetoGitContextWarning();
      }
    },
    true,
  );
}

// Use MutationObserver to determine when the submit button elements are loaded
let leetoGitInitialized = false;
let leetoGitInitializationAttempted = false;
let leetoGitPageMode = null;
let leetoGitV1Button = null;
let leetoGitModernInstance = null;
// Report confirmed failures separately from ordinary SPA rendering.
chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (request?.action !== 'leetogitProbePage' || sender?.id !== chrome.runtime.id) return;
  const classic = document.querySelector('[data-cy="submit-code-btn"]');
  const modern = document.querySelector('[data-e2e-locator="console-submit-button"]');
  let state = 'pending';
  if (!hasLeetoGitContext() || typeof globalThis.LeetoGitSyncClient?.reserve !== 'function')
    state = 'failed';
  else if (leetoGitInitialized) {
    if (leetoGitPageMode === 'v2')
      state = 'ready'; // Window listeners survive SPA control replacement.
    else if (classic && classic === leetoGitV1Button) state = 'ready';
    else if (classic || modern) state = 'failed'; // Classic listener is attached to one button.
  } else if (classic || modern) state = 'failed';
  respond({
    protocol: 2,
    version: chrome.runtime.getManifest().version,
    ready: state === 'ready',
    state,
    mode: leetoGitPageMode,
    url: location.href,
  });
});
function initializeLeetoGit(_mutations, observer) {
  if (leetoGitInitializationAttempted) {
    // SPA navigation may replace the toolbar. Restore only the optional button,
    // never register another submission listener.
    if (
      leetoGitModernInstance &&
      !document.getElementById('manualGitSubmit') &&
      document.querySelector('.ml-auto svg.fa-bookmark')
    ) {
      try {
        leetoGitModernInstance.addManualSubmitButton();
      } catch {
        /* Rendering is still in progress. */
      }
    }
    return;
  }
  const v1SubmitBtn = document.querySelector('[data-cy="submit-code-btn"]');
  const v2SubmitBtn = document.querySelector('[data-e2e-locator="console-submit-button"]');
  if (v1SubmitBtn) {
    leetoGitInitializationAttempted = true;
    observer.disconnect();
    const leetCode = new LeetCodeV1();
    v1SubmitBtn.addEventListener('click', () =>
      startLeetoGitProtectedLoader(leetCode, undefined, true),
    );
    leetoGitV1Button = v1SubmitBtn;
    leetoGitPageMode = 'v1';
    leetoGitInitialized = true;
    return;
  }
  // Modern submissions use intercepted network events, not editor textareas.
  if (v2SubmitBtn) {
    leetoGitInitializationAttempted = true;
    const leetCode = new LeetCodeV2();
    watchLeetoGitSubmitClick(leetCode);
    leetoGitModernInstance = leetCode;
    leetoGitPageMode = 'v2';
    leetoGitInitialized = true;
  }
}

const observer = new MutationObserver(initializeLeetoGit);
observer.observe(document.body, { childList: true, subtree: true });
queueMicrotask(() => initializeLeetoGit([], observer));

// Function to convert questionSlug to problemName using the same logic as LeetHub
async function questionSlugToProblemName(questionSlug) {
  // Query LeetCode GraphQL to get question details
  const questionDetailsQuery = {
    query: `
      query questionDetail($titleSlug: String!) {
        question(titleSlug: $titleSlug) {
          questionId
          questionFrontendId
          title
          titleSlug
        }
      }
    `,
    variables: { titleSlug: questionSlug },
    operationName: 'questionDetail',
  };

  const questionDetailsOptions = {
    method: 'POST',
    headers: {
      cookie: document.cookie,
      'content-type': 'application/json',
    },
    body: JSON.stringify(questionDetailsQuery),
  };

  try {
    const response = await fetch('https://leetcode.com/graphql/', questionDetailsOptions);
    const data = await response.json();
    const questionDetails = data.data.question;

    if (questionDetails) {
      const qNum = questionDetails.questionFrontendId;
      const slugTitle = questionDetails.titleSlug;
      return addLeadingZeros(qNum + '-' + slugTitle);
    }
  } catch (error) {
    console.error('Error fetching question details:', error);
  }

  // Fallback: try to extract from current problem name format
  return addLeadingZeros(convertToSlug(questionSlug));
}

// Function to get the last commit message for a problem by fetching from GitHub API
async function getLastCommitMessage(problemName) {
  try {
    const {
      stats,
      useDifficultyFolder = false,
      useLanguageFolder = false,
    } = await LeetoGitContentStorage.get(['stats', 'useDifficultyFolder', 'useLanguageFolder']);
    if (!stats?.shas) return 'Add solution post - LeetHub';

    const parts = constructGitHubParts(
      basePath,
      difficulty,
      problemName,
      '',
      useDifficultyFolder,
      useLanguageFolder,
    );
    const messages = await githubOperation({ operation: 'readCommitHistory', parts });
    for (const message of messages) {
      if (
        message.includes('Create readme') ||
        message.includes('Attach Notes') ||
        message.includes('Prepend discussion') ||
        message.toLowerCase().includes('solution post') ||
        message.includes('Add solution post')
      )
        continue;
      return message;
    }
    return 'Add solution post - LeetHub';
  } catch (error) {
    console.warn('[LeetoGit] Could not read the previous solution commit message:', error.message);
    return 'Add solution post - LeetHub';
  }
}

// Function to handle solution post upload
LeetCodeV2.prototype.handleSolutionPost = async function (questionSlug, content, title, lease) {
  try {
    // Check if auto-commit solution post is enabled (default: true)
    const { autoCommitSolutionPost = true } =
      await LeetoGitContentStorage.get('autoCommitSolutionPost');

    if (!autoCommitSolutionPost || !(await isAutomaticSyncEnabled())) {
      console.log('Solution post auto-commit is disabled, skipping upload');
      return;
    }

    if (!lease) return;
    console.log('Processing solution post for:', questionSlug);

    const problemName = await questionSlugToProblemName(questionSlug);
    const commitMsg = await getLastCommitMessage(problemName);

    // Create the solution content with title
    const solutionContent = `# ${title}\n\n${content}`;

    // Upload the solution as Solution.md
    await uploadGit(
      btoa(unescape(encodeURIComponent(solutionContent))),
      problemName,
      'Solution.md',
      commitMsg,
      'upload',
      false,
    );

    console.log('Solution post uploaded successfully for:', problemName);
  } catch (error) {
    console.error('Error uploading solution post:', error);
    showLeetoGitAdmissionWarning(this, error);
  } finally {
    await lease?.release();
  }
};

/*
// add url change listener & manual submit button if it does not exist already
setTimeout(() => {
  const leetCode = new LeetCodeV2();
  leetCode.addManualSubmitButton();
  leetCode.addUrlChangeListener();
}, 6000);
*/
