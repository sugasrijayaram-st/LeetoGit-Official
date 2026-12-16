
> [!TIP]
> **How to read this documentation**
>
> - VS Code: Right-click this file and select **Open Preview**.
> - Keyboard shortcut: **Ctrl + Shift + V**.
> - Side-by-side preview: **Ctrl + K**, then **V**.
> - GitHub: Open this file directly for formatted documentation and diagrams.

# LeetoGit — Project understanding and interview guide

**Reference implementation:** `feature/release-readiness`, commit `65df42b` (14 December 2026). This guide describes the implementation at that checkpoint. Proposed security changes are explicitly separated from implemented features.

## Contents

- [1. The project in plain English](#1-the-project-in-plain-english)
- [2. Technology stack: what, why and alternatives](#2-technology-stack-what-why-and-alternatives)
- [3. Architecture diagram — current implementation](#3-architecture-diagram--current-implementation)
- [4. Class / module diagram](#4-class--module-diagram)
- [5. What happens when you click a button?](#5-what-happens-when-you-click-a-button)
- [6. Core algorithms and design decisions](#6-core-algorithms-and-design-decisions)
- [7. Storage model](#7-storage-model)
- [8. Important files — where to look in an interview](#8-important-files--where-to-look-in-an-interview)
- [9. Testing and known limitations](#9-testing-and-known-limitations)
- [10. Interview questions and concise answers](#10-interview-questions-and-concise-answers)
- [11. Interview pitch (60 seconds)](#11-interview-pitch-60-seconds)
- [12. Demonstration checklist](#12-demonstration-checklist)

---

## 1. The project in plain English

Imagine solving Two Sum in Java. Instead of copying the code to your GitHub repository, LeetoGit observes the submission, verifies acceptance, retrieves the solution and automatically saves it with its problem description. It maintains a topic index and shows your synchronization history in a workspace.

**Problem:** Manually maintaining a coding-practice repository takes time and can lead to missing or inconsistent files.

**Solution:** A browser extension that connects the LeetCode submission workflow to GitHub, using the user's authorized repository.

**Users:** Students, coding interview candidates and developers who practice LeetCode.

**Scope:** Track and synchronize coding practice. It does not solve problems for the user, guarantee GitHub contribution credit or count every problem solved on the LeetCode account.

## 2. Technology stack: what, why and alternatives

### Interface and extension runtime

**HTML**

- **What:** Defines page structure.
- **Why:** Builds popup, workspace and login screens.
- **Trade-off:** React templates could be used but add tooling.

**CSS**

- **What:** Controls appearance and layout.
- **Why:** Shared visual style, themes, reduced motion.
- **Trade-off:** Tailwind or component libraries add dependencies.

**Vanilla JavaScript**

- **What:** Programming language running in the browser.
- **Why:** Handles events, API requests, storage and rendering without a framework.
- **Trade-off:** React can help with complex state; native JS keeps this extension simple but requires manual DOM management.

**Manifest V3**

- **What:** Chrome extension configuration and execution model.
- **Why:** Declares scripts, permissions, popup and background worker.
- **Trade-off:** A normal website cannot directly provide the same extension integration.

**Content script**

- **What:** Extension JavaScript running alongside a webpage.
- **Why:** Observes LeetCode and adds manual synchronization controls.
- **Trade-off:** Server-side scraping is less suitable for browser-local submission context.

**Service worker**

- **What:** Event-driven background extension script.
- **Why:** Handles repository management, connection verification and registry refresh.
- **Trade-off:** MV3 workers can suspend; do not assume always-running memory.

### Networking and authentication

**Fetch / XMLHttpRequest**

- **What:** Browser APIs for HTTP requests.
- **Why:** Detects page submissions and communicates with remote services.
- **Trade-off:** Axios is optional; browser APIs already provide the required functionality.

**REST API**

- **What:** HTTP resources and operations, typically JSON.
- **Why:** GitHub repository reads, file commits and access checks.
- **Trade-off:** Git CLI needs an installed executable and local repository; not appropriate for normal extension execution.

**GraphQL**

- **What:** API query language for requesting selected fields.
- **Why:** Retrieves LeetCode problem/submission data.
- **Trade-off:** REST endpoints might not provide the same information; LeetCode changes can break integrations.

**GitHub device authorization**

- **What:** User authorizes a device code on GitHub.
- **Why:** Lets the extension connect without collecting the user's password or shipping a private client secret.
- **Trade-off:** A server-backed OAuth flow could manage tokens differently but requires infrastructure.

### Storage and data formats

**Chrome storage**

- **What:** Browser-managed extension key-value persistence.
- **Why:** Saves preferences, connection information, SHA cache, registry and activity.
- **Trade-off:** IndexedDB offers structured persistent storage; current implementation uses local storage APIs.

**JSON**

- **What:** Text data exchange format.
- **Why:** API responses and message payloads.
- **Trade-off:** XML would add verbosity without benefit here.

**Base64**

- **What:** Encoding binary bytes as text, not encryption.
- **Why:** GitHub Contents API file payloads.
- **Trade-off:** Raw bytes are not the format expected by this API.

### Development and testing

**Git and GitHub**

- **What:** Version-control system and hosted repository platform.
- **Why:** Development history and user solution storage.
- **Trade-off:** Other hosting providers would require new integration.

**Node.js and npm**

- **What:** JS runtime and package manager.
- **Why:** Local unit tests and developer tools.
- **Trade-off:** Browser runtime does not require Node.js.

**Playwright**

- **What:** Automated browser testing framework.
- **Why:** Loads the extension and checks browser interactions against fixtures.
- **Trade-off:** Manual testing alone is less reproducible.

**ESLint / Prettier**

- **What:** Static linting / formatting tools.
- **Why:** Improve consistency and catch certain code issues.
- **Trade-off:** Neither proves correctness or security.

**Important:** There is no custom Express, Spring Boot, Python backend or SQL database in this implementation. GitHub and LeetCode are external services. The Chrome service worker is the background component, not a hosted server. Java/Python/C++ are languages of synchronized solutions, not the languages used to build the extension.

## 3. Architecture diagram — current implementation

### A. Submission and synchronization

```mermaid
flowchart TD
    U[User] --> UI[LeetCode editor and Submit]
    subgraph Page[LeetCode page - MAIN world]
        UI --> I[interceptor.js]
    end
    subgraph Isolated[Extension isolated world]
        S[leetcode.js] --> A[workspace-activity.js]
    end
    I -->|Submission event| S
    S <-->|Verify and retrieve submission| L[LeetCode APIs]
    S <-->|Read and write files| G[GitHub REST API]
    S --> D[(Chrome local storage)]
    A --> D
```

**Read from top to bottom:** the page produces a submission event; the isolated script verifies it, synchronizes files and records activity.

### B. Workspace and connection management

```mermaid
flowchart TD
    U[User] --> P[Popup]
    U --> W[Workspace dashboard]
    U --> A[Authorization page]
    P <-->|Runtime messages| B[Background service worker]
    W <-->|Runtime messages| B
    A <-->|Authentication messages| B
    P <--> D[(Chrome local storage)]
    W <--> D
    B <--> D
    B <-->|Registry and repository checks| G[GitHub REST API]
    A <-->|Device flow and repo discovery| G
    P -.->|Account verification| G
```

**Read from top to bottom:** UI pages use messages and storage. The worker manages repository and connection state; authorization and popup verification also communicate with GitHub.

The two execution worlds matter. The MAIN-world interceptor observes network calls made by the page. The isolated content script processes submission events and can use permitted extension APIs. A page-originated event is not proof that a submission passed; the extension checks the result independently.

The extension pages and worker are separate execution contexts. Runtime messages allow pages to request background work; storage persists state across their lifetimes.

### Target architecture — unfinished credential isolation

```mermaid
flowchart TD
    CS[Content script] -->|Narrow operation message| MP[Sender and request policy]
    MP -->|Authorized only| SW[Background GitHub operations]
    SW <--> VAULT[(Protected credential storage - planned)]
    SW <--> API[GitHub REST API]
    MP -->|Invalid| NO[Reject without API call]
```

The tested `github-operations.js`, `github-message-policy.js` and `github-request-policy.js` are foundations for this design. At the reference commit the operations module is loaded in the worker, but the policies are not wired into a live upload message handler. Active tokens remain in local storage. Do not present the target diagram as completed work.

## 4. Class / module diagram

JavaScript uses constructor functions and prototypes here rather than a conventional Java-style class hierarchy. The diagram shows representative actual methods and module dependencies, not inheritance that does not exist.

### A. Submission adapters and upload logic

```mermaid
classDiagram
    class LeetCodeV1 {
        +getProblemNameSlug()
        +getLanguage()
        +getLanguageExtension()
        +getSuccessStateAndUpdate()
    }
    class LeetCodeV2 {
        +submissionData
        +getProblemNameSlug()
        +extractQuestionNumber()
        +getLanguage()
        +getLanguageExtension()
        +getSuccessStateAndUpdate()
        +handleSolutionPost(questionSlug, content, title)
    }
    class SyncFunctions {
        <<module>>
        +loader(leetCode, suffix)
        +uploadGit()
        +uploadLeetoGitChangedFile()
        +getUpdatedData()
        +updateReadmeTopicTagsWithProblem()
    }
    class WorkspaceActivity {
        <<module>>
        +connection()
        +record(initial, kind, details)
    }
    SyncFunctions ..> LeetCodeV1 : uses legacy adapter
    SyncFunctions ..> LeetCodeV2 : uses modern adapter
    SyncFunctions ..> WorkspaceActivity : records outcome
```

### B. Background and security modules

```mermaid
classDiagram
    class BackgroundWorker {
        <<module>>
        +refreshProblemRegistry()
        +switchWorkspaceRepository(name)
        +verifyGitHubConnection()
        +disconnectGitHub()
        +beginAuthenticationAttempt()
        +finishAuthenticationAttempt(request)
    }
    class ProblemRegistry {
        <<module>>
        +storageKey(repo, branch)
        +summarize(problems)
        +buildRegistry(tree, readBlob, cachedDifficulties)
    }
    class GitHubOperations {
        <<module>>
        +create(readConnection, request)
    }
    class GitHubSession {
        <<object>>
        +getFile(parts)
        +putFile(parts, payload)
        +getCommitMessages(parts)
    }
    class GitHubMessagePolicy {
        <<module>>
        +isAuthorizedSender(sender, extensionId)
    }
    class GitHubRequestPolicy {
        <<module>>
        +authorize(request, sender, extensionId)
    }
    BackgroundWorker ..> ProblemRegistry : builds counts
    BackgroundWorker ..> GitHubOperations : initializes
    GitHubOperations ..> GitHubSession : creates session via open
    GitHubRequestPolicy ..> GitHubMessagePolicy : validates sender
```

**Interview explanation:** V1 and V2 adapt different LeetCode layouts to the common upload flow. This separates page-specific extraction from synchronization. The registry and authorization modules expose functions rather than requiring every component to be a class. There is no inheritance relationship between the two adapters.

## 5. What happens when you click a button?

### Connect GitHub

```mermaid
sequenceDiagram
    actor U as User
    participant A as Device auth page
    participant W as Background worker
    participant G as GitHub
    U->>A: Click Connect GitHub
    A->>W: Begin authentication attempt
    W-->>A: Attempt identifier
    A->>G: Request device code
    G-->>A: User code, device code, expiry and polling interval
    A-->>U: Show code and authorization instructions
    U->>G: Enter code and approve
    loop Until approved, expired or cancelled
        A->>G: Poll token endpoint
        G-->>A: Pending or token response
    end
    A->>G: Identify user and discover authorized repositories
    G-->>A: Available repositories
    U->>A: Select and confirm repository
    A->>G: Revalidate repository access
    A->>W: Finish authentication attempt
    W->>W: Check attempt and save connection
    A-->>U: Connected / open workspace
```

**In short:** Request a device code → approve on GitHub → poll for approval → choose an authorized repository → save the connection.

The user authenticates at GitHub, not by entering a password into LeetoGit. The countdown and cancel controls stop the local flow; cancellation does not necessarily revoke a device code at GitHub. The attempt identifier prevents an older flow from replacing a newer connection. A token is currently persisted locally after confirmation.

### Submit on LeetCode

```mermaid
sequenceDiagram
    actor U as User
    participant L as LeetCode
    participant I as Interceptor
    participant S as Sync logic
    participant G as GitHub
    participant D as Local storage
    U->>L: Submit solution
    L-->>I: Submission response with ID
    I->>S: Notify submission ID
    S->>S: Capture ID, check auto-sync and duplicate state
    S->>L: Verify result and retrieve submission data
    L-->>S: Accepted / rejected / pending / unknown
    alt Accepted
        S->>G: Read current problem README and solution files
        S->>G: Create or update required files sequentially
        S->>G: Read and merge root topic README
        S->>D: Cache confirmed SHAs and record observed outcome
        S-->>U: Synchronization result notification
    else Rejected or unverified
        S-->>U: Rejected / unverified notification, no file upload
    end
```

**In short:** Submit → capture ID → verify acceptance → read remote files → write only necessary changes → record the result.

In reality there are separate reads and writes for each relevant file: the problem README, optional notes, solution code and root topic index. The sequence above groups them for clarity. A write can fail after earlier writes succeeded, so the operation is not an atomic multi-file transaction. A retry can repair missing files.

### Other controls and their behavior

#### Connection and authorization

**Popup: Connect GitHub**

- **Action:** Opens authorization workflow.
- **Result:** Connection saved only after successful confirmation.

**Auth: Copy code**

- **Action:** Copies displayed user code.
- **Result:** User can paste it into GitHub.

**Auth: Cancel / regenerate**

- **Action:** Stops current local authorization flow or starts a new attempt.
- **Result:** No completed connection from a cancelled attempt.

**Auth: Refresh repositories**

- **Action:** Requests authorized repository list again.
- **Result:** Updated selection options.

**Auth: Confirm repository**

- **Action:** Revalidates selection and sends finish message.
- **Result:** Active repository and connection persisted.

#### Popup and LeetCode controls

**Popup: Open workspace / logo**

- **Action:** Opens the dashboard or its Overview.
- **Result:** No solution upload.

**LeetCode: Manual Git button**

- **Action:** Runs the submission loader using a captured/available submission.
- **Result:** Still verifies acceptance, even if auto-sync is paused.

**LeetCode: Right-click manual Git button**

- **Action:** Prompts for a filename suffix.
- **Result:** Can save an alternate approach; future stricter path policy will restrict unsafe characters.

**Popup / Settings: Automatic sync**

- **Action:** Saves shared sync preference.
- **Result:** New automatic uploads are skipped when disabled; already admitted work can finish.

**Popup: Commit message variables**

- **Action:** Inserts template variables (runtime, memory, language, etc.).
- **Result:** Template used in future solution commits.

**Popup: Save / Reset message**

- **Action:** Persists or resets the custom template.
- **Result:** Existing GitHub commits are not rewritten.

#### Dashboard and analytics

**Overview: Refresh counts**

- **Action:** Requests registry refresh from background worker.
- **Result:** Verified counts from repository, not a local increment alone.

**Overview: heatmap**

- **Action:** Shows recorded synchronization activity for dates.
- **Result:** In Alpha, combines locally recorded successful syncs with historical GitHub solution-file commits for the selected repository and branch. Commit dates are not LeetCode acceptance dates; imported history is bounded and may be partial. Visible dashboards check for updates every 60 seconds.

**Sync activity: filter**

- **Action:** Filters recorded history by result.
- **Result:** No changes to GitHub files.

**Analytics**

- **Action:** Displays difficulty counts, recent successful activity and language distribution.
- **Result:** Read-only presentation of available data.

#### Repository management

**Repositories: Refresh connection**

- **Action:** Verifies token, account and repository access.
- **Result:** Updates verification display; temporary failure does not automatically disconnect.

**Repositories: Refresh repositories**

- **Action:** Discovers accessible repositories through GitHub installations.
- **Result:** Updates destination selection.

**Repositories: Verify & switch**

- **Action:** Validates destination, access and idle condition.
- **Result:** Future uploads go to new repository; old files/history preserved.

**Repositories: Open GitHub / create repository**

- **Action:** Opens relevant GitHub page.
- **Result:** GitHub handles repository creation and permissions.

**Repositories: Reconnect / disconnect**

- **Action:** Manages connection state with safety checks.
- **Result:** Local disconnection is not GitHub-side token revocation.

#### Preferences and appearance

**Settings: Difficulty folders**

- **Action:** Saves folder preference.
- **Result:** Future paths may use `LeetCode/Easy/...`.

**Settings: Language folders**

- **Action:** Saves folder preference.
- **Result:** Future paths may use `Java/...` or `Java/Easy/...`.

**Settings: Versioned filenames**

- **Action:** Saves timestamp preference.
- **Result:** Future filenames include submission-sync time format.

**Settings: Solution posts**

- **Action:** Controls auto-sync of published solution posts.
- **Result:** Future eligible posts may be saved as `Solution.md`.

**Settings: Theme / reduce motion**

- **Action:** Saves appearance preferences.
- **Result:** Shared UI updates; no network or repository change required.

**Reset preferences**

- **Action:** Resets allowed preference keys.
- **Result:** Preserves the connection and recorded history.

## 6. Core algorithms and design decisions

### A. Verify, do not trust UI alone

The interceptor detects submission IDs from page network activity. The synchronization logic classifies server-provided results and handles pending, rejected and unknown states. This avoids treating a submit click or a visual success label as sufficient proof. The CN flow also checks ownership where required.

### B. Avoid duplicate writes

Two distinct problems are addressed:

- Duplicate submission events: suppress in-flight or previously completed automatic events, using bounded history. A failed upload may be retried; an explicit manual retry can bypass automatic deduplication.
- Duplicate file content: fetch the remote file and compare decoded Base64 bytes. If identical, skip PUT. An existing problem README is preserved by the normal solution upload flow.

A SHA is an identifier for the existing GitHub file version in the Contents API. It is not a password or an encryption key. When updating, send the current SHA; a conflict requires reading the latest state. The normal file and topic flows retry a conflict once. The legacy discussion-prepend retry needs separate hardening before claiming all conflict handling is safe.

### C. Count unique problems rather than files

The background registry reads the selected repository's default branch and tree. It groups recognized problem folders, requires a README and a matching supported code file, normalizes numeric IDs and counts unique problems. It reads README difficulty markers and caches difficulty by README blob SHA. An incomplete tree or conflicting difficulty is rejected rather than presented as a verified total. Registry support for regional nonnumeric problem IDs is limited at this checkpoint.

Example: Two Sum in Java and Python, with three timestamped versions, still counts as one recognized problem. The verified count is not the user's complete LeetCode account solved count.

### D. Repository switching

Validate the repository name and app access, require that synchronization be idle (idle LeetCode tabs may stay open), check the active connection again and change the destination. A global reservation protects admitted submissions from destination changes. Reset destination-specific legacy counters/cache on change; keep historical activity tagged by repository. A shared background queue serializes repository management operations.

### E. Failure behavior

- 401: authorization may be invalid; reconnect guidance.
- 403: permission or rate-limit restrictions may apply.
- 404: file may be missing, but authorization failures can also be hidden by this status.
- 409: conflict; re-read and retry according to the flow.
- 429: rate limit; avoid uncontrolled retries.
- Network/5xx: report failure and allow retry rather than silently claiming success.

A successful HTTP response alone is not sufficient if expected metadata is missing. A failure after several file writes can leave partial synchronization; the UI must not claim full success.

## 7. Storage model

The implementation uses `chrome.storage.local`, which is persistent key-value storage managed by Chrome (not the webpage's `localStorage`). The worker restricts this area to trusted extension contexts; content scripts use an allowlisted message bridge. Representative keys:

- **`leetogit_credentials_v1`** — Versioned GitHub access/refresh credential record, token expiries, account identity, connection and account generations, and renewal state. The background worker is the only code that reads tokens.
- **`leethub_username`, `leethub_user_id`, `leethub_hook`** — Connected account identity and active `owner/repository`.
- **`leetogit_auth_attempt`** — Repository/account connection generation. It remains stable during token rotation and changes on connection changes.
- **`mode_type`** — Connection mode, e.g. `commit`.
- **`stats`** — Legacy counters and file SHA cache.
- **`leetogit_registry_v1:`** — Repository- and branch-specific verified registry snapshot.
- **`leetogit_activity_v1:`** — Individual local activity events tagged by repository.
- **`leetogit_sync_enabled`** — Automatic synchronization preference.
- **`useDifficultyFolder`, `useLanguageFolder`, `useTimestampFilename`** — File organization preferences.
- **`custom_commit_message`, `autoCommitSolutionPost`** — Upload preferences.
- **`leetogit_theme`, `leetogit_reduce_motion`** — Appearance preferences.

The activity recorder stores metadata such as problem, language, runtime, submission ID, outcome and timestamp. It does not persist source code or access tokens in activity records. Source code is stored in the chosen GitHub repository when uploaded. Legacy synchronized credential keys are removed on installation/update and startup; removal is not revocation.

## 8. Important files — where to look in an interview

- **`manifest.json`** — MV3 entry points, host permissions and CSP.
- **`src/js/interceptor.js`** — Detect page submission requests/responses.
- **`src/js/leetcode.js`** — LeetCode adapters, verification, upload orchestration, manual push.
- **`src/js/background.js`** — Credential lifecycle, authenticated GitHub requests, registry, repository management and content bridges.
- **`src/js/credential-manager.js`** — Restricted credential storage, legacy migration, refresh-token rotation and authenticated API requests.
- **`src/js/device-auth.js`** — Device authorization UI, polling and repository selection.
- **`src/js/authorized-repositories.js`** — Discover repositories granted by GitHub installations.
- **`src/js/repository-switch.js`** — Repository validation and destination state helpers.
- **`src/js/problem-registry.js`** — Calculate unique verified solved counts.
- **`src/js/workspace-activity.js`** — Record local synchronization outcomes.
- **`src/js/registry-view.js`** — Display and refresh verified registry counts.
- **`src/js/dashboard.js`, `popup.js`, `popup-activity.js`** — Workspace and popup interaction/rendering.
- **`src/js/preferences.js`, `theme.js`** — Shared preferences and appearance.
- **`src/js/github-operations.js`** — Validated background GitHub file operations.
- **`src/js/github-message-policy.js`** — Sender validation policy for the background dispatcher.
- **`src/js/github-request-policy.js`** — Allowed operation and repository-path policy.
- **`tests/`, `e2e/`** — Unit and browser-level automated tests.

## 9. Testing and known limitations

At commit `65df42b`, the developer reported **189 passing unit tests**. An earlier worker integration checkpoint passed 131 unit tests and 20 targeted browser tests. These results do not mean the entire browser suite has been rerun against the latest commit. Browser tests use mocked/controlled network behavior and should be followed by a real integration test.

Unit tests focus on acceptance, detection, duplicates, file metadata, conflict handling, registry counts, notifications, connection state and sender/request policies. Playwright exercises extension startup, authentication, repository management, synchronization, preferences and failure handling in browser contexts.

Remaining release work:

1. Verify the external GitHub OAuth App is configured for Device Flow and refresh-token issuance.
2. Run the full automated suite and verify actual GitHub/LeetCode integration in a supported browser.
3. Check legacy discussion and special filename/folder cases, storage growth and necessary permissions.
4. Complete independent security review, privacy review, packaging and any store submission.

The architecture and test-count notes above describe historical checkpoints, not current validation results. The private beta requires Chrome 116 or later; see the repository README and [Privacy Notice](../PRIVACY.md) for current installation, credential-handling and release limitations. External GitHub OAuth application settings and independent live security auditing still require owner verification. Publication is a separate release step.

## 10. Interview questions and concise answers

### 1. Tell me about your project

LeetoGit is a Chrome extension that connects LeetCode to GitHub and automates accepted-solution synchronization. It includes a workspace for verified repository counts, activity tracking, preferences and repository management. It builds on the open-source LeetHub lineage; explain your own modifications separately from upstream code.

### 2. Why a browser extension instead of a website?

A content script can observe the LeetCode page and integrate controls into the existing workflow. A standalone website would not have that same browser-local context.

### 3. What happens after clicking Submit?

Capture the submission ID, verify acceptance, retrieve the code and problem information, compare remote files, sequentially write required changes, update topics and report the actual outcome.

### 4. Why not upload on every click?

A click does not establish acceptance. Duplicate events and unchanged code also cause unnecessary commits and API calls.

### 5. How is authentication implemented?

GitHub device authorization: request a device code, ask the user to approve it at GitHub, poll for a token, discover accessible repositories and confirm the destination. No password is collected by the extension.

### 6. Is Base64 secure?

No. It is an encoding format for file content. It does not encrypt or hide secrets.

### 7. What is a service worker?

An event-driven extension background context. It can stop when idle, so persistent data belongs in storage instead of assuming an in-memory process stays alive.

### 8. How do you handle concurrent writes?

The normal upload flow reads the current SHA, performs writes sequentially and re-reads on conflict for a bounded retry. Multiple file commits are not atomic. Background repository management is serialized separately.

### 9. How do you calculate statistics?

Scan the selected repository tree, identify folders with a README and matching code file, normalize and deduplicate numeric problem IDs, and derive difficulty from README metadata. Keep local activity distinct from repository-backed counts.

### 10. How do you protect access tokens?

The current version checks expiry/connection changes, removes obsolete synchronized credentials and has tested background request/sender policies. The token is still accessible to extension content scripts; moving live requests and isolating storage is unfinished. Never claim the token is already encrypted or fully isolated.

### 11. How do you handle errors?

Differentiate rejected submissions, unknown results, access failures, rate limits, conflicts and incomplete uploads; preserve state on transient errors and allow retry.

### 12. What design pattern is used?

The V1/V2 constructors act like adapters for different LeetCode layouts. Modules separate concerns, runtime messages connect browser contexts, and event listeners implement event-driven behavior. These are design descriptions, not claims of a formal framework.

### 13. How did you test it?

Node's test runner exercises smaller functions and simulated extension state; Playwright loads the extension and exercises browser flows with fixtures. Real-account checks complement mocks. At the reference checkpoint 189 unit tests passed.

### 14. What would you improve next?

Complete credential isolation, strengthen legacy post handling, review storage limits and permissions, improve compatibility with changing LeetCode APIs and finish release validation.

### 15. What was your personal contribution?

Be specific and truthful: distinguish changes you implemented or verified (for example UI redesign, repository management, synchronization outcomes, tests and security work) from inherited code and AI-assisted changes. Use Git history and code examples to support the answer.

## 11. Interview pitch (60 seconds)

> LeetoGit is an open-source Chrome extension that automates the process of saving accepted LeetCode solutions to GitHub. It detects a submission ID, verifies the result, retrieves the submitted code and uses GitHub's REST API to create or update solution files. It avoids redundant commits by comparing existing content and handles conflicts using the current file SHA. The workspace displays repository-backed unique problem counts and local activity, and users can switch repositories, configure commit messages or pause synchronization. The extension is built with vanilla JavaScript, HTML, CSS and Chrome Manifest V3 APIs, with Node.js and Playwright for testing. The current release work focuses on moving authenticated uploads into the background worker and isolating access tokens. It builds on LeetHub, with additional work on UI, repository management, correctness, testing and security.

## 12. Demonstration checklist

1. Open the extension popup and workspace; explain the difference.
2. Demonstrate GitHub connection and selected repository without showing a token or device code.
3. Submit an accepted solution and show the GitHub files and sync notification.
4. Submit identical code and explain why a redundant PUT is skipped.
5. Show a rejected submission or pause auto-sync and demonstrate manual push of an accepted result.
6. Refresh counts, show activity and explain the difference between them.
7. Show the architecture diagram, actual source files and one unit test.
8. Explain one failure case and one remaining limitation without overstating release readiness.

**Study order:** Sections 1–3 first; then the Submit sequence, storage model, conflict handling and authentication. Practice explaining those without memorizing every function name.
