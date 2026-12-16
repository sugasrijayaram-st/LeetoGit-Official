import { test, expect } from './fixtures/connected.js';

const preferences = [
  {
    name: 'Difficulty folder',
    section: 'difficulty',
    checkbox: 'use-difficulty-folder',
    key: 'useDifficultyFolder',
  },
  {
    name: 'Language folder',
    section: 'language',
    checkbox: 'use-language-folder',
    key: 'useLanguageFolder',
  },
  {
    name: 'Timestamped filename',
    section: 'timestamp',
    checkbox: 'use-timestamp-filename',
    key: 'useTimestampFilename',
  },
  {
    name: 'Solution post',
    section: 'solution-post',
    checkbox: 'auto-commit-solution-post',
    key: 'autoCommitSolutionPost',
  },
];

for (const preference of preferences) {
  test(`${preference.name} preference persists`, async ({ connectedPopup }) => {
    const { popup } = connectedPopup;

    await popup.evaluate(async key => {
      await chrome.storage.local.set({ [key]: false });
    }, preference.key);

    const section = popup.locator(`#collapsible-${preference.section}-icon`);

    const checkbox = popup.locator(`#${preference.checkbox}`);

    await popup.locator('#quick-preferences summary').click();
    await section.click();

    await expect(checkbox).not.toBeChecked();

    await checkbox.check();

    await expect
      .poll(async () =>
        popup.evaluate(async key => {
          const data = await chrome.storage.local.get(key);
          return data[key];
        }, preference.key),
      )
      .toBe(true);

    await popup.reload();

    await expect(popup.locator('#commit_mode')).toBeVisible();

    await popup.locator('#quick-preferences summary').click();
    await section.click();

    await expect(checkbox).toBeChecked();
  });
}

test('custom commit message persists', async ({ connectedPopup }) => {
  const { popup } = connectedPopup;
  const message = 'Solve {problemName} using {language}';

  await popup.locator('#quick-preferences summary').click();
  await popup.locator('#collapsible-commit-message-icon').click();

  await popup.locator('#custom-commit-msg').fill(message);

  await popup.locator('#msg-save-btn').click();

  await expect(popup.locator('#success-message')).toBeVisible();

  await expect
    .poll(async () =>
      popup.evaluate(async () => {
        const data = await chrome.storage.local.get('custom_commit_message');

        return data.custom_commit_message;
      }),
    )
    .toBe(message);

  await popup.reload();

  await expect(popup.locator('#commit_mode')).toBeVisible();

  await popup.locator('#quick-preferences summary').click();
  await popup.locator('#collapsible-commit-message-icon').click();

  await expect(popup.locator('#custom-commit-msg')).toHaveValue(message);
});

test('appearance preference persists after reload', async ({ popup }) => {
  await popup.evaluate(async () => {
    await chrome.storage.local.set({
      leetogit_theme: 'dark',
    });
  });

  await expect(popup.locator('html')).toHaveAttribute('data-theme', 'dark');

  await popup.locator('[data-theme-toggle]').click();

  await expect(popup.locator('html')).toHaveAttribute('data-theme', 'light');

  await expect
    .poll(async () =>
      popup.evaluate(async () => {
        const data = await chrome.storage.local.get('leetogit_theme');
        return data.leetogit_theme;
      }),
    )
    .toBe('light');

  await popup.reload();

  await expect(popup.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('automatic synchronization preference is shared', async ({
  connectedPopup,
  context,
  extensionId,
}) => {
  const { popup } = connectedPopup;
  const page = await context.newPage();

  await page.goto(`chrome-extension://${extensionId}/src/html/dashboard.html#settings`);

  await popup.locator('#quick-preferences summary').click();

  const popupToggle = popup.locator('#sync-enabled');

  const workspaceToggle = page.getByRole('checkbox', {
    name: 'Automatic synchronization',
    exact: true,
  });

  await expect(popupToggle).toBeChecked();
  await expect(workspaceToggle).toBeChecked();

  await popupToggle.uncheck();

  await expect(workspaceToggle).not.toBeChecked();

  await expect(popup.locator('#sync-preference-status')).toContainText('paused');

  await workspaceToggle.check();

  await expect(popupToggle).toBeChecked();

  await expect(popup.locator('#sync-preference-status')).toContainText('active');

  await popupToggle.uncheck();

  popup.once('dialog', dialog => dialog.accept());

  await popup.locator('#reset-preferences').click();

  await expect(popupToggle).toBeChecked();
  await expect(workspaceToggle).toBeChecked();
});
