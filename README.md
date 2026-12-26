
> [!TIP]
> **How to read this documentation**
>
> - VS Code: Right-click this file and select **Open Preview**.
> - Keyboard shortcut: **Ctrl + Shift + V**.
> - Side-by-side preview: **Ctrl + K**, then **V**.
> - GitHub: Open this file directly for formatted documentation and diagrams.


# LeetoGit

<img src="assets/brand/logo.svg" alt="LeetoGit logo" width="88" />

**Solve. Sync. Grow.**

A Chrome extension that automatically saves accepted LeetCode solutions to GitHub.

[MIT License](LICENSE) · [Project guide](docs/PROJECT_GUIDE.md) · [Privacy notice](PRIVACY.md) · v1.0.2-beta (public beta)

## Public beta installation

The public beta will be distributed as a ZIP from [GitHub Releases](https://github.com/sugasrijayaram-st/LeetoGit-Official/releases). If the v1.0.2-beta ZIP is not listed, the packaged beta is not yet available; the source-code archive is not the prepared release ZIP. No Git, Node.js or VS Code is required to install a release ZIP.

1. Create a dedicated GitHub test repository and initialize it with a README
   (select **Add a README file** when creating it). An empty repository with no
   initial commit can cause repository count refreshes to fail with HTTP 409.
2. Install the [LeetoGit Sync GitHub App](https://github.com/apps/leetogit-sync).
   Choose **Only select repositories** and grant it access only to your test
   repository.
3. Download `LeetoGit-v1.0.2-beta.zip` from
   [GitHub Releases](https://github.com/sugasrijayaram-st/LeetoGit-Official/releases)
   and extract it into a permanent folder.
4. Open `chrome://extensions/` in Google Chrome 116 or later, enable **Developer mode**, and
   click **Load unpacked**.
5. Select the extracted folder containing `manifest.json`.
6. Open LeetoGit, connect your GitHub account, and select the authorized test
   repository.
7. Test with an accepted LeetCode submission and confirm the resulting files
   in the test repository.

See [INSTALL.txt](INSTALL.txt) for detailed installation, safety and update
guidance. Updates are manual: download and extract the new release, replace the
files in the existing unpacked installation, reload the extension, and refresh
open LeetCode tabs after saving your work. There are no Chrome Web Store
automatic updates.

### Beta safety

Use a dedicated GitHub test account and repository. GitHub credentials are
stored in restricted extension local storage. LeetCode content scripts cannot
read credentials; the background worker makes authenticated GitHub API
requests. This beta has not had an independent security audit, and long-term
token renewal has not been verified. Read the [Privacy Notice](PRIVACY.md)
before connecting an account.

### Feedback and support

Please share bugs, screenshots and suggestions through [GitHub Issues](https://github.com/sugasrijayaram-st/LeetoGit-Official/issues).

Never share access tokens or device authorization codes.

---

## Quick navigation

[Features](#features) · [Installation](#public-beta-installation) | [Developer setup](#install-locally) · [How it works](#how-it-works) · [Testing](#development-and-testing) · [Security](#security-and-release-status)

## Why LeetoGit?

Solving coding problems is useful, but manually copying code, creating folders and committing solutions to GitHub is repetitive. LeetoGit automates that workflow and gives you a workspace to track your progress.

## Features

- Automatically synchronize accepted submissions on LeetCode.com and LeetCode.cn.
- Show waiting, synchronization and verified outcome notifications during submissions.
- Manually synchronize an accepted submission, including when automatic sync is paused.
- Create or update solution files, problem descriptions and topic indexes; skip redundant writes when content is unchanged.
- Connect to GitHub using device authorization and select an accessible repository.
- Switch repositories without moving existing files or historical activity.
- View verified repository solved counts, difficulty breakdowns, historical GitHub solution-file activity, daily contributions and streaks.
- Refresh dashboard counts and activity automatically while the dashboard is visible (60-second checks, with cached history).
- Switch repositories with idle LeetCode tabs open; active synchronization is protected by a global reservation.
- Customize commit messages, language folders, difficulty folders and timestamped solution filenames.
- Use light/dark appearance and reduced-motion preferences.

## Install locally

The release ZIP installation is described above and in [INSTALL.txt](INSTALL.txt).
To load the source checkout for development:

1. Clone the repository:

   ```bash
   git clone https://github.com/sugasrijayaram-st/LeetoGit-Official.git
   cd LeetoGit-Official
   ```

2. Use Chrome 116 or later, then open `chrome://extensions`.
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the cloned `LeetoGit-Official` folder containing `manifest.json`.
5. Install the [LeetoGit Sync GitHub App](https://github.com/apps/leetogit-sync)
   using **Only select repositories**, then open LeetoGit from the browser
   toolbar, click **Connect GitHub**, complete device authorization, and select
   an authorized repository. For testing, use a dedicated repository
   initialized with a README.
6. Open a LeetCode problem, submit a solution and check the synchronization result.

The extension uses native browser APIs and has no runtime npm package dependencies. Install the development dependencies only when running tests or developer tools.

## How it works

```mermaid
flowchart TD
    A[Submit solution] --> B[Detect submission ID]
    B --> C[Verify LeetCode result]
    C --> D{Accepted?}
    D -->|Rejected or unverified| E[Do not upload]
    D -->|Yes| F[Read existing GitHub files]
    F --> G[Create, update or skip files]
    G --> H[Record sync outcome]
    H --> I[Popup and workspace]
```

The extension verifies the submission result before writing to GitHub. Pending results can be checked again; rejected or unverified results are not uploaded.

Example repository layout with folder options disabled:

```text
my-solutions/
├── README.md               # Topic index
└── 0001-two-sum/
    ├── README.md           # Problem description
    ├── 0001-two-sum.java   # Solution
    ├── NOTES.md            # Optional notes
    └── Solution.md         # Optional solution post
```

## Dashboard activity and limitations

The calendar combines successful local sync records with GitHub solution-file commit dates for the selected repository and branch. It counts each problem once per local day, not once for its entire lifetime. Commit dates are not proof of LeetCode acceptance dates; historical runtimes remain unavailable unless recorded locally. The importer examines up to 366 days and 500 commits per refresh. Changed-file details are paginated up to 10 pages per commit; history may be marked partial when these API bounds or GitHub limits are reached.

## Technology stack

- **HTML, CSS:** Extension pages, dashboard and responsive styling.
- **JavaScript:** Submission detection, application logic, API calls and UI interactions.
- **Chrome Extensions / Manifest V3:** Content scripts, background worker, extension permissions and storage.
- **GitHub device authorization:** Connect a user account without requesting a GitHub password in the extension.
- **GitHub REST API:** Read and write repository files, verify access and calculate repository statistics.
- **LeetCode network requests / GraphQL:** Retrieve and verify submission and problem information.
- **Node.js, npm:** Development tooling and automated test execution.
- **Playwright:** Browser-level extension regression tests.
- **ESLint, Prettier:** Static code checks and consistent formatting.

## Development and testing

```bash
npm ci
npx playwright install chromium
npm run test:unit
npm run test:e2e
```

The current automated baseline is **335 unit tests** and **115 E2E tests**.
The v1.0.2-beta release checks passed both suites; GitHub CI passed 2/2 checks,
ESLint passed, and `npm audit` reported zero vulnerabilities.
Use `npm test` to run both suites and `npm run test:report` to open the
Playwright report. Browser tests use controlled fixtures and do not replace
real GitHub/LeetCode integration checks.

Live verification used a second GitHub account to install the public app and
access a private repository. An accepted LeetCode Two Sum submission
synchronized successfully. The contribution calendar, streaks, runtime and
difficulty counts were checked, and authentication remained available after
closing and reopening Chrome. These checks are not an independent security
certification and do not verify long-term token renewal.

## Project structure

```text
LeetoGit/
├── manifest.json   # Extension configuration
├── src/
│   ├── html/       # Popup, workspace, onboarding, authorization
│   ├── css/        # Styling and shared design system
│   └── js/         # Application logic and browser integration
├── assets/         # Branding and other assets
├── tests/          # Node.js unit tests
├── e2e/            # Playwright browser tests and fixtures
└── docs/           # Project documentation
```

## Architecture and interview guide

Read the [project guide](docs/PROJECT_GUIDE.md) for the component architecture, JavaScript class diagram, button workflows, storage model, design decisions and interview questions.

## Security and release status

The beta validates accepted submissions, checks GitHub file metadata, skips
redundant writes, handles conflicts, and validates repository access. The
background worker restricts credential storage to trusted extension contexts
and does not return tokens to content scripts. Live authentication and
synchronization were tested as described above; long-term token renewal has
not been verified, and this beta has not received an independent security
audit. Do not treat it as a production-certified release.

Read the [Privacy Notice](PRIVACY.md) before connecting an account. Install
the [official GitHub App](https://github.com/apps/leetogit-sync) only for the
repositories you choose.

GitHub account authorization and repository access are controlled through GitHub. Never commit access tokens, device codes or client secrets. LeetoGit is not affiliated with LeetCode or GitHub.

## License and attribution

Distributed under the [MIT License](LICENSE). LeetoGit builds on [LeetHub-3.0](https://github.com/raphaelheinz/LeetHub-3.0), which in turn builds on [LeetHub-2.0](https://github.com/arunbhardwaj/LeetHub-2.0). The upstream copyright notices and MIT license are retained alongside attribution for LeetoGit contributions. Contributions and improvements are welcome.

### Switching repositories

Idle LeetCode tabs may stay open. Finish any reserved submission or upload before switching, reconnecting or disconnecting. If two submissions overlap, the first admitted synchronization keeps its destination; the other LeetCode submission is not blocked, but its GitHub upload must be retried using Push. If a reservation is stuck after a tab reload, close only the owning tab and retry. LeetoGit checks submission scripts quietly and shows confirmed health failures in the extension toolbar, not an automatic page-health banner. When navigating directly between different LeetCode problems within the same document, LeetoGit may reload the destination once if synchronization is idle and no destination interaction is detected. It never reloads after a submission or on the same problem. Save your code before leaving a problem; automatic reloads cannot guarantee preservation of unsaved edits. After an extension update, save your code and refresh existing tabs once. The scripting permission enables local checks on the existing LeetCode host permissions.
