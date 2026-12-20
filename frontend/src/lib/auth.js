import { isLocalPreview, PREVIEW_TOKEN } from '@/preview/previewMode';
import { accountFromToken, purgeDisplayCache } from '@/lib/liveDisplayScope';

export const AUTH_TOKEN_KEY = 'dm_token';
export const AUTH_USERNAME_KEY = 'dm_username';

const LEGACY_TOKEN_KEYS = ['token', 'auth_token'];

// Some browsers deny access to site storage entirely. Keep the current tab
// usable rather than crashing the public sign-in route. These in-memory values
// deliberately do not persist after a reload.
let inMemoryAuthToken = null;
let inMemoryAuthUsername = null;

function safeRead(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function safeWrite(key, value) {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}
function safeRemove(key) {
  try { localStorage.removeItem(key); } catch {}
}

export function getStoredAuthUsername() {
  return safeRead(AUTH_USERNAME_KEY) || inMemoryAuthUsername || '';
}

export function setStoredAuthUsername(username) {
  const value = String(username || '');
  inMemoryAuthUsername = safeWrite(AUTH_USERNAME_KEY, value) ? null : value;
}


function notifyAuthScopeChanged() {
  try { window.dispatchEvent(new CustomEvent('rqk:auth-scope-changed')); } catch {}
}

function decodeJwtPayload(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || !parts[1]) return null;

  try {
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

// Used only to partition local UI state. Server requests still require the
// signed token. Keep the original case of the username minted by Keeper.
export function sessionSubject(token) {
  const subject = decodeJwtPayload(token)?.sub;
  return typeof subject === 'string' ? subject.trim() : '';
}

// Local preferences need an immutable account id. A subject alone can
// be reused after deletion. Only the server can validate a session.
export function adultPreferenceId(token) {
  const claims = decodeJwtPayload(token);
  if (!claims || (claims.typ && claims.typ !== 'adult')) return '';
  if (!sessionSubject(token) || !sessionHasExpiry(token)) return '';
  return typeof claims.account_id === 'string' ? claims.account_id.trim() : '';
}

export function sessionHasExpiry(token) {
  const exp = decodeJwtPayload(token)?.exp;
  return Number.isFinite(exp) && exp * 1000 > Date.now();
}

export function isAuthTokenExpired(token, nowMs = Date.now()) {
  const payload = decodeJwtPayload(token);
  const expiresAtSeconds = Number(payload?.exp);
  if (!Number.isFinite(expiresAtSeconds)) return false;
  return expiresAtSeconds * 1000 <= nowMs;
}

export function getAuthToken() {
  if (isLocalPreview()) return PREVIEW_TOKEN;
  const primary = safeRead(AUTH_TOKEN_KEY);
  if (primary) {
    if (isAuthTokenExpired(primary)) {
      clearAuthToken();
      return null;
    }
    return primary;
  }

  for (const key of LEGACY_TOKEN_KEYS) {
    const legacy = safeRead(key);
    if (legacy) {
      if (isAuthTokenExpired(legacy)) {
        safeRemove(key);
        continue;
      }
      inMemoryAuthToken = safeWrite(AUTH_TOKEN_KEY, legacy) ? null : legacy;
      notifyAuthScopeChanged();
      return legacy;
    }
  }

  if (inMemoryAuthToken && isAuthTokenExpired(inMemoryAuthToken)) {
    clearAuthToken();
    return null;
  }
  return inMemoryAuthToken;
}

// The account whose session is ending, read before its token is forgotten.
function currentTokenAccount() {
  return accountFromToken(safeRead(AUTH_TOKEN_KEY) || inMemoryAuthToken || '');
}

// Only an initiating support tab has this legacy marker. Require a fresh
// sign-in there, and never restore a saved administrator credential.
export function retireLegacySupportSession() {
  if (isLocalPreview()) return;
  let wasSupportSession = false;
  try {
    wasSupportSession = Boolean(sessionStorage.getItem('rq_admin_token_stash'));
    sessionStorage.removeItem('rq_admin_token_stash');
    sessionStorage.removeItem('rq_admin_username_stash');
  } catch {
    // Browsers may refuse session storage. There is no restore path.
  }
  if (wasSupportSession) clearAuthToken();
}

export function clearAuthToken() {
  if (isLocalPreview()) return;
  // Player Display content cached for this account must not outlive the
  // session on a shared browser. Other accounts' records are untouched.
  purgeDisplayCache(currentTokenAccount());
  inMemoryAuthToken = null;
  inMemoryAuthUsername = null;
  safeRemove(AUTH_TOKEN_KEY);
  safeRemove(AUTH_USERNAME_KEY);
  for (const key of LEGACY_TOKEN_KEYS) safeRemove(key);
  notifyAuthScopeChanged();
}

export function setAuthToken(token) {
  if (isLocalPreview()) return;
  if (!token) {
    clearAuthToken();
    return;
  }
  const previousAccount = currentTokenAccount();
  if (previousAccount && previousAccount !== accountFromToken(token)) {
    // Signing in as someone else without signing out first.
    purgeDisplayCache(previousAccount);
  }
  inMemoryAuthToken = safeWrite(AUTH_TOKEN_KEY, token) ? null : token;
  for (const key of LEGACY_TOKEN_KEYS) safeRemove(key);
  notifyAuthScopeChanged();
}
