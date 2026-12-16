/* Background-only GitHub credential lifecycle. */
(() => {
  'use strict';

  const storageKey = 'leetogit_credentials_v1';
  const refreshUrl = 'https://github.com/login/oauth/access_token';
  const accessTokenMarginMs = 5 * 60 * 1000;
  const maxTokenLength = 8192;
  const legacyTokenKeys = [
    'leethub_token',
    'leetogit_token_expires_at',
    'leethub_refresh_token',
    'leetogit_refresh_token',
    'leetogit_refresh_token_expires_at',
  ];
  const stateNames = new Set(['ready', 'refreshing', 'uncertain', 'reauth_required', 'cooldown']);

  function failure(code, message) {
    const error = Error(message);
    error.code = code;
    return error;
  }

  function validSeconds(value) {
    return Number.isSafeInteger(value) && value > 0 && value <= Number.MAX_SAFE_INTEGER / 1000;
  }

  function expiry(now, seconds) {
    const value = now + seconds * 1000;
    if (!Number.isSafeInteger(value) || value <= now) {
      throw failure('GITHUB_TOKEN_RESPONSE_INVALID', 'GitHub returned invalid token expiry data.');
    }
    return value;
  }

  function rateLimited(response, body) {
    const remaining = response.headers?.get?.('x-ratelimit-remaining');
    return (
      response.status === 429 ||
      body?.error === 'temporarily_unavailable' ||
      body?.error === 'rate_limit_exceeded' ||
      (response.status === 403 &&
        (Boolean(response.headers?.get?.('retry-after')) || remaining === '0'))
    );
  }

  function retryDelayMs(response, now) {
    const retryAfter = response.headers?.get?.('retry-after');
    if (retryAfter && /^\d+$/.test(retryAfter)) return Number(retryAfter) * 1000;
    if (retryAfter) {
      const retryAt = Date.parse(retryAfter);
      if (Number.isFinite(retryAt) && retryAt > now) return retryAt - now;
    }
    const reset = Number(response.headers?.get?.('x-ratelimit-reset'));
    if (Number.isFinite(reset) && reset * 1000 > now) return reset * 1000 - now;
    return 60_000;
  }

  function validRecord(record) {
    return (
      record !== null &&
      typeof record === 'object' &&
      !Array.isArray(record) &&
      record.schemaVersion === 1 &&
      typeof record.accessToken === 'string' &&
      record.accessToken.length > 0 &&
      record.accessToken.length <= maxTokenLength &&
      (record.accessTokenExpiresAt === null ||
        (Number.isSafeInteger(record.accessTokenExpiresAt) && record.accessTokenExpiresAt > 0)) &&
      (record.refreshToken === null ||
        (typeof record.refreshToken === 'string' &&
          record.refreshToken.length > 0 &&
          record.refreshToken.length <= maxTokenLength)) &&
      (record.refreshTokenExpiresAt === null ||
        (Number.isSafeInteger(record.refreshTokenExpiresAt) && record.refreshTokenExpiresAt > 0)) &&
      (record.refreshToken !== null || record.refreshTokenExpiresAt === null) &&
      (record.accountLogin === null ||
        (typeof record.accountLogin === 'string' && record.accountLogin.length > 0)) &&
      (record.accountId === null ||
        (Number.isSafeInteger(record.accountId) && record.accountId > 0)) &&
      typeof record.connectionGeneration === 'string' &&
      record.connectionGeneration.length > 0 &&
      typeof record.accountGeneration === 'string' &&
      record.accountGeneration.length > 0 &&
      typeof record.credentialRevision === 'string' &&
      record.credentialRevision.length > 0 &&
      record.tokenType === 'bearer' &&
      (record.refreshToken === null
        ? record.refreshTokenExpiresAt === null
        : Number.isSafeInteger(record.refreshTokenExpiresAt) && record.refreshTokenExpiresAt > 0) &&
      stateNames.has(record.renewalState) &&
      Number.isSafeInteger(record.updatedAt)
    );
  }

  function recordFromResponse(
    response,
    {
      accountLogin,
      accountId,
      connectionGeneration,
      accountGeneration = connectionGeneration,
      now,
      uuid,
      requireRefresh = false,
    },
  ) {
    if (
      !response ||
      typeof response.access_token !== 'string' ||
      !response.access_token ||
      response.access_token.length > maxTokenLength ||
      typeof response.token_type !== 'string' ||
      response.token_type.toLowerCase() !== 'bearer' ||
      typeof accountLogin !== 'string' ||
      !accountLogin ||
      !Number.isSafeInteger(accountId) ||
      accountId <= 0 ||
      typeof connectionGeneration !== 'string' ||
      !connectionGeneration ||
      typeof accountGeneration !== 'string' ||
      !accountGeneration
    ) {
      throw failure(
        'GITHUB_TOKEN_RESPONSE_INVALID',
        'GitHub returned invalid authentication data.',
      );
    }

    const hasAccessExpiry = Object.hasOwn(response, 'expires_in');
    const hasRefreshToken = Object.hasOwn(response, 'refresh_token');
    const hasRefreshExpiry = Object.hasOwn(response, 'refresh_token_expires_in');

    if (
      (hasAccessExpiry && !validSeconds(response.expires_in)) ||
      (hasRefreshExpiry && !validSeconds(response.refresh_token_expires_in)) ||
      (hasRefreshToken &&
        (typeof response.refresh_token !== 'string' ||
          !response.refresh_token ||
          response.refresh_token.length > maxTokenLength)) ||
      hasRefreshToken !== hasRefreshExpiry ||
      (!hasAccessExpiry && (hasRefreshToken || hasRefreshExpiry)) ||
      (requireRefresh && (!hasAccessExpiry || !hasRefreshToken || !hasRefreshExpiry))
    ) {
      throw failure('GITHUB_TOKEN_RESPONSE_INVALID', 'GitHub returned invalid token expiry data.');
    }

    const currentTime = now();
    return {
      schemaVersion: 1,
      accountLogin,
      accountId,
      connectionGeneration,
      accountGeneration,
      credentialRevision: uuid(),
      accessToken: response.access_token,
      accessTokenExpiresAt: hasAccessExpiry ? expiry(currentTime, response.expires_in) : null,
      refreshToken: hasRefreshToken ? response.refresh_token : null,
      refreshTokenExpiresAt: hasRefreshToken
        ? expiry(currentTime, response.refresh_token_expires_in)
        : null,
      tokenType: 'bearer',
      renewalState: 'ready',
      updatedAt: currentTime,
    };
  }

  function create({
    storage,
    request = globalThis.fetch,
    accessRestrictionReady = Promise.resolve(false),
    clientId,
    now = Date.now,
    uuid = () => crypto.randomUUID(),
  }) {
    let readyPromise;
    let refreshFlight = null;
    let writeQueue = Promise.resolve();

    function serialize(task) {
      const result = writeQueue.then(task);
      writeQueue = result.catch(() => {});
      return result;
    }

    async function removeLegacyCredentials() {
      await storage.remove(legacyTokenKeys);
    }

    async function initialize() {
      let accessRestricted = false;
      try {
        accessRestricted = await accessRestrictionReady;
      } catch {
        accessRestricted = false;
      }

      if (accessRestricted !== true) {
        try {
          await storage.remove([storageKey, ...legacyTokenKeys]);
        } catch {
          throw failure(
            'GITHUB_CREDENTIAL_STORAGE_UNAVAILABLE',
            'Secure credential storage is unavailable. Update Chrome or Edge before reconnecting.',
          );
        }
        throw failure(
          'GITHUB_CREDENTIAL_STORAGE_UNAVAILABLE',
          'Secure credential storage is unavailable. Update Chrome or Edge before reconnecting.',
        );
      }

      return serialize(async () => {
        const state = await storage.get([
          storageKey,
          ...legacyTokenKeys,
          'leethub_username',
          'leethub_user_id',
          'leetogit_auth_attempt',
        ]);
        let record = state[storageKey];

        if (record !== undefined && record !== null) {
          if (!validRecord(record)) {
            await storage.remove([storageKey, ...legacyTokenKeys]);
            throw failure(
              'GITHUB_CREDENTIALS_INVALID',
              'Saved GitHub credentials could not be verified. Reconnect GitHub.',
            );
          }

          if (record.renewalState === 'refreshing') {
            record = {
              ...record,
              renewalState: 'uncertain',
              refreshAttemptId: null,
              refreshStartedAt: null,
              updatedAt: now(),
            };
            await storage.set({ [storageKey]: record });
          }

          if (state.leetogit_auth_attempt !== record.connectionGeneration) {
            await storage.set({ leetogit_auth_attempt: record.connectionGeneration });
          }

          await removeLegacyCredentials();
          return record;
        }

        if (typeof state.leethub_token !== 'string' || !state.leethub_token) {
          await removeLegacyCredentials();
          return null;
        }

        const hasLegacyExpiry = state.leetogit_token_expires_at != null;
        const legacyExpiry = state.leetogit_token_expires_at;
        const candidateRefreshToken =
          state.leethub_refresh_token ?? state.leetogit_refresh_token ?? null;
        const refreshExpiry = state.leetogit_refresh_token_expires_at ?? null;
        const malformedExpiry =
          (hasLegacyExpiry && (!Number.isSafeInteger(legacyExpiry) || legacyExpiry <= 0)) ||
          (candidateRefreshToken !== null &&
            (typeof candidateRefreshToken !== 'string' ||
              !candidateRefreshToken ||
              !Number.isSafeInteger(refreshExpiry) ||
              refreshExpiry <= 0));
        const refreshToken = malformedExpiry ? null : candidateRefreshToken;
        const migratedGeneration =
          typeof state.leetogit_auth_attempt === 'string' && state.leetogit_auth_attempt
            ? state.leetogit_auth_attempt
            : uuid();

        const migratedRecord = {
          schemaVersion: 1,
          accountLogin:
            typeof state.leethub_username === 'string' && state.leethub_username
              ? state.leethub_username
              : null,
          accountId:
            Number.isSafeInteger(state.leethub_user_id) && state.leethub_user_id > 0
              ? state.leethub_user_id
              : null,
          connectionGeneration: migratedGeneration,
          accountGeneration: migratedGeneration,
          credentialRevision: uuid(),
          accessToken: state.leethub_token,
          accessTokenExpiresAt:
            hasLegacyExpiry && Number.isSafeInteger(legacyExpiry) && legacyExpiry > 0
              ? legacyExpiry
              : null,
          refreshToken,
          refreshTokenExpiresAt: refreshToken === null ? null : refreshExpiry,
          tokenType: 'bearer',
          renewalState:
            malformedExpiry || (hasLegacyExpiry && legacyExpiry <= now())
              ? 'reauth_required'
              : 'ready',
          updatedAt: now(),
          legacy: true,
        };

        if (!validRecord(migratedRecord)) {
          await storage.remove([storageKey, ...legacyTokenKeys]);
          throw failure(
            'GITHUB_CREDENTIALS_INVALID',
            'Saved GitHub credentials could not be migrated safely. Reconnect GitHub.',
          );
        }

        await storage.set({
          [storageKey]: migratedRecord,
          leetogit_auth_attempt: migratedRecord.connectionGeneration,
        });
        await removeLegacyCredentials();
        return migratedRecord;
      });
    }

    async function ensureReady() {
      readyPromise ||= initialize();
      await readyPromise;
    }

    async function readRecord() {
      await ensureReady();
      let result = await storage.get([storageKey, 'leethub_token']);
      if (
        (result[storageKey] === undefined || result[storageKey] === null) &&
        typeof result.leethub_token === 'string' &&
        result.leethub_token
      ) {
        readyPromise = null;
        await ensureReady();
        result = await storage.get(storageKey);
      }
      const record = result[storageKey];
      return validRecord(record) ? record : null;
    }

    function identity(record) {
      if (!record) {
        return {
          connected: false,
          status: 'disconnected',
          accountLogin: null,
          accountId: null,
          connectionGeneration: null,
          accessTokenExpiresAt: null,
          refreshTokenExpiresAt: null,
          canRefresh: false,
        };
      }
      const accessExpired =
        record.accessTokenExpiresAt !== null && record.accessTokenExpiresAt <= now();
      const refreshExpired =
        record.refreshTokenExpiresAt !== null && record.refreshTokenExpiresAt <= now();
      const status =
        record.renewalState === 'reauth_required' ||
        record.renewalState === 'uncertain' ||
        (accessExpired &&
          (!record.refreshToken || refreshExpired || record.renewalState === 'cooldown'))
          ? 'reconnect_required'
          : record.renewalState === 'cooldown' || record.renewalState === 'refreshing'
            ? 'temporarily_unavailable'
            : 'connected';
      return {
        connected: true,
        status,
        accountLogin: record.accountLogin,
        accountId: record.accountId,
        connectionGeneration: record.connectionGeneration,
        accessTokenExpiresAt: record.accessTokenExpiresAt,
        refreshTokenExpiresAt: record.refreshTokenExpiresAt,
        canRefresh:
          Boolean(record.refreshToken) &&
          (record.refreshTokenExpiresAt === null || record.refreshTokenExpiresAt > now()) &&
          !['uncertain', 'reauth_required'].includes(record.renewalState),
      };
    }

    function reconnectError() {
      return failure(
        'GITHUB_RECONNECT_REQUIRED',
        'GitHub authorization must be renewed. Reconnect GitHub to continue.',
      );
    }

    function sameCredential(current, original) {
      return (
        validRecord(current) &&
        current.accountGeneration === original.accountGeneration &&
        current.credentialRevision === original.credentialRevision
      );
    }

    async function updateRenewalState(original, attemptId, renewalState, extra = {}) {
      return serialize(async () => {
        const current = (await storage.get(storageKey))[storageKey];
        if (
          !sameCredential(current, original) ||
          current.refreshAttemptId !== attemptId ||
          current.renewalState !== 'refreshing'
        ) {
          throw failure('GITHUB_CONNECTION_CHANGED', 'GitHub connection changed during renewal.');
        }
        const updated = {
          ...current,
          ...extra,
          renewalState,
          refreshAttemptId: null,
          refreshStartedAt: null,
          updatedAt: now(),
        };
        await storage.set({ [storageKey]: updated });
        return updated;
      });
    }

    function rotate(original) {
      if (refreshFlight) return refreshFlight;
      const flight = rotateOnce(original);
      refreshFlight = flight;
      return flight.finally(() => {
        if (refreshFlight === flight) refreshFlight = null;
      });
    }

    async function rotateOnce(original) {
      const attemptId = uuid();
      const refreshing = await serialize(async () => {
        const current = (await storage.get(storageKey))[storageKey];
        if (!sameCredential(current, original)) {
          throw failure('GITHUB_CONNECTION_CHANGED', 'GitHub connection changed during renewal.');
        }
        if (current.renewalState === 'uncertain' || current.renewalState === 'reauth_required') {
          throw reconnectError();
        }
        if (
          !current.refreshToken ||
          (current.refreshTokenExpiresAt !== null && current.refreshTokenExpiresAt <= now())
        ) {
          throw reconnectError();
        }
        const updated = {
          ...current,
          renewalState: 'refreshing',
          refreshAttemptId: attemptId,
          refreshStartedAt: now(),
          updatedAt: now(),
        };
        await storage.set({ [storageKey]: updated });
        return updated;
      });

      const markUncertain = async () => {
        try {
          await updateRenewalState(original, attemptId, 'uncertain', {
            lastErrorCode: 'refresh_outcome_unknown',
          });
        } catch {
          // A persisted "refreshing" marker is treated as uncertain on next startup.
        }
      };

      let response;
      let body;
      try {
        response = await request(refreshUrl, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            client_id: clientId,
            grant_type: 'refresh_token',
            refresh_token: refreshing.refreshToken,
          }),
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
          signal: AbortSignal.timeout(20_000),
        });
        body = await response.json();
      } catch {
        await markUncertain();
        throw failure(
          'GITHUB_RENEWAL_UNCERTAIN',
          'GitHub renewal could not be confirmed. Reconnect GitHub before retrying.',
        );
      }

      if (body?.error) {
        if (body.error === 'invalid_grant' || body.error === 'incorrect_client_credentials') {
          await updateRenewalState(original, attemptId, 'reauth_required', {
            lastErrorCode: body.error,
          });
          throw failure(
            body.error === 'invalid_grant'
              ? 'GITHUB_RECONNECT_REQUIRED'
              : 'GITHUB_RENEWAL_CONFIGURATION',
            body.error === 'invalid_grant'
              ? 'GitHub refresh authorization expired or was revoked. Reconnect GitHub.'
              : 'GitHub token renewal is not configured correctly. Contact the LeetoGit maintainer.',
          );
        }

        if (rateLimited(response, body)) {
          await updateRenewalState(original, attemptId, 'cooldown', {
            retryAt: now() + retryDelayMs(response, now()),
            lastErrorCode: body.error,
          });
          throw failure(
            'GITHUB_RENEWAL_TEMPORARY',
            'GitHub is temporarily limiting token renewal. Retry after a short wait.',
          );
        }

        await updateRenewalState(original, attemptId, 'reauth_required', {
          lastErrorCode: 'refresh_rejected',
        });
        throw failure(
          'GITHUB_RECONNECT_REQUIRED',
          'GitHub could not renew authorization. Reconnect GitHub to continue.',
        );
      }

      if (!response.ok) {
        if (rateLimited(response, body)) {
          await updateRenewalState(original, attemptId, 'cooldown', {
            retryAt: now() + retryDelayMs(response, now()),
            lastErrorCode: 'rate_limited',
          });
          throw failure(
            'GITHUB_RENEWAL_TEMPORARY',
            'GitHub is temporarily limiting token renewal. Retry after a short wait.',
          );
        }
        if (response.status === 403) {
          await updateRenewalState(original, attemptId, 'cooldown', {
            retryAt: now() + retryDelayMs(response, now()),
            lastErrorCode: 'renewal_forbidden',
          });
          throw failure(
            'GITHUB_RENEWAL_TEMPORARY',
            'GitHub denied token renewal. Verify GitHub App settings and retry.',
          );
        }
        if (response.status >= 500) await markUncertain();
        else await updateRenewalState(original, attemptId, 'reauth_required');
        throw failure(
          response.status >= 500 ? 'GITHUB_RENEWAL_UNCERTAIN' : 'GITHUB_RECONNECT_REQUIRED',
          response.status >= 500
            ? 'GitHub renewal could not be confirmed. Reconnect GitHub before retrying.'
            : 'GitHub could not renew authorization. Reconnect GitHub to continue.',
        );
      }

      let nextRecord;
      try {
        nextRecord = recordFromResponse(body, {
          accountLogin: refreshing.accountLogin,
          accountId: refreshing.accountId,
          connectionGeneration: refreshing.connectionGeneration,
          accountGeneration: refreshing.accountGeneration,
          now,
          uuid,
          requireRefresh: true,
        });
      } catch {
        await markUncertain();
        throw failure(
          'GITHUB_RENEWAL_UNCERTAIN',
          'GitHub returned an incomplete renewal response. Reconnect GitHub before retrying.',
        );
      }

      nextRecord.legacy = false;
      try {
        return await serialize(async () => {
          const current = (await storage.get(storageKey))[storageKey];
          if (
            !sameCredential(current, original) ||
            current.refreshAttemptId !== attemptId ||
            current.renewalState !== 'refreshing'
          ) {
            throw failure('GITHUB_CONNECTION_CHANGED', 'GitHub connection changed during renewal.');
          }
          const updated = {
            ...nextRecord,
            accountLogin: current.accountLogin,
            accountId: current.accountId,
            connectionGeneration: current.connectionGeneration,
            accountGeneration: current.accountGeneration,
          };
          await storage.set({ [storageKey]: updated });
          return updated;
        });
      } catch (error) {
        let current;
        try {
          current = (await storage.get(storageKey))[storageKey];
        } catch {
          current = null;
        }
        if (validRecord(current) && current.credentialRevision === nextRecord.credentialRevision) {
          return current;
        }
        await markUncertain();
        if (error?.code === 'GITHUB_CONNECTION_CHANGED') throw error;
        throw failure(
          'GITHUB_CREDENTIAL_STORAGE_FAILURE',
          'Renewed GitHub credentials could not be saved safely. Reconnect GitHub before retrying.',
        );
      }
    }

    async function tokenRecord({
      expectedConnectionGeneration,
      minValidityMs = accessTokenMarginMs,
      forceRefresh = false,
      usedCredentialRevision,
    } = {}) {
      let record = await readRecord();
      if (!record) throw reconnectError();
      if (
        expectedConnectionGeneration &&
        record.connectionGeneration !== expectedConnectionGeneration
      ) {
        throw failure('GITHUB_CONNECTION_CHANGED', 'GitHub account changed. Retry the operation.');
      }
      if (
        forceRefresh &&
        usedCredentialRevision &&
        record.credentialRevision !== usedCredentialRevision
      ) {
        return record;
      }

      const isUnexpired =
        record.accessTokenExpiresAt === null || record.accessTokenExpiresAt > now();
      const refreshUsable =
        Boolean(record.refreshToken) &&
        (record.refreshTokenExpiresAt === null || record.refreshTokenExpiresAt > now()) &&
        !['uncertain', 'reauth_required'].includes(record.renewalState);

      if (forceRefresh) {
        if (!refreshUsable) {
          if (isUnexpired) return record;
          throw reconnectError();
        }
        const renewed = await rotate(record);
        if (
          expectedConnectionGeneration &&
          renewed.connectionGeneration !== expectedConnectionGeneration
        ) {
          throw failure(
            'GITHUB_CONNECTION_CHANGED',
            'GitHub account changed. Retry the operation.',
          );
        }
        return renewed;
      }

      if (
        record.accessTokenExpiresAt === null ||
        record.accessTokenExpiresAt > now() + minValidityMs ||
        !refreshUsable
      ) {
        if (isUnexpired) return record;
        if (record.renewalState === 'cooldown' && record.retryAt > now()) {
          throw failure(
            'GITHUB_RENEWAL_TEMPORARY',
            'GitHub token renewal is temporarily unavailable. Retry after a short wait.',
          );
        }
        throw reconnectError();
      }

      if (record.renewalState === 'cooldown' && record.retryAt > now()) {
        if (isUnexpired) return record;
        throw failure(
          'GITHUB_RENEWAL_TEMPORARY',
          'GitHub token renewal is temporarily unavailable. Retry after a short wait.',
        );
      }

      try {
        const renewed = await rotate(record);
        if (
          expectedConnectionGeneration &&
          renewed.connectionGeneration !== expectedConnectionGeneration
        ) {
          throw failure(
            'GITHUB_CONNECTION_CHANGED',
            'GitHub account changed. Retry the operation.',
          );
        }
        return renewed;
      } catch (error) {
        const latest = await readRecord();
        if (
          validRecord(latest) &&
          latest.connectionGeneration === record.connectionGeneration &&
          (latest.accessTokenExpiresAt === null || latest.accessTokenExpiresAt > now())
        ) {
          return latest;
        }
        throw error;
      }
    }

    async function authorizedFetch(url, options = {}, expectedConnectionGeneration) {
      let parsed;
      try {
        parsed = new URL(url);
      } catch {
        throw Error('GitHub API request is invalid.');
      }
      if (parsed.origin !== 'https://api.github.com') {
        throw Error('GitHub API request is not permitted.');
      }

      const first = await tokenRecord({ expectedConnectionGeneration });
      async function send(record) {
        const headers = new Headers(options.headers || {});
        headers.set('Authorization', `Bearer ${record.accessToken}`);
        return request(url, {
          ...options,
          headers,
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
        });
      }

      const response = await send(first);
      if (response.status !== 401) return response;

      const renewed = await tokenRecord({
        expectedConnectionGeneration,
        forceRefresh: true,
        usedCredentialRevision: first.credentialRevision,
      });
      if (renewed.credentialRevision === first.credentialRevision) return response;
      return send(renewed);
    }

    async function saveAuthentication({
      response,
      accountLogin,
      accountId,
      connectionGeneration,
      connectionState,
    }) {
      await ensureReady();
      if (
        !connectionState ||
        Object.keys(connectionState).some(key =>
          ['leethub_token', 'leethub_refresh_token', 'leetogit_refresh_token'].includes(key),
        )
      ) {
        throw failure(
          'GITHUB_CREDENTIAL_STORAGE_FAILURE',
          'GitHub credentials could not be stored safely. Retry authorization.',
        );
      }
      const record = recordFromResponse(response, {
        accountLogin,
        accountId,
        connectionGeneration,
        now,
        uuid,
        requireRefresh: true,
      });
      try {
        await serialize(async () => {
          await storage.set({ ...connectionState, [storageKey]: record });
          await removeLegacyCredentials();
        });
      } catch {
        throw failure(
          'GITHUB_CREDENTIAL_STORAGE_FAILURE',
          'GitHub credentials could not be stored safely. Retry authorization.',
        );
      }
      return identity(record);
    }

    async function changeConnection(generation, connectionState) {
      await ensureReady();
      if (
        typeof generation !== 'string' ||
        !generation ||
        !connectionState ||
        Object.keys(connectionState).some(key =>
          ['leethub_token', 'leethub_refresh_token', 'leetogit_refresh_token'].includes(key),
        )
      ) {
        throw failure(
          'GITHUB_CREDENTIAL_STORAGE_FAILURE',
          'The GitHub connection could not be updated safely.',
        );
      }
      try {
        return await serialize(async () => {
          const current = (await storage.get(storageKey))[storageKey];
          if (!validRecord(current)) throw reconnectError();
          const updated = {
            ...current,
            connectionGeneration: generation,
            updatedAt: now(),
          };
          await storage.set({
            ...connectionState,
            leetogit_auth_attempt: generation,
            [storageKey]: updated,
          });
          return identity(updated);
        });
      } catch {
        throw failure(
          'GITHUB_CREDENTIAL_STORAGE_FAILURE',
          'The GitHub connection could not be updated safely.',
        );
      }
    }

    async function updateAccountIdentity(accountLogin, accountId, expectedGeneration) {
      await ensureReady();
      if (
        typeof accountLogin !== 'string' ||
        !accountLogin ||
        !Number.isSafeInteger(accountId) ||
        accountId <= 0 ||
        typeof expectedGeneration !== 'string'
      ) {
        throw failure('GITHUB_ACCOUNT_INVALID', 'GitHub account identity could not be verified.');
      }
      return serialize(async () => {
        const current = (await storage.get(storageKey))[storageKey];
        if (!validRecord(current) || current.connectionGeneration !== expectedGeneration) {
          throw failure(
            'GITHUB_CONNECTION_CHANGED',
            'GitHub connection changed during verification.',
          );
        }
        const updated = {
          ...current,
          accountLogin,
          accountId,
          updatedAt: now(),
        };
        await storage.set({ [storageKey]: updated });
        return identity(updated);
      });
    }

    async function disconnect(connectionState) {
      await ensureReady();
      try {
        await serialize(async () => {
          await storage.set({ ...connectionState, [storageKey]: null });
          await storage.remove([storageKey, ...legacyTokenKeys]);
        });
      } catch {
        throw failure(
          'GITHUB_CREDENTIAL_STORAGE_FAILURE',
          'GitHub credentials could not be cleared safely. Retry disconnecting.',
        );
      }
      return identity(null);
    }

    return Object.freeze({
      ready: async () => {
        await ensureReady();
        await readRecord();
      },
      getIdentity: async () => identity(await readRecord()),
      getAccessToken: async options => {
        const record = await tokenRecord(options);
        return {
          accessToken: record.accessToken,
          credentialRevision: record.credentialRevision,
          connectionGeneration: record.connectionGeneration,
        };
      },
      authorizedFetch,
      saveAuthentication,
      changeConnection,
      updateAccountIdentity,
      disconnect,
    });
  }

  globalThis.LeetoGitCredentialManager = Object.freeze({
    create,
    recordFromResponse,
    storageKey,
    accessTokenMarginMs,
  });
})();
