/* Authorization policy for LeetCode content-script messages. */
(() => {
  'use strict';

  const allowedOrigins = new Set(['https://leetcode.com', 'https://leetcode.cn']);

  function isAuthorizedSender(sender, extensionId) {
    if (
      typeof extensionId !== 'string' ||
      !extensionId ||
      sender?.id !== extensionId ||
      !Number.isInteger(sender?.tab?.id) ||
      sender.tab.id < 0 ||
      sender.frameId !== 0 ||
      typeof sender.url !== 'string'
    ) {
      return false;
    }

    try {
      const url = new URL(sender.url);

      return (
        allowedOrigins.has(url.origin) &&
        !url.username &&
        !url.password &&
        (!sender.origin || sender.origin === url.origin) &&
        /^\/problems\/[a-z0-9-]+(?:\/|$)/i.test(url.pathname)
      );
    } catch {
      return false;
    }
  }

  globalThis.LeetoGitGitHubMessagePolicy = Object.freeze({
    isAuthorizedSender,
  });
})();
