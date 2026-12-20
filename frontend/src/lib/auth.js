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

// If a browser rejects *both* removal and replacement, never read the
// rejected value back into this tab. A later successful sign-in can replace it.
const blocked = new Map();

export const SESSION_STORAGE_WARNING = 'This browser could not clear saved sign-in details. Before sharing this device, close all Keeper tabs and check the browser’s site data settings. Clearing site data also removes unsynced work.';

export function hasUnclearedSession() {
  return blocked.size > 0;
}

function safeRead(key) {
  try {
    const value = localStorage.getItem(key);
    if (blocked.has(key)) {
      if (blocked.get(key) === undefined || blocked.get(key) === value) return null;
      blocked.delete(key);
    }
    return value;
  } catch { return null; }
}

function safeRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Some browsers still permit overwriting an existing entry.
    try { localStorage.setItem(key, ''); } catch {
      try {
        const value = localStorage.getItem(key);
        if (!value) {
          blocked.delete(key);
          return true;
        }
        blocked.set(key, value);
      } catch { blocked.set(key, undefined); }
      return false;
    }
  }
  blocked.delete(key);
  return true;
}

function safeWrite(key, value) {
  try {
    localStorage.setItem(key, value);
    blocked.delete(key);
    return true;
  } catch {
    // Quota errors may leave the previous credential readable.
    safeRemove(key);
    return false;
  }
}

export function getStoredAuthUsername() {
  const subject = sessionSubject(getAuthToken());
  const saved = safeRead(AUTH_USERNAME_KEY);
  if (saved !== null) inMemoryAuthUsername = null;
  // Never let a partially written display name override the current session.
  return subject || saved || inMemoryAuthUsername || '';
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

// Keep local drafts through a renewal, but never across different
// immutable account ids, access levels or ambiguous credentials.
export function sameSessionOwner(first, second) {
  const left = decodeJwtPayload(first);
  const right = decodeJwtPayload(second);
  return Boolean(left?.sub && typeof left.sub === 'string' && left.sub.trim())
    && left.sub === right?.sub
    && (left.account_id ?? '') === (right.account_id ?? '')
    && (left.typ || 'adult') === (right.typ || 'adult');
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
  const stored = safeRead(AUTH_TOKEN_KEY);
  if (stored && inMemoryAuthToken) {
    inMemoryAuthToken = null;
    inMemoryAuthUsername = null;
  }
  const primary = stored || inMemoryAuthToken;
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
      const migrated = safeWrite(AUTH_TOKEN_KEY, legacy);
      inMemoryAuthToken = migrated ? null : legacy;
      if (migrated) {
        for (const oldKey of LEGACY_TOKEN_KEYS) safeRemove(oldKey);
      }
      notifyAuthScopeChanged();
      return legacy;
    }
  }

  return null;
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
  const cleared = [AUTH_TOKEN_KEY, AUTH_USERNAME_KEY, ...LEGACY_TOKEN_KEYS].map(safeRemove);
  notifyAuthScopeChanged();
  return cleared.every(Boolean);
}

export function setAuthToken(token) {
  if (isLocalPreview()) return;
  if (!token) {
    return clearAuthToken();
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
