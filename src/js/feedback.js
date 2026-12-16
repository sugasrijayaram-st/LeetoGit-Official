/* Compact status, user-initiated toasts and actionable modal warnings. */
(() => {
  'use strict';
  let dialog, toast, toastTimer;
  const urgentLevel = level => level === 'warning' || level === 'error';
  function make(tag, text, cls) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  function openWarning(element, message, level) {
    if (typeof document === 'undefined' || !document.body) return false;
    if (!dialog) {
      dialog = make('dialog', undefined, 'lg-feedback-dialog');
      if (typeof dialog.showModal !== 'function') {
        dialog = undefined;
        return false;
      }
      dialog.setAttribute('aria-labelledby', 'lg-feedback-title');
      dialog.setAttribute('aria-describedby', 'lg-feedback-message');
      dialog.setAttribute('role', 'alertdialog');
      document.body.append(dialog);
    }
    // Never stack modals. A background refresh never calls this function.
    if (dialog.open) return false;
    const tabsOpen = /close (?:all|every) LeetCode tabs/i.test(message);
    const syncBusy = /submission or upload is in progress/i.test(message);
    const heading = make(
      'h2',
      syncBusy
        ? 'Synchronization in progress'
        : tabsOpen
          ? 'Close LeetCode tabs first'
          : level === 'error'
            ? 'Could not complete'
            : 'Action required',
    );
    heading.id = 'lg-feedback-title';
    const detail = make('p', tabsOpen ? `${message} Check other Chrome windows too.` : message);
    detail.id = 'lg-feedback-message';
    const eyebrow = make(
      'div',
      level === 'error' ? '!  LeetoGit · Error' : '!  LeetoGit · Attention',
      'lg-feedback-eyebrow',
    );
    const close = make('button', 'Got it', 'lg-feedback-ack');
    close.type = 'button';
    close.setAttribute('autofocus', '');
    const actions = make('div', undefined, 'lg-feedback-actions');
    actions.append(close);
    dialog.setAttribute('data-level', level);
    dialog.replaceChildren(eyebrow, heading, detail, actions);
    close.addEventListener('click', () => dialog.close());
    const previous = document.activeElement;
    dialog.addEventListener(
      'close',
      () => {
        // The initiating button may have been disabled while awaiting GitHub.
        const target = element.closest?.('form')?.querySelector('button[type="submit"]');
        if (target && !target.disabled) target.focus({ preventScroll: true });
        else if (previous && previous !== document.body && !previous.disabled)
          previous.focus?.({ preventScroll: true });
        else element.focus?.({ preventScroll: true });
      },
      { once: true },
    );
    dialog.showModal();
    close.focus();
    return true;
  }
  function showToast(message) {
    if (typeof document === 'undefined' || !document.body) return;
    if (toastTimer !== undefined) clearTimeout(toastTimer);
    if (!toast) {
      toast = make('div', undefined, 'lg-feedback-toast');
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      toast.setAttribute('aria-atomic', 'true');
      document.body.append(toast);
    }
    const icon = make('span', '✓', 'lg-feedback-toast-icon');
    icon.setAttribute('aria-hidden', 'true');
    const detail = make('span', message);
    const close = make('button', '×', 'lg-feedback-toast-close');
    close.type = 'button';
    close.setAttribute('aria-label', 'Dismiss notification');
    function dismiss() {
      clearTimeout(toastTimer);
      toast?.remove();
      toast = undefined;
      toastTimer = undefined;
    }
    close.addEventListener('click', dismiss);
    toast.replaceChildren(icon, detail, close);
    toastTimer = setTimeout(dismiss, 6000);
  }
  // reveal = true only for an explicit action; automatic checks stay inline.
  function show(element, message, level = 'info', reveal = false) {
    if (!element) return;
    if (!['info', 'success', 'warning', 'error'].includes(level)) level = 'info';
    const urgent = urgentLevel(level);
    element.setAttribute('data-feedback', level);
    element.setAttribute('role', urgent ? 'alert' : 'status');
    element.setAttribute('aria-live', urgent && reveal ? 'assertive' : 'polite');
    element.setAttribute('aria-atomic', 'true');
    element.textContent = message;
    if (!message || !reveal) return;
    if (urgent) {
      element.setAttribute('tabindex', '-1');
      try {
        if (openWarning(element, message, level)) {
          element.setAttribute('aria-live', 'off');
          return;
        }
      } catch {
        /* Keep accessible inline fallback. */
      }
      element.focus({ preventScroll: true });
      element.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    } else if (level === 'success') {
      try {
        showToast(message);
      } catch {
        /* Feedback never changes the action outcome. */
      }
    }
  }
  globalThis.LeetoGitFeedback = Object.freeze({ show });
})();
