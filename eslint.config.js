import js from '@eslint/js';
import prettier from 'eslint-plugin-prettier';
import prettierConfig from 'eslint-config-prettier';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';

import globals from 'globals';

export default [
  {
    ignores: [
      '**/node_modules/**',
      'build/**',
      'dist/**',
      'release/**',
      'coverage-data/**',
      'coverage-reports/**',
      'playwright-report/**',
      'test-results/**',
      'playwright/.cache/**',
    ],
  },
  js.configs.recommended,
  prettierConfig,
  {
    plugins: {
      prettier,
      react,
      'react-hooks': reactHooks,
    },
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
        ...globals.webextensions,
      },
    },
    rules: {
      'prettier/prettier': 'error',
      'no-console': 'off',
      'no-undef': 'error',
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
      'react/react-in-jsx-scope': 'off',
      'react/jsx-filename-extension': ['warn', { extensions: ['.js', '.jsx', '.tsx'] }],
      'react/prop-types': 'off',
    },
    settings: {
      react: {
        version: 'detect',
      },
    },
  },
  {
    files: ['src/js/background.js'],
    languageOptions: {
      globals: {
        importScripts: 'readonly',
        LeetoGitGitHubOperations: 'readonly',
        LeetoGitSyncCoordinator: 'readonly',
        LeetoGitGitHubDispatch: 'readonly',
        LeetoGitRegistry: 'readonly',
        LeetoGitRepositoryHistory: 'readonly',
        LeetoGitRepositorySwitch: 'readonly',
        LeetoGitAuthorizedRepositories: 'readonly',
      },
    },
  },
  {
    files: ['src/js/authorized-repositories.js'],
    languageOptions: {
      globals: {
        LeetoGitRepositorySwitch: 'readonly',
      },
    },
  },
  {
    files: ['src/js/dashboard.js'],
    languageOptions: {
      globals: {
        LeetoGitFeedback: 'readonly',
        LeetoGitPreferences: 'readonly',
        LeetoGitDate: 'readonly',
        LeetoGitRepositoryHistory: 'readonly',
        LeetoGitRegistryView: 'readonly',
      },
    },
  },
  {
    files: ['src/js/device-auth.js'],
    languageOptions: {
      globals: {
        LeetoGitFeedback: 'readonly',
        LeetoGitAuthorizedRepositories: 'readonly',
        LeetoGitRepositorySwitch: 'readonly',
      },
    },
  },
  {
    files: ['src/js/leetcode.js'],
    languageOptions: {
      globals: {
        LeetoGitSyncClient: 'readonly',
      },
    },
  },
  {
    files: ['src/js/popup.js'],
    languageOptions: {
      globals: {
        LeetoGitFeedback: 'readonly',
      },
    },
  },
  {
    files: ['src/js/preferences.js'],
    languageOptions: {
      globals: {
        LeetoGitPreferences: 'readonly',
        LeetoGitFeedback: 'readonly',
      },
    },
  },
];
