import axios from 'axios';
import { API_BASE } from '@/lib/api';
import { clearAuthToken, getAuthToken, sessionSubject } from '@/lib/auth';

import { formatApiErrorDetail } from '@/lib/apiErrors';
import { isLocalPreview } from '@/preview/previewMode';

const LEGACY_ACCOUNT_ROUTES = {
  'get:/account/profile': { method: 'get', url: '/auth/me' },
  'put:/account/update': { method: 'patch', url: '/auth/me' },
  'post:/account/change-password': { method: 'post', url: '/auth/change-password' },
  'delete:/account/delete': { method: 'delete', url: '/auth/me' },
};

export const LOGIN_TIMEOUT_MS = 30000;
const BACKEND_WAKE_TIMEOUT_MS = 10000;
const BACKEND_WAKE_FRESH_MS = 2 * 60 * 1000;
const BACKEND_WAKE_RETRY_DELAY_MS = 1500;

let wakeInFlight = null;
let lastSuccessfulWakeAt = 0;

export function applyLegacyApiCompatibility(config = {}) {
  const key = `${String(config.method || 'get').toLowerCase()}:${String(config.url || '')}`;
  const replacement = LEGACY_ACCOUNT_ROUTES[key];
  if (!replacement) return config;
  return { ...config, method: replacement.method, url: replacement.url };
}

export function applyLoginTimeoutPolicy(config = {}) {
  if (String(config.url || '') !== '/auth/login') return config;
  return { ...config, timeout: LOGIN_TIMEOUT_MS };
}

function parseRequestData(data) {
  if (!data || typeof data === 'object') return data || {};
  if (typeof data !== 'string') return {};
  try {
    return JSON.parse(data) || {};
  } catch {
    return {};
  }
}

export function shouldUseOfflineCache(config = {}) {
  const method = String(config.method || 'get').toLowerCase();
  if (method !== 'get') return false;

  const url = String(config.url || '').split('?')[0];
  if (!url || url === '/auth/me' || url.startsWith('/auth/') || url.startsWith('/admin') || url.startsWith('/rook') || url.startsWith('/privacy/')) {
    return false;
  }

  return true;
}

export function assertExpectedAuthScope(config = {}, currentScope = '') {
  const expectedScope = String(config?.rqkExpectedAuthScope || '');
  if (!expectedScope || expectedScope === currentScope) return config;
  const error = new Error('The signed-in account changed before this request could be sent.');
  error.rqkAuthScopeChanged = true;
  error.config = config;
  throw error;
}

export async function applyCharacterCreationReadinessPolicy(config = {}) {
  const method = String(config.method || 'get').toLowerCase();
  const url = String(config.url || '');
  if (method !== 'post' || url !== '/characters') return config;

  const payload = parseRequestData(config.data);
  if (payload.creation_mode !== 'full' || Number(payload.level || 1) <= 1) return config;

  const { validateHigherLevelCharacterCreation } = await import('@/data/startingLevelRequestValidation');
  const { levelChoices, detailChoices } = config.rqkCreationChoices || {};
  const readiness = validateHigherLevelCharacterCreation({ payload, levelChoices, detailChoices });
  if (readiness.ready) return config;

  const firstBlockers = readiness.blockers.slice(0, 3);
  const remaining = readiness.blockers.length - firstBlockers.length;
  const message = [
    'Complete the required starting-level choices before creating this character.',
    ...firstBlockers,
    remaining > 0 ? `Plus ${remaining} more required choice${remaining === 1 ? '' : 's'}.` : '',
  ].filter(Boolean).join(' ');
  const error = new Error(message);
  error.formattedDetail = message;
  error.rqkValidation = true;
  error.validationBlockers = readiness.blockers;
  throw error;
}

