import apiClient from '@/lib/apiClient';
import { getStoredAuthUsername } from '@/lib/auth';

// The legacy unscoped key must never be accepted for a different account on
// a shared device. Existing users are prompted once again after this change.
export const ROOK_AI_CONSENT_KEY = 'rqk.aiDataConsent';

function consentAccount() {
  return String(getStoredAuthUsername() || '').trim().toLowerCase();
}

function assertConsentAccount(account) {
  if (!account || account !== consentAccount()) throw new Error('Account changed while checking Rook AI permission.');
}

function currentConsentKey() {
  const username = consentAccount();
  return username
    ? `${ROOK_AI_CONSENT_KEY}:account:${encodeURIComponent(username)}`
    : null;
}

function announceConsentChange() {
  try { window.dispatchEvent(new CustomEvent('rqk:rook-ai-consent-changed')); } catch {}
}

function cacheConsent(granted) {
  const key = currentConsentKey();
  if (!key) return;
  let changed = false;
  try {
    const previous = localStorage.getItem(key) === 'granted';
    changed = previous !== granted;
    if (granted) localStorage.setItem(key, 'granted');
    else localStorage.removeItem(key);
    // A legacy device-wide choice is never authoritative for another account.
    localStorage.removeItem(ROOK_AI_CONSENT_KEY);
  } catch {}
  if (changed) announceConsentChange();
}

export function getRookAiConsent() {
  const key = currentConsentKey();
  if (!key) return '';
  try { return localStorage.getItem(key) || ''; } catch { return ''; }
}

export function clearCachedRookAiConsent() {
  const key = currentConsentKey();
  try {
    if (key) localStorage.removeItem(key);
    localStorage.removeItem(ROOK_AI_CONSENT_KEY);
  } catch {}
  announceConsentChange();
}

export async function refreshRookAiConsent() {
  const account = consentAccount();
  if (!account) {
    return { granted: false, required: true, policy_version: null, updated_at: null };
  }
  const response = await apiClient.get('/auth/ai-consent', { rqkExpectedAuthScope: `user:${account}` });
  assertConsentAccount(account);
  const status = response?.data || {};
  cacheConsent(status.granted === true);
  return status;
}

async function updateRookAiConsent(granted) {
  const account = consentAccount();
  if (!account) throw new Error('Sign in before changing Rook AI permission.');
  const response = await apiClient.put('/auth/ai-consent', { granted }, { rqkExpectedAuthScope: `user:${account}` });
  assertConsentAccount(account);
  const status = response?.data || {};
  if (status.granted !== granted) {
    throw new Error('Rook AI permission could not be verified.');
  }
  cacheConsent(status.granted === true);
  return status;
}

export function grantRookAiConsent() {
  return updateRookAiConsent(true);
}

export function revokeRookAiConsent() {
  return updateRookAiConsent(false);
}

export function requiresExternalAiConsent(config = {}) {
  const method = String(config.method || 'get').toLowerCase();
  if (['get', 'head', 'options'].includes(method)) return false;
  const pathname = String(config.url || '').split(/[?#]/, 1)[0];

  // Draft storage is local work, not a request to an external AI provider.
  if (pathname === '/rook/draft/save') return false;
  // All Rook generation/chat/form-fill paths must be included, not just
  // /rook/generate; otherwise content can be sent without the user's choice.
  return pathname.startsWith('/rook/')
    || pathname.startsWith('/unseen-servant/generate')
    || pathname.startsWith('/ai/')
    || pathname.startsWith('/character-import/extract')
    || ['/homebrew/parse-docx', '/homebrew/parse-text', '/homebrew/complete-draft'].includes(pathname)
    || /^\/campaigns\/[^/]+\/npcs\/generate$/.test(pathname)
    || /^\/campaigns\/[^/]+\/session-recaps$/.test(pathname);
}

export async function ensureRookAiConsent() {
  const account = consentAccount();
  if (!account) return false;
  const serverStatus = await refreshRookAiConsent();
  assertConsentAccount(account);
  if (serverStatus.granted === true) return true;
  if (typeof window === 'undefined') return false;

  const allowed = window.confirm(
    'Allow Rook AI?\n\nWhen you use AI features, your prompt, relevant saved campaign context and any selected files may be sent to OpenAI for processing. Do not include private information about others without permission.\n\nChoose OK to allow this processing for your signed-in account. You can revoke permission later in Account Settings.'
  );
  if (!allowed) return false;
  await grantRookAiConsent();
  return true;
}

let installed = false;

export function installRookAiConsentGate() {
  if (installed || !apiClient?.interceptors?.request) return;
  installed = true;

  apiClient.interceptors.request.use(async config => {
    if (!requiresExternalAiConsent(config)) return config;
    const account = consentAccount();
    if (await ensureRookAiConsent()) {
      assertConsentAccount(account);
      // apiClient validates this again just before attaching the bearer token.
      return { ...config, rqkExpectedAuthScope: config.rqkExpectedAuthScope || `user:${account}` };
    }

    const error = new Error('Rook AI request cancelled. External AI consent was not granted.');
    error.code = 'RQK_AI_CONSENT_CANCELLED';
    return Promise.reject(error);
  });
}
