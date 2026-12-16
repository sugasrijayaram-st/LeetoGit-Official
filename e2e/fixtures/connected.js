import { test as base, expect } from './extension.js';

export const test = base.extend({
  connectedPopup: async ({ popup, context, extensionId }, use) => {
    const worker = context
      .serviceWorkers()
      .find(worker => new URL(worker.url()).hostname === extensionId);

    expect(worker).toBeDefined();

    await worker.evaluate(() => {
      globalThis.__testGitHubFailure = false;
      globalThis.__connectionMode = 'normal';
      globalThis.__connectionChecks = 0;
      globalThis.__testHistoryCommits = [];
      globalThis.__testHistoryDetails = {};
      globalThis.__testHistoryListRequests = 0;
      globalThis.__testHistoryDelay = 0;
      globalThis.__testTreeRevision = 0;

      globalThis.fetch = async input => {
        const url = new URL(typeof input === 'string' ? input : input.url);

        const response = (body, status = 200) =>
          new Response(JSON.stringify(body), {
            status,
            headers: { 'Content-Type': 'application/json' },
          });

        if (url.hostname !== 'api.github.com') {
          if (url.hostname === 'github.com' && url.pathname === '/login/oauth/access_token') {
            return response({ error: 'invalid_grant' }, 400);
          }
          throw new Error('Unexpected network request');
        }

        if (globalThis.__testGitHubFailure) {
          return response({ message: 'Service unavailable' }, 503);
        }

        const repo = '/repos/mock-owner/LeetoGit-Test';

        if (url.pathname === repo) {
          return response({
            id: 98765,
            full_name: 'mock-owner/LeetoGit-Test',
            default_branch: 'main',
            permissions: { push: globalThis.__connectionMode !== 'readonly' },
            private: true,
            archived: false,
            disabled: false,
          });
        }

        if (url.pathname === '/user') {
          globalThis.__connectionChecks++;
          const failureStatus = {
            revoked: 401,
            'rate-limit': 429,
            failure: 503,
          }[globalThis.__connectionMode];
          if (failureStatus)
            return response({ message: 'Simulated GitHub failure' }, failureStatus);
          return response({ id: 12345, login: 'mock-owner' });
        }

        if (url.pathname === '/user/installations') {
          return response({
            installations:
              globalThis.__connectionMode === 'removed'
                ? []
                : [
                    {
                      id: 1,
                      suspended_at: null,
                      permissions: { contents: 'write' },
                    },
                  ],
          });
        }

        if (url.pathname === '/user/installations/1/repositories') {
          return response({
            repositories: [
              {
                full_name: 'mock-owner/LeetoGit-Test',
                private: true,
                archived: false,
                disabled: false,
                permissions: { push: true },
              },
            ],
          });
        }

        if (url.pathname === `${repo}/git/trees/main`) {
          return response({
            sha: `mock-tree-sha-${++globalThis.__testTreeRevision}`,
            truncated: false,
            tree: [
              {
                path: '0001-two-sum/README.md',
                type: 'blob',
                sha: 'easy-readme',
              },
              {
                path: '0001-two-sum/0001-two-sum.js',
                type: 'blob',
                sha: 'easy-code',
              },
              {
                path: '0001-two-sum/0001-two-sum.py',
                type: 'blob',
                sha: 'duplicate-code',
              },
              {
                path: '0002-add-two-numbers/README.md',
                type: 'blob',
                sha: 'medium-readme',
              },
              {
                path: '0002-add-two-numbers/0002-add-two-numbers.js',
                type: 'blob',
                sha: 'medium-code',
              },
              {
                path: '0004-median/README.md',
                type: 'blob',
                sha: 'hard-readme',
              },
              {
                path: '0004-median/0004-median.js',
                type: 'blob',
                sha: 'hard-code',
              },
            ],
          });
        }

        if (url.pathname === `${repo}/commits`) {
          globalThis.__testHistoryListRequests++;
          if (globalThis.__testHistoryDelay) {
            await new Promise(resolve => setTimeout(resolve, globalThis.__testHistoryDelay));
          }
          return response(globalThis.__testHistoryCommits);
        }

        const commitMatch = url.pathname.match(
          /^\/repos\/mock-owner\/LeetoGit-Test\/commits\/([0-9a-f]+)$/,
        );
        if (commitMatch) {
          const detail = globalThis.__testHistoryDetails[commitMatch[1]];
          return detail ? response(detail) : response({ message: 'Not Found' }, 404);
        }

        const levels = {
          'easy-readme': 'Easy',
          'medium-readme': 'Medium',
          'hard-readme': 'Hard',
        };

        const sha = url.pathname.split('/').pop();

        if (url.pathname.startsWith(`${repo}/git/blobs/`) && Object.hasOwn(levels, sha)) {
          return response({
            encoding: 'base64',
            content: btoa(`<h3>${levels[sha]}</h3>`),
          });
        }

        throw new Error(`Unexpected GitHub URL: ${url.pathname}`);
      };
    });

    await popup.route('https://api.github.com/user', route =>
      route.fulfill({
        status: 200,
        json: {
          login: 'mock-owner',
          id: 12345,
        },
      }),
    );

    await popup.evaluate(async () => {
      const generation = 'e2e-connected-generation';
      await chrome.storage.local.set({
        leetogit_credentials_v1: {
          schemaVersion: 1,
          accountLogin: 'mock-owner',
          accountId: 12345,
          connectionGeneration: generation,
          accountGeneration: generation,
          credentialRevision: 'e2e-connected-credential',
          accessToken: 'mock-test-token',
          accessTokenExpiresAt: Date.now() + 3600000,
          refreshToken: 'mock-refresh-token',
          refreshTokenExpiresAt: Date.now() + 86400000,
          tokenType: 'bearer',
          renewalState: 'ready',
          updatedAt: Date.now(),
        },
        leethub_hook: 'mock-owner/LeetoGit-Test',
        leethub_username: 'mock-owner',
        leethub_user_id: 12345,
        leetogit_auth_attempt: generation,
        mode_type: 'commit',
        stats: {
          solved: 999,
          easy: 999,
          medium: 999,
          hard: 999,
        },
      });
    });

    await popup.reload();

    await expect(popup.locator('#commit_mode')).toBeVisible();

    await expect(popup.locator('#refresh-status')).toContainText(
      'Verified 3 unique repository problems.',
    );

    await use({ popup, worker });
  },
});

export { expect };