export function wakeBackend({ force = false } = {}) {
  if (isLocalPreview()) return Promise.resolve(false);
  if (typeof fetch !== 'function') return Promise.resolve(false);

  const now = Date.now();
  if (!force && lastSuccessfulWakeAt && now - lastSuccessfulWakeAt < BACKEND_WAKE_FRESH_MS) {
    return Promise.resolve(true);
  }
  if (wakeInFlight) return wakeInFlight;

  wakeInFlight = (async () => {
    const supportsAbort = typeof AbortController !== 'undefined';
    const controller = supportsAbort ? new AbortController() : null;
    const timeoutId = typeof window !== 'undefined'
      ? window.setTimeout(() => controller?.abort(), BACKEND_WAKE_TIMEOUT_MS)
      : null;

    try {
      const response = await fetch(`${API_BASE}/health`, {
        method: 'GET',
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (response.ok) lastSuccessfulWakeAt = Date.now();
      return response.ok;
    } catch {
      return false;
    } finally {
      if (timeoutId !== null && typeof window !== 'undefined') window.clearTimeout(timeoutId);
      wakeInFlight = null;
    }
  })();

  return wakeInFlight;
}

function warmBackend({ retry = false } = {}) {
  wakeBackend().then((ready) => {
    if (!ready && retry && typeof window !== 'undefined') {
      window.setTimeout(() => {
        wakeBackend({ force: true });
      }, BACKEND_WAKE_RETRY_DELAY_MS);
    }
  });
}

function isLoginNetworkFailure(error) {
  return String(error?.config?.url || '') === '/auth/login' && !error?.response;
}

function isRequestTimeout(error) {
  const code = String(error?.code || '').toUpperCase();
  const message = String(error?.message || '').toLowerCase();
  return code === 'ECONNABORTED' || code === 'ETIMEDOUT' || message.includes('timeout');
}

const apiClient = axios.create({
  baseURL: API_BASE,
  timeout: 20000,
});

function assertReadOwner(config, currentScope) {
  if (config?.rqkCacheScope && config.rqkCacheScope !== currentScope) {
    const error = new Error('The signed-in account changed during this read.');
    error.rqkAuthScopeChanged = true;
    throw error;
  }
}

apiClient.interceptors.request.use(async (incomingConfig) => {
  let config = applyLegacyApiCompatibility(incomingConfig);
  config = applyLoginTimeoutPolicy(config);
  config = await applyCharacterCreationReadinessPolicy(config);

  // The isolated preview transport is substantial and is only ever needed on
  // local preview hosts. Keep it out of ordinary/public startup bundles.
  if (isLocalPreview()) {
    const { previewAdapter } = await import('@/preview/previewTransport');
    return { ...config, adapter: previewAdapter };
  }

  // Finish loading the cache helpers before reading the account and its token.
  // A sign-in change during a lazy import must never give the request one
  // account's credentials and another account's cache key.
  const cacheRead = shouldUseOfflineCache(config);
  if (cacheRead || config.rqkExpectedAuthScope) {
    const {
      getOfflineCacheScope, getOfflineDataScope, getOfflineReadScope, stampOfflineCacheScope,
    } = await import('@/offline/offlineApiCache');
    // Durable changes require the permanent ID of the original account.
    // Existing live-only callers can still bind a request to a username.
    if (config.rqkExpectedAuthScope) {
      const permanent = String(config.rqkExpectedAuthScope).startsWith('account:');
      assertExpectedAuthScope(config, permanent ? getOfflineDataScope() : getOfflineCacheScope());
    }
    if (cacheRead) {
      config = stampOfflineCacheScope(config);
      assertReadOwner(config, getOfflineReadScope());
    }
  }
  const token = getAuthToken();
  if ((config.rqkSessionCurrent && !config.rqkSessionCurrent())
      || (config.rqkExpectedAccount !== undefined && (!config.rqkExpectedAccount
          || sessionSubject(token) !== config.rqkExpectedAccount))) {
    const error = new Error('The signed-in account changed before dispatch.');
    error.rqkAuthScopeChanged = true;
    throw error;
  }
  if (token) config.headers.Authorization = `Bearer ${token}`;

  return config;
});

apiClient.interceptors.response.use(
  async (response) => {
    if (isLocalPreview()) return response;

    if (response.config?.rqkExpectedAccount) {
      const token = getAuthToken();
      if (!token || response.config.headers?.Authorization !== 'Bearer ' + token) {
        const error = new Error('The session changed during the account request.');
        error.rqkAuthScopeChanged = true;
        throw error;
      }
    }

    // Guard the caller as well as the cache. A reply that belongs to the
    // previous session must not reach the next account's mounted screen.
    if (shouldUseOfflineCache(response.config)) {
      const { getOfflineReadScope, storeOfflineApiResponse } = await import('@/offline/offlineApiCache');
      assertReadOwner(response.config, getOfflineReadScope());
      storeOfflineApiResponse(response.config, response).catch(() => {});
    }
    return response;
  },
  async (error) => {
    if (error?.rqkAuthScopeChanged) throw error;
    if (error?.response?.data?.detail) {
      error.formattedDetail = formatApiErrorDetail(error.response.data.detail);
    } else if (isLoginNetworkFailure(error)) {
      error.formattedDetail = isRequestTimeout(error)
        ? 'The server is taking longer than expected to respond. It may still be waking up. Please try signing in again in a moment.'
        : 'Could not reach the Rookie Quest Keeper server. Check your connection and try signing in again.';
    }

    // AppRoutes already preserves sign-in on a failed validity check.
    // /auth/me also handles profile edits and deletion. Never synthesize
    // a successful response on a network failure.

    // GET-only offline fallback. Mutations still fail normally: they will not
    // be queued until the dedicated sync/conflict layer is implemented. Import
    // the IndexedDB transport only if this request can actually use it.
    if (!error?.response && error?.config && shouldUseOfflineCache(error.config)) {
      const { getOfflineReadScope, readOfflineApiResponse } = await import('@/offline/offlineApiCache');
      const cached = await readOfflineApiResponse(error.config).catch(() => null);
      assertReadOwner(error.config, getOfflineReadScope());
      if (cached) {
        try {
          window.dispatchEvent(new CustomEvent('rqk:offline-cache-hit', {
            detail: { url: error.config.url, savedAt: cached.rqkOfflineSavedAt },
          }));
        } catch {}
        return cached;
      }
    }

    // A wrong current password rejects the change without revoking the
    // existing session. An expired session on this same route still signs out.
    const incorrectPassword = error.config?.url === '/auth/change-password'
      && error.response?.data?.detail === 'Current password is incorrect';
    if (error?.response?.status === 401 && !incorrectPassword) {
      const authorization = error.config?.headers?.Authorization;
      const currentToken = getAuthToken();
      // Failed sign-in and late requests from an old account must not clear a
      // newer session. clearAuthToken also notifies the mounted route gate.
      if (currentToken && authorization === `Bearer ${currentToken}`) clearAuthToken();
    }
    return Promise.reject(error);
  }
);

// Free/sleeping hosts can take longer than an ordinary API request to wake.
// Start the wake-up while the user is still reading the landing/auth UI, then
// re-check when a phone or browser returns to the app after being idle. Calls
// are deduplicated and fresh successful wakes are reused so this stays cheap.
if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'test') {
  window.setTimeout(() => {
    warmBackend({ retry: true });
  }, 0);

  window.addEventListener('focus', () => {
    warmBackend();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') warmBackend();
  });
}

export default apiClient;
