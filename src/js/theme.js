(() => {
  const root = document.documentElement;
  const button = document.querySelector('[data-theme-toggle]');
  const key = 'leetogit_theme';
  const preferred = () => (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  function apply(value) {
    const theme = value === 'light' || value === 'dark' ? value : preferred();
    root.dataset.theme = theme;
    if (button) {
      const label = theme === 'dark' ? 'Switch to light appearance' : 'Switch to dark appearance';
      button.setAttribute('aria-label', label);
      button.title = label;
    }
  }
  apply(preferred());
  chrome.storage.local.get(key, data => {
    if (!chrome.runtime.lastError) apply(data[key]);
  });
  button?.addEventListener('click', () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    apply(next);
    chrome.storage.local.set({ [key]: next }, () => {
      if (chrome.runtime.lastError) console.warn('Could not save appearance preference');
    });
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[key]) apply(changes[key].newValue);
  });
})();

// Shared reduced motion preference
(() => {
  const key = 'leetogit_reduce_motion';

  function apply(value) {
    document.documentElement.classList.toggle('reduce-motion', value === true);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[key]) {
      apply(changes[key].newValue);
    }
  });

  chrome.storage.local.get(key, data => {
    if (!chrome.runtime.lastError) {
      apply(data[key]);
    }
  });
})();
