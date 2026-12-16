/* LeetoGit - GitHub Device Authentication */

// eslint-disable-next-line no-unused-vars
const oAuth2 = (() => {
  return {
    begin() {
      const url = chrome.runtime.getURL('src/html/device-auth.html');

      chrome.tabs.create({
        url: url,
        active: true,
      });
    },
  };
})();
