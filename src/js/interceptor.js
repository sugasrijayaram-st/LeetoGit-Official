/* Correlate native LeetCode requests with the content-script reservation.
 * The extension never delays, cancels, or changes the native submission. */
let leetoGitRequestSequence = 0;
const originalFetch = window.fetch;
const originalXHROpen = XMLHttpRequest.prototype.open;
const originalXHRSend = XMLHttpRequest.prototype.send;

function classifyLeetoGitRequest(url, method, body) {
  try {
    const parsed = new URL(url, window.location.href);
    if (
      !['https://leetcode.com', 'https://leetcode.cn'].includes(parsed.origin) ||
      String(method).toUpperCase() !== 'POST'
    )
      return null;
    if (/^\/problems\/[^/]+\/submit\/?$/.test(parsed.pathname)) return { kind: 'submission' };
    if (/^\/graphql\/?$/.test(parsed.pathname) && typeof body === 'string') {
      const payload = JSON.parse(body);
      const post = payload.variables?.data;
      if (
        payload.operationName === 'ugcArticlePublishSolution' &&
        typeof post?.questionSlug === 'string' &&
        typeof post.content === 'string' &&
        post.content
      ) {
        return {
          kind: 'post',
          questionSlug: post.questionSlug,
          content: post.content,
          title: post.title,
        };
      }
    }
  } catch {
    /* Unrelated or malformed request. */
  }
  return null;
}
function beginLeetoGitRequest() {
  const requestId = ++leetoGitRequestSequence;
  window.dispatchEvent(new CustomEvent('leetogitSubmissionStarted', { detail: { requestId } }));
  return requestId;
}
function endLeetoGitRequest(requestId) {
  window.dispatchEvent(new CustomEvent('leetogitSubmissionFinished', { detail: { requestId } }));
}
function publishLeetoGitResult(request, requestId, result) {
  if (request.kind === 'submission' && result?.submission_id) {
    window.dispatchEvent(
      new CustomEvent('leetHubSubmissionId', {
        detail: { submissionId: result.submission_id, requestId },
      }),
    );
  } else if (
    request.kind === 'post' &&
    !result?.errors?.length &&
    result?.data?.ugcArticlePublishSolution
  ) {
    const { questionSlug, content, title } = request;
    window.dispatchEvent(
      new CustomEvent('leetHubSolutionPost', {
        detail: { questionSlug, content, title, requestId },
      }),
    );
  }
}
window.fetch = async function (...args) {
  const [resource, options] = args;
  const request = classifyLeetoGitRequest(
    typeof resource === 'string' ? resource : resource?.url,
    options?.method || resource?.method || 'GET',
    options?.body,
  );
  if (!request) return originalFetch.apply(this, args);
  const requestId = beginLeetoGitRequest();
  try {
    const response = await originalFetch.apply(this, args);
    if (response.ok) {
      try {
        publishLeetoGitResult(request, requestId, await response.clone().json());
      } catch {
        /* Never break the native response because of extension detection. */
      }
    }
    return response;
  } finally {
    endLeetoGitRequest(requestId);
  }
};
XMLHttpRequest.prototype.open = function (method, url, ...args) {
  this._leethub_url = url;
  this._leethub_method = method;
  return originalXHROpen.apply(this, [method, url, ...args]);
};
XMLHttpRequest.prototype.send = function (data) {
  const request = classifyLeetoGitRequest(this._leethub_url, this._leethub_method, data);
  if (!request) return originalXHRSend.apply(this, [data]);
  const requestId = beginLeetoGitRequest();
  const onEnd = () => {
    try {
      if (this.status < 200 || this.status >= 300) return;
      publishLeetoGitResult(
        request,
        requestId,
        this.responseType === 'json' ? this.response : JSON.parse(this.responseText),
      );
    } catch {
      /* Unverified result: release without writing. */
    } finally {
      endLeetoGitRequest(requestId);
    }
  };
  this.addEventListener('loadend', onEnd, { once: true });
  try {
    return originalXHRSend.apply(this, [data]);
  } catch (error) {
    this.removeEventListener('loadend', onEnd);
    endLeetoGitRequest(requestId);
    throw error;
  }
};

// Readiness diagnostic only; no credentials or upload actions are exposed.
const leetoGitWrappedFetch = window.fetch;
const leetoGitWrappedOpen = XMLHttpRequest.prototype.open;
const leetoGitWrappedSend = XMLHttpRequest.prototype.send;
window.__leetogitInterceptorReady = () =>
  window.fetch === leetoGitWrappedFetch &&
  XMLHttpRequest.prototype.open === leetoGitWrappedOpen &&
  XMLHttpRequest.prototype.send === leetoGitWrappedSend;

// Other site scripts may wrap our hooks rather than remove them. Identity alone
// cannot prove that such a chain is broken; report uncertainty instead.
window.__leetogitInterceptorHealth = () => {
  if (window.__leetogitInterceptorReady()) return 'ready';
  if (
    window.fetch === originalFetch &&
    (XMLHttpRequest.prototype.open === originalXHROpen ||
      XMLHttpRequest.prototype.send === originalXHRSend)
  )
    return 'failed';
  return 'uncertain';
};

// Restore only hooks that are provably back to their original functions.
// Never wrap an unknown site wrapper or register another content listener.
window.__leetogitRepairInterceptor = () => {
  if (window.__leetogitInterceptorHealth() !== 'failed')
    return window.__leetogitInterceptorHealth();
  if (window.fetch === originalFetch) window.fetch = leetoGitWrappedFetch;
  if (XMLHttpRequest.prototype.open === originalXHROpen)
    XMLHttpRequest.prototype.open = leetoGitWrappedOpen;
  if (XMLHttpRequest.prototype.send === originalXHRSend)
    XMLHttpRequest.prototype.send = leetoGitWrappedSend;
  return window.__leetogitInterceptorHealth();
};
