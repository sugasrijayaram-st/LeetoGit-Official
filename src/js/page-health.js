/* Quiet health checks and guarded, one-time reloads on new problem navigation. */
(() => {
  'use strict';
  const routes = ['https://leetcode.com/problems/*', 'https://leetcode.cn/problems/*'];
  function leetCodePage(url) {
    try {
      return ['https://leetcode.com', 'https://leetcode.cn'].includes(new URL(url).origin);
    } catch {
      return false;
    }
  }
  function problemPage(url) {
    return (
      leetCodePage(url) && /^\/problems\/[^/]+(?:\/description)?\/?$/.test(new URL(url).pathname)
    );
  }
  function problemIdentity(url) {
    if (!leetCodePage(url)) return null;
    const parsed = new URL(url);
    const match = /^\/problems\/([^/]+)(?:\/.*)?$/.exec(parsed.pathname);
    return match ? parsed.origin + '/problems/' + match[1] : null;
  }
  // Remove old overlays left by an earlier build. Health failures are toolbar-only.
  function clearPageWarning(expectedUrl) {
    if (location.href !== expectedUrl) return false;
    document.getElementById('leetogit-page-health-warning')?.remove();
    document.getElementById('leetogit-context-warning')?.remove();
    delete globalThis.__leetogitDismissedHealthUrl;
    return true;
  }
  // Runs in the extension's isolated world, in the exact destination document.
  function reloadNewProblem(expectedUrl, deadline) {
    if (location.href !== expectedUrl || Date.now() > deadline) return false;
    return globalThis.LeetoGitNavigationGuard?.reload(expectedUrl) === true;
  }
  function checkInterceptor() {
    try {
      const state = window.__leetogitInterceptorHealth?.() ?? 'failed';
      return state === 'failed' && typeof window.__leetogitRepairInterceptor === 'function'
        ? window.__leetogitRepairInterceptor()
        : state;
    } catch {
      return 'uncertain';
    }
  }
  function install(
    api,
    delay = ms => new Promise(resolve => setTimeout(resolve, ms)),
    runWhenIdle,
  ) {
    if (!api.scripting || !api.tabs?.onUpdated || !api.action) return;
    const pending = new Map();
    const lastProblems = new Map();
    const warnTitle = 'LeetoGit — synchronization unavailable';
    const normalTitle = 'LeetoGit';
    async function badge(tabId, unhealthy) {
      await api.action.setBadgeText({ tabId, text: unhealthy ? '!' : '' });
      await api.action.setTitle({ tabId, title: unhealthy ? warnTitle : normalTitle });
      if (unhealthy) await api.action.setBadgeBackgroundColor({ tabId, color: '#b45309' });
    }
    async function probe(tabId, url) {
      let reply;
      try {
        reply = await api.tabs.sendMessage(tabId, { action: 'leetogitProbePage' }, { frameId: 0 });
      } catch (error) {
        // A missing receiver is actionable; generic API errors are not proof.
        return /receiving end does not exist|no receiver|could not establish connection|extension context invalidated/i.test(
          String(error?.message ?? error),
        )
          ? 'failed'
          : 'uncertain';
      }
      if (!reply) return 'failed';
      if (reply.url !== url) return 'uncertain'; // Route changed during the probe.
      if (reply.protocol !== 2 || reply.version !== api.runtime.getManifest().version)
        return 'failed';
      if (reply.state !== 'ready') return reply.state === 'failed' ? 'failed' : 'uncertain';
      if (reply.mode === 'v1') return 'ready';
      if (reply.mode !== 'v2') return 'uncertain';
      try {
        const result = await api.scripting.executeScript({
          target: { tabId, frameIds: [0] },
          world: 'MAIN',
          func: checkInterceptor,
        });
        const state = result?.[0]?.result;
        return state === 'ready' || state === 'failed' ? state : 'uncertain';
      } catch {
        return 'uncertain';
      }
    }
    async function inspect(tabId, afterSubmissionUrl = null) {
      const ticket = {};
      pending.set(tabId, ticket);
      const current = () => pending.get(tabId) === ticket;
      try {
        // Give the native result and synchronization cleanup time to settle.
        if (afterSubmissionUrl) await delay(1000);
        if (!current()) return;
        let tab = await api.tabs.get(tabId);
        if (!current()) return;
        const url = tab.url;
        if (!lastProblems.has(tabId)) lastProblems.set(tabId, problemIdentity(url));
        if (afterSubmissionUrl && afterSubmissionUrl !== url) return;
        if (!problemPage(url)) {
          await badge(tabId, false);
          if (current() && leetCodePage(url)) {
            try {
              await api.scripting.executeScript({
                target: { tabId, frameIds: [0] },
                func: clearPageWarning,
                args: [url],
              });
            } catch {
              /* Navigation or unavailable injection is expected during cleanup. */
            }
          }
          return;
        }
        // A new document or SPA route may still be rendering. Retry before warning.
        let consecutiveFailures = 0;
        for (const wait of [0, 1500, 3500]) {
          if (wait) await delay(wait);
          if (!current()) return;
          tab = await api.tabs.get(tabId);
          if (tab.url !== url) return;
          if (tab.status === 'loading') {
            consecutiveFailures = 0;
            continue;
          }
          const state = await probe(tabId, url);
          if (state === 'ready') {
            consecutiveFailures = 0;
            break;
          }
          consecutiveFailures = state === 'failed' ? consecutiveFailures + 1 : 0;
        }
        if (!current()) return;
        tab = await api.tabs.get(tabId);
        if (!current() || tab.url !== url || tab.status === 'loading') return;
        const unhealthy = consecutiveFailures >= 2;
        await badge(tabId, unhealthy);
        if (!current()) return;
        // Health failures are indicated only in the toolbar. Clean up old overlays.
        try {
          await api.scripting.executeScript({
            target: { tabId, frameIds: [0] },
            func: clearPageWarning,
            args: [url],
          });
        } catch {
          /* Navigation, restricted tab, or unavailable injection. */
        }
      } catch {
        /* Closed tab or unavailable API; never affect submission. */
      } finally {
        if (current()) pending.delete(tabId);
      }
    }
    const schedule = tabId => {
      if (Number.isInteger(tabId)) void inspect(tabId);
    };
    async function inspectOpenTabs() {
      try {
        for (const tab of await api.tabs.query({ url: routes })) schedule(tab.id);
      } catch {
        /* Browser starting or access unavailable. */
      }
    }
    async function navigate(tabId, url) {
      // Never defer a reload until after an upload or a slow queue operation.
      const deadline = Date.now() + 1000;
      const previous = lastProblems.get(tabId);
      const next = problemIdentity(url);
      lastProblems.set(tabId, next);
      try {
        if (
          previous &&
          previous !== next &&
          problemPage(url) &&
          typeof runWhenIdle === 'function'
        ) {
          const reloaded = await runWhenIdle(async () => {
            if (Date.now() > deadline) return false;
            const tab = await api.tabs.get(tabId);
            if (tab.url !== url || tab.status === 'loading') return false;
            const result = await api.scripting.executeScript({
              target: { tabId, frameIds: [0] },
              func: reloadNewProblem,
              args: [url, deadline],
            });
            return result?.[0]?.result === true;
          });
          if (reloaded) return; // The new document's completion event checks health.
        }
      } catch {
        /* Busy, unavailable state or navigation: never force a reload. */
      }
      schedule(tabId);
    }
    api.tabs.onUpdated.addListener((tabId, change) => {
      if (change.url) void navigate(tabId, change.url);
      else if (change.status === 'complete') schedule(tabId);
    });
    api.tabs.onActivated.addListener(({ tabId }) => schedule(tabId));
    api.tabs.onRemoved.addListener(tabId => {
      pending.delete(tabId);
      lastProblems.delete(tabId);
    });
    api.runtime.onMessage?.addListener((request, sender) => {
      if (
        request?.action !== 'leetogitRecheckPage' ||
        !api.runtime.id ||
        sender?.id !== api.runtime.id ||
        sender.frameId !== 0 ||
        !Number.isInteger(sender.tab?.id) ||
        sender.tab.id < 0 ||
        !problemPage(sender.url) ||
        (sender.origin && sender.origin !== new URL(sender.url).origin)
      )
        return;
      void inspect(sender.tab.id, sender.url);
    });
    api.runtime.onInstalled.addListener(() => {
      void inspectOpenTabs();
    });
    api.runtime.onStartup.addListener(() => {
      void inspectOpenTabs();
    });
    return { inspect, probe, navigate };
  }
  globalThis.LeetoGitPageHealth = Object.freeze({
    install,
    problemPage,
    clearPageWarning,
    reloadNewProblem,
    checkInterceptor,
  });
})();
