# LeetoGit Privacy Notice

**Applies to:** LeetoGit `1.0.2-beta` public beta

LeetoGit is a browser extension that synchronizes accepted LeetCode solutions to a
GitHub repository selected by you. This notice describes data handled by this
build. The public source repository is
[LeetoGit-Official](https://github.com/sugasrijayaram-st/LeetoGit-Official);
the official [LeetoGit Sync GitHub App](https://github.com/apps/leetogit-sync)
is installed separately. Beta ZIP downloads, when available, are linked
from [GitHub Releases](https://github.com/sugasrijayaram-st/LeetoGit-Official/releases).
This notice is not a substitute for independent security or legal review.

## Data handled

LeetoGit stores the following in the browser extension's local storage:

- A versioned credential record containing the GitHub OAuth access token,
  refresh token when granted, token expiry data, account identity, and
  connection-generation metadata. Legacy token keys are migrated and removed.
- The selected repository, preferences, verified repository counts,
  repository-scoped cached GitHub activity, and local synchronization activity.
- Local synchronization records can include the problem, language, runtime,
  timestamp, outcome, and submission identifier. They do not contain solution
  source code.

GitHub commit history is read to display repository activity. Imported history
contains commit timestamps and qualifying solution-file activity; it is not
evidence of a LeetCode acceptance or runtime.

LeetoGit reads submission and problem information from LeetCode to verify and
process a submission. After an accepted submission is verified, the solution
and related repository files are sent to the GitHub repository you selected.
LeetoGit does not intentionally retain solution source code in its local
activity records.

## Where data is sent

- **GitHub:** Device authorization, account/repository checks, repository
  history reads, and writes to the selected repository use GitHub's official
  endpoints. GitHub receives the access token in authorization headers and
  receives solution files and commit metadata when you synchronize.
- **LeetCode:** LeetCode receives the normal site requests needed to use its
  service. LeetoGit does not send the GitHub access token with LeetCode
  requests.
- **LeetoGit operators:** This build has no configured LeetoGit-operated
  application backend, analytics, or telemetry endpoint.

GitHub and LeetCode process data under their own privacy policies and terms.

## Credential handling and limitations

The extension restricts local storage to trusted extension contexts. LeetCode
content scripts cannot read credential records; authenticated GitHub API
requests are made by the background service worker and credentials are not
returned in its content/storage bridge responses. Device authorization is
performed by the extension's authorization page and finalized by the worker.
The flow may use refresh tokens when granted by GitHub, but long-term token
renewal has not been verified and reconnecting may be required. If storage
access cannot be restricted, the extension refuses to use credentials and
requires a supported browser. The public app installation, private-repository
access and a real synchronization were tested with a second account. This
beta has not had an independent security audit; these live checks are not a
security certification.

Use a dedicated test account and repository for beta testing. Do not use an
account or repository containing sensitive data. Disconnecting removes the
local connection but does not revoke authorization at GitHub; use GitHub's
authorized applications settings to revoke access. Disconnecting preserves
preferences and activity history. Removing the extension or its browser profile
may remove locally stored data according to Chrome's behavior.

## Your choices

You choose whether to connect GitHub, which repository to use, and whether to
enable automatic synchronization. You can pause automatic synchronization,
disconnect locally, or revoke GitHub authorization at any time. GitHub files
already written by LeetoGit remain in your repository until you remove them.

## Contact

For privacy or security questions, use the project's
[GitHub Issues](https://github.com/sugasrijayaram-st/LeetoGit-Official/issues).
Do not include access tokens, device codes, private source code, or other
sensitive information in an issue.
