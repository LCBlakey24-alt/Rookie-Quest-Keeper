import { isLocalPreview } from '@/preview/previewMode';
import { liveSocketBase } from '@/lib/api';
import { publicDisplayRoster } from '@/lib/publicDisplayRoster';
import { publicImagePayload } from '@/lib/publicImagePayload';
import { AUTH_TOKEN_KEY, getAuthToken } from '@/lib/auth';
import {
  accountFromToken,
  isLegacyDisplayKey,
  ownedChannelName,
  ownedEventName,
  ownedStorageKey,
} from '@/lib/liveDisplayScope';

/*
 * Account isolation (see lib/liveDisplayScope.js).
 *
 * Every same-browser transport -- the localStorage cache, BroadcastChannel,
 * the same-tab custom event and cross-tab storage events -- is named for the
 * account AND the campaign, and every record it carries is stamped with its
 * owner. A reader drops anything not stamped for the account signed in at
 * that moment, so a message, stored value or late HTTP/socket response
 * belonging to account A cannot reach account B's screen after a switch.
 * Unowned v1 records are never read; they are removed on sight.
 */

// The local preview / read-only demo is one in-browser sample workspace with
// no server account; it gets one fixed scope of its own.
const LOCAL_PREVIEW_ACCOUNT = 'local-preview';

/** The account Player Display content may be shown to right now, or ''. */
export function currentDisplayAccount() {
  if (isLocalPreview()) return LOCAL_PREVIEW_ACCOUNT;
  return accountFromToken(getAuthToken() || '');
}

const envelope = (account, campaignId, state) => ({ owner: account, campaign_id: String(campaignId || ''), state });

/** The state inside an envelope, only if it is this account's and campaign's. */
function openEnvelope(value, account, campaignId) {
  if (!account || !value || typeof value !== 'object') return null;
  if (value.owner !== account || value.campaign_id !== String(campaignId || '')) return null;
  if (!value.state || typeof value.state !== 'object') return null;
  // The account must still be the signed-in one when the record arrives.
  if (currentDisplayAccount() !== account) return null;
  return value.state;
}

/** Thrown when a response arrives for an account that is no longer signed in. */
class StaleAccountError extends Error {}

/** An IndexedDB fallback is useful last-known data, not server authorisation. */
class OfflineDisplayResponseError extends Error {}

/** HTTP status of a failed request, or 0 for no response (offline/timeout). */
function failureStatus(error) {
  return Number(error?.response?.status) || 0;
}

export function isOfflineResponse(response) {
  const headers = response?.headers;
  const marker = typeof headers?.get === 'function'
    ? headers.get('x-rqk-offline-cache')
    : headers?.['x-rqk-offline-cache'];
  return response?.rqkOffline === true || String(marker || '') === '1';
}

const sourceTabId = (() => {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch {
    // Fall back below.
  }
  return `display-tab-${Date.now()}-${Math.random().toString(16).slice(2)}`;
})();

const getWindow = () => (typeof window !== 'undefined' ? window : null);
const getDocument = () => (typeof document !== 'undefined' ? document : null);
const safeNoop = () => {};

let apiClientPromise;
async function getApiClient() {
  if (!apiClientPromise) apiClientPromise = import('./apiClient');
  const module = await apiClientPromise;
  return module.default;
}

export function isPlayerDisplayPath(pathname = '') {
  return /\/player-display(?:\/|$)/.test(String(pathname || ''));
}

export async function acknowledgePlayerDisplayState(campaignId, state, runtimeWindow = getWindow(), account = currentDisplayAccount()) {
  const version = state?.updated_at;
  const id = state?.sync_id;
  const skipped = { acknowledged: false, skipped: true };
  if (!campaignId || !id || !version || !account || !isPlayerDisplayPath(runtimeWindow?.location?.pathname)) return skipped;

  try {
    const apiClient = await getApiClient();
    if (currentDisplayAccount() !== account || runtimeWindow.document?.visibilityState === 'hidden') return skipped;
    const response = await apiClient.post(`/campaigns/${campaignId}/display-state/ack`, {
      sync_id: id,
      updated_at: version,
      display_target: state.display_target,
    }, { rqkExpectedAuthScope: `user:${account}` });
    const receipt = response?.data;
    if (currentDisplayAccount() !== account || isOfflineResponse(response) || receipt?.acknowledged !== true
        || receipt.sync_id !== id || receipt.updated_at !== version) {
      return { acknowledged: false };
    }
    return receipt;
  } catch (error) {
    return { acknowledged: false, error };
  }
}

// The URL never carries credentials: it is written to server access logs.
// The token is sent as the first message once the socket opens.
function websocketUrl(campaignId) {
  const runtimeWindow = getWindow();
  if (!campaignId || !runtimeWindow || !getAuthToken()) return '';
  const base = liveSocketBase(runtimeWindow);
  if (!base) return '';
  return `${base}/ws/campaign/${encodeURIComponent(campaignId)}`;
}

// Close codes after which retrying cannot help: credentials or the page's
// origin were refused. HTTP polling carries on and reports the real status.
const SOCKET_REFUSED_CODES = new Set([4001, 4003]);

function stateTime(state = {}) {
  const parsed = Date.parse(state.updated_at || '');
  return Number.isFinite(parsed) ? parsed : 0;
}

function stateSequence(state = {}) {
  const parsed = Number(state.sequence || state.seq || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function fallbackStateSequence(state = {}, updatedAt = '') {
  const explicitSequence = stateSequence(state);
  if (explicitSequence) return explicitSequence;
  const parsedTime = Date.parse(updatedAt || state.updated_at || '');
  if (Number.isFinite(parsedTime) && parsedTime > 0) return parsedTime;
  return Date.now();
}

function stableStateId(state = {}, updatedAt = '', sequence = 0) {
  if (state.sync_id || state.id) return state.sync_id || state.id;
  return `${state.mode || 'blank'}-${updatedAt || 'unknown'}-${sequence}`;
}

export function displayStateRevisionIdentity(state = {}) {
  const syncId = state.sync_id || state.id || state.mode || 'blank';
  return `${syncId}-${state.updated_at || ''}-${stateSequence(state)}`;
}

export function isNewerState(candidate, current) {
  if (!candidate) return false;
  if (!current) return true;
  // The server uses sequence as its ordering authority. Its updated_at is
  // assigned when the HTTP request arrives, so delayed acknowledgements can
  // have later timestamps than a newer GM action already shown locally.
  const candidateSequence = stateSequence(candidate);
  const currentSequence = stateSequence(current);
  if (candidateSequence !== currentSequence) return candidateSequence > currentSequence;
  const candidateTime = stateTime(candidate);
  const currentTime = stateTime(current);
  if (candidateTime !== currentTime) return candidateTime > currentTime;
  // A group-check result can arrive in the same millisecond. Compare the
  // remaining precision when both values are server timestamps in UTC.
  const utcFraction = value => /\.(\d+)(?:Z|[+]00:00)$/.exec(value || '')?.[1]?.padEnd(6, '0') || '000000';
  return utcFraction(candidate.updated_at) >= utcFraction(current.updated_at);
}

function normaliseDisplayState(state = {}) {
  const updatedAt = state.updated_at || new Date().toISOString();
  const sequence = fallbackStateSequence(state, updatedAt);
  const payload = state.mode === 'image' ? publicImagePayload(state.payload || {}) : state.payload || {};
  return {
    sync_id: stableStateId(state, updatedAt, sequence),
    mode: state.mode || 'blank',
    payload: publicDisplayRoster(state.mode, payload),
    updated_at: updatedAt,
    sequence,
    source_tab: state.source_tab || sourceTabId,
  };
}

function sameLogicalState(left = {}, right = {}) {
  return left.mode === right.mode && stateTime(left) === stateTime(right) && stateSequence(left) === stateSequence(right);
}

function reconcileRemoteState(rawRemoteState = {}, normalizedRemoteState, localState) {
  if (!localState || rawRemoteState?.sync_id || rawRemoteState?.id) return normalizedRemoteState;
  if (!sameLogicalState(normalizedRemoteState, localState)) return normalizedRemoteState;
  return {
    ...normalizedRemoteState,
    sync_id: localState.sync_id,
    source_tab: localState.source_tab || normalizedRemoteState.source_tab,
  };
}

export function readStoredDisplayState(campaignId, account = currentDisplayAccount()) {
  const runtimeWindow = getWindow();
  if (!runtimeWindow || !account || !campaignId) return null;
  try {
    // A v1 record has no owner, so it cannot be shown to anyone or adopted
    // by whoever happens to be signed in. It only ever mirrored server state.
    const legacyKey = `rqk.liveDisplay.${campaignId}`;
    if (isLegacyDisplayKey(legacyKey) && runtimeWindow.localStorage.getItem(legacyKey) !== null) {
      runtimeWindow.localStorage.removeItem(legacyKey);
    }
    const raw = runtimeWindow.localStorage.getItem(ownedStorageKey(account, campaignId));
    if (!raw) return null;
    const stored = openEnvelope(JSON.parse(raw), account, campaignId);
    return stored ? normaliseDisplayState(stored) : null;
  } catch {
    return null;
  }
}

function clearStoredDisplayState(campaignId, account) {
  const runtimeWindow = getWindow();
  if (!runtimeWindow || !account) return;
  try { runtimeWindow.localStorage.removeItem(ownedStorageKey(account, campaignId)); } catch { /* ignore */ }
}

// Rapid GM actions can share the same millisecond. Give every locally
// created state a strictly increasing sequence so the server can reject an
// older delayed request without confusing two legitimate consecutive actions.
let lastCreatedSequence = 0;

export function createDisplayState(mode = 'blank', payload = {}) {
  const sequence = Math.max(Date.now(), lastCreatedSequence + 1);
  lastCreatedSequence = sequence;
  const now = new Date(sequence).toISOString();
  return {
    sync_id: `${now}-${sequence}-${Math.random().toString(16).slice(2)}`,
    mode,
    payload: publicDisplayRoster(mode, payload),
    updated_at: now,
    sequence,
    source_tab: sourceTabId,
  };
}

/** This account's last-known display for the campaign; blank without one. */
export function loadDisplayState(campaignId, account = currentDisplayAccount()) {
  return readStoredDisplayState(campaignId, account) || createDisplayState('blank', {});
}

export function isDisplaySnapshot(state, campaignId) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return false;
  if (state.campaign_id != null && state.campaign_id !== campaignId) return false;
  return typeof state.mode === 'string' && state.mode.trim().length > 0
    && state.payload && typeof state.payload === 'object' && !Array.isArray(state.payload)
    && typeof state.updated_at === 'string' && Number.isFinite(Date.parse(state.updated_at));
}

// Only the exact revision accepted by the campaign API can confirm a write.
// A successful PUT does not tell us whether a TV has displayed the scene.
export function isAcceptedDisplayWrite(response, campaignId, proposal) {
  const state = response?.data;
  return response?.status === 200 && !isOfflineResponse(response)
    && isDisplaySnapshot(state, campaignId) && state.campaign_id === campaignId
    && Boolean(proposal.sync_id) && state.sync_id === proposal.sync_id
    && state.mode === proposal.mode && Number.isSafeInteger(state.sequence)
    && state.sequence > 0 && state.sequence === proposal.sequence;
}

// localStorage can fill up while a large map is being shared. Track which
// requests have been overtaken in this tab without retaining scene payloads.
const pendingWrites = new Set();

export function trackDisplayWrite(campaignId, account, proposal) {
  const write = {
    campaignId, account, sequence: proposal.sequence, syncId: proposal.sync_id,
    superseded: false,
    finish: () => pendingWrites.delete(write),
  };
  pendingWrites.add(write);
  return write;
}

export function newerDisplayRevision(latest, proposal, accepted) {
  if (!latest) return false;
  if (latest.sync_id !== proposal.sync_id) return stateSequence(latest) >= stateSequence(accepted);
  // The original optimistic timestamp came from this device. Only compare
  // server times once another revision (e.g. a player's answer) has arrived.
  return latest.updated_at !== proposal.updated_at && !isNewerState(accepted, latest);
}

export async function loadRemoteDisplayState(campaignId, account = currentDisplayAccount(), isCurrent = () => true) {
  if (!campaignId) return createDisplayState('blank', {});
  const apiClient = await getApiClient();
  if (!isCurrent() || !account || currentDisplayAccount() !== account) throw new StaleAccountError();
  const response = await apiClient.get(`/campaigns/${campaignId}/display-state`, { rqkExpectedAuthScope: `user:${account}` });
  // Answered for an account that has since signed out or been replaced.
  if (!isCurrent() || !account || currentDisplayAccount() !== account) throw new StaleAccountError();
  // apiClient may resolve a failed GET from its account-scoped IndexedDB
  // cache. That state is useful only as last-known content already held by an
  // authorised account; it is not a fresh access decision and must never
  // refill a display that a 401/403 has just cleared.
  if (isOfflineResponse(response)) throw new OfflineDisplayResponseError();
  const rawState = response?.data;
  if (!isDisplaySnapshot(rawState, campaignId)) throw new Error('Invalid player display response');
  const localState = readStoredDisplayState(campaignId, account);
  const state = reconcileRemoteState(rawState, normaliseDisplayState(rawState), localState);
  if (!localState || isNewerState(state, localState)) saveDisplayState(campaignId, state, account);
  return state;
}

export function saveDisplayState(campaignId, state, account = currentDisplayAccount()) {
  const runtimeWindow = getWindow();
  if (!runtimeWindow || !account || currentDisplayAccount() !== account) return;
  for (const write of pendingWrites) {
    if (write.account === account && write.campaignId === campaignId &&
        state.sync_id !== write.syncId && stateSequence(state) >= write.sequence) {
      write.superseded = true;
    }
  }
  try {
    runtimeWindow.localStorage.setItem(
      ownedStorageKey(account, campaignId),
      JSON.stringify(envelope(account, campaignId, normaliseDisplayState(state))),
    );
  } catch {
    // Ignore storage failures. BroadcastChannel may still work.
  }
}

export function publishDisplayState(campaignId, state, account = currentDisplayAccount()) {
  const runtimeWindow = getWindow();
  const safeState = normaliseDisplayState(state);
  if (!account || currentDisplayAccount() !== account) return; // nobody/current account changed
  saveDisplayState(campaignId, safeState, account);
  if (!runtimeWindow) return;
  const message = envelope(account, campaignId, safeState);
  try {
    runtimeWindow.dispatchEvent(new CustomEvent(ownedEventName(account, campaignId), { detail: message }));
  } catch {
    // Ignore local event failures; BroadcastChannel/storage polling still apply.
  }
  try {
    if (runtimeWindow.BroadcastChannel) {
      const channel = new runtimeWindow.BroadcastChannel(ownedChannelName(account, campaignId));
      channel.postMessage(message);
      channel.close();
    }
  } catch {
    // Older browsers can still pick up the saved state when refreshed or polled.
  }
}

/**
 * A 409 means the backend kept a newer reveal, but this browser may have
 * already shown the rejected optimistic state. Re-fetch the authoritative
 * reveal and correct the local transports without overwriting a third,
 * still-pending GM action created after the rejected one.
 */
export async function reconcileRejectedDisplayState(campaignId, account = currentDisplayAccount(), write) {
  if (!campaignId || !account || currentDisplayAccount() !== account) return null;
  try {
    const apiClient = await getApiClient();
    if (write?.superseded || currentDisplayAccount() !== account) return null;
    const response = await apiClient.get(`/campaigns/${campaignId}/display-state`, { rqkExpectedAuthScope: `user:${account}` });
    if (write?.superseded || isOfflineResponse(response) || currentDisplayAccount() !== account) return null;
    if (!isDisplaySnapshot(response?.data, campaignId)) return null;
    const serverState = normaliseDisplayState(response.data);
    const latestLocal = readStoredDisplayState(campaignId, account);
    const sameSequence = latestLocal && serverState.sequence === latestLocal.sequence;
    const winningConflict = sameSequence && serverState.sync_id !== latestLocal.sync_id;
    if (winningConflict || isNewerState(serverState, latestLocal)) {
      publishDisplayState(campaignId, serverState, account);
      return serverState;
    }
    return latestLocal;
  } catch {
    // Keep the offline-tolerant publish contract if reconciliation is unavailable.
    return null;
  }
}

export async function publishCampaignDisplayState(campaignId, state) {
  const localState = normaliseDisplayState(state);
  const publishingAccount = currentDisplayAccount();
  if (!campaignId || !publishingAccount) return localState;
  const write = trackDisplayWrite(campaignId, publishingAccount, localState);
  try {
    publishDisplayState(campaignId, localState, publishingAccount);
    const apiClient = await getApiClient();
    if (currentDisplayAccount() !== publishingAccount) return localState;
    const response = await apiClient.put(`/campaigns/${campaignId}/display-state`, localState, {
      rqkExpectedAuthScope: `user:${publishingAccount}`,
    });
    if (currentDisplayAccount() !== publishingAccount) return localState;
    const latest = readStoredDisplayState(campaignId, publishingAccount);
    if (write.superseded || !isAcceptedDisplayWrite(response, campaignId, localState) ||
        newerDisplayRevision(latest, localState, response.data)) return latest || localState;
    const accepted = normaliseDisplayState(response.data);
    publishDisplayState(campaignId, accepted, publishingAccount);
    return accepted;
  } catch (error) {
    if (!write.superseded && failureStatus(error) === 409) {
      const corrected = await reconcileRejectedDisplayState(campaignId, publishingAccount, write);
      if (corrected) return corrected;
    }
    return readStoredDisplayState(campaignId, publishingAccount) || localState;
  } finally {
    write.finish();
  }
}

export function subscribeDisplayState(campaignId, onState, account = currentDisplayAccount(), { pollStorage = true } = {}) {
  const runtimeWindow = getWindow();
  if (!runtimeWindow || !account) return safeNoop;

  const handlers = [];
  let lastIdentity = '';

  const applyState = (state) => {
    // Anything that reaches here after a sign-out or switch is not ours.
    if (!state || currentDisplayAccount() !== account) return;
    const safeState = normaliseDisplayState(state);
    const identity = displayStateRevisionIdentity(safeState);
    if (identity === lastIdentity) return;
    const current = readStoredDisplayState(campaignId, account);
    if (current && !isNewerState(safeState, current) && displayStateRevisionIdentity(current) !== identity) return;
    lastIdentity = identity;
    onState(safeState);
  };

  const readSavedState = () => {
    try {
      const state = readStoredDisplayState(campaignId, account);
      if (!state) return;
      applyState(state);
    } catch {
      // Ignore malformed values.
    }
  };

  try {
    if (runtimeWindow.BroadcastChannel) {
      const channel = new runtimeWindow.BroadcastChannel(ownedChannelName(account, campaignId));
      channel.onmessage = (event) => {
        applyState(openEnvelope(event.data, account, campaignId));
      };
      handlers.push(() => channel.close());
    }
  } catch {
    // Continue with storage fallback.
  }

  const onStorage = (event) => {
    if (event.key !== ownedStorageKey(account, campaignId) || !event.newValue) return;
    try {
      applyState(openEnvelope(JSON.parse(event.newValue), account, campaignId));
    } catch {
      // Ignore malformed values.
    }
  };
  runtimeWindow.addEventListener('storage', onStorage);
  handlers.push(() => runtimeWindow.removeEventListener('storage', onStorage));

  const onLocalDisplayEvent = (event) => {
    applyState(openEnvelope(event.detail, account, campaignId));
  };
  const eventName = ownedEventName(account, campaignId);
  runtimeWindow.addEventListener(eventName, onLocalDisplayEvent);
  handlers.push(() => runtimeWindow.removeEventListener(eventName, onLocalDisplayEvent));

  // Lightweight status observers only need publication events and the
  // initial version. Avoid parsing another full map every half second.
  if (pollStorage) {
    const interval = runtimeWindow.setInterval(readSavedState, 500);
    handlers.push(() => runtimeWindow.clearInterval(interval));
  }

  readSavedState();

  return () => handlers.forEach(cleanup => cleanup());
}

/**
 * Follow the server's display state for this account.
 *
 * `onStatus` hears how the last read went, so the screen never claims to be
 * synced when it is not:
 *   'synced'     a successful response for this account;
 *   'offline'    no response (network down, timeout, 5xx) -- this account's
 *                own last-known state may still be shown, labelled as such;
 *   'denied'     403/404 -- the account may not see this campaign's display;
 *   'signed-out' 401 -- the session has ended.
 * On 'denied' and 'signed-out' this account's cached copy is deleted and a
 * blank state is sent, so nothing protected stays on screen while retrying.
 */
export function subscribeRemoteDisplayState(campaignId, onState, {
  intervalMs = 5000,
  onStatus = safeNoop,
  account = currentDisplayAccount(),
} = {}) {
  const runtimeWindow = getWindow();
  if (!runtimeWindow) return safeNoop;
  if (!account) { onStatus('signed-out'); return safeNoop; }

  let cancelled = false;
  const runtimeDocument = getDocument();
  const stillOurs = () => !cancelled && currentDisplayAccount() === account;
  let lastRemoteIdentity = '';
  let lastRemoteState = null;
  let socket = null;
  let reconnectTimer = null;
  let pingTimer = null;
  let deadlineTimer = null;
  let refreshQueued = false;
  let pollingTimer = null;
  let reconnectAttempts = 0;
  let remoteReadInFlight = false;
  let socketReady = false;
  // Set when the server refused the socket itself (4001/4003); no further
  // reconnects for this subscription, polling only.
  let socketRefused = false;
  // A refusal remains authoritative through an outage. Only a later real
  // server response may restore content; IndexedDB fallback and socket/local
  // messages cannot turn a denied display back on.
  let accessRefusedStatus = '';
  let accessRevision = 0;

  const applyRemoteState = (state) => {
    if (!stillOurs() || accessRefusedStatus || !state?.updated_at) return;
    const localState = readStoredDisplayState(campaignId, account);
    const safeState = reconcileRemoteState(state, normaliseDisplayState(state), localState);
    // Storage may be unavailable. A delayed GET must not rewind a newer
    // socket message already rendered in this tab.
    if (lastRemoteState && !isNewerState(safeState, lastRemoteState)) return;
    const identity = displayStateRevisionIdentity(safeState);
    if (identity === lastRemoteIdentity) return;
    if (localState && !isNewerState(safeState, localState)) return;
    lastRemoteIdentity = identity;
    lastRemoteState = safeState;
    saveDisplayState(campaignId, safeState, account);
    onState(safeState);
  };

  const refuse = (status) => {
    // Nothing this account may not see stays cached or on screen.
    accessRevision += 1;
    clearStoredDisplayState(campaignId, account);
    lastRemoteIdentity = '';
    lastRemoteState = null;
    accessRefusedStatus = status;
    onState(createDisplayState('blank', {}));
    onStatus(status);
  };

  const readRemoteState = async () => {
    if (!stillOurs() || remoteReadInFlight) return;
    remoteReadInFlight = true;
    const revision = accessRevision;
    const isCurrent = () => stillOurs() && revision === accessRevision;
    try {
      const state = await loadRemoteDisplayState(campaignId, account, isCurrent);
      if (!isCurrent()) return;
      accessRefusedStatus = '';
      applyRemoteState(state);
      onStatus('synced');
      // Once a real read restores access, the healthy socket can resume as
      // the live transport and the temporary authorisation polling may stop.
      if (socketReady) stopPolling();
    } catch (error) {
      if (error instanceof StaleAccountError || !isCurrent()) return;
      const status = failureStatus(error);
      if (status === 401) refuse('signed-out');
      else if (status === 403 || status === 404) refuse('denied');
      // Anything else is an outage: this account's own last-known state may
      // stay, but it is reported as not synced.
      else onStatus(accessRefusedStatus || 'offline');
      startPolling();
    } finally {
      remoteReadInFlight = false;
      if (refreshQueued && stillOurs()) {
        refreshQueued = false;
        readRemoteState();
      }
    }
  };

  // A reconnect or wake can arrive during a slow GET that predates the
  // missing reveal. Coalesce these signals into one catch-up read.
  const requestRefresh = () => {
    if (remoteReadInFlight) refreshQueued = true;
    else readRemoteState();
  };

  const stopPolling = () => {
    if (pollingTimer) runtimeWindow.clearInterval(pollingTimer);
    pollingTimer = null;
  };

  const startPolling = () => {
    if (!stillOurs() || pollingTimer) return;
    readRemoteState();
    pollingTimer = runtimeWindow.setInterval(readRemoteState, Math.max(2500, intervalMs));
  };

  const clearSocketTimers = () => {
    if (pingTimer) runtimeWindow.clearInterval(pingTimer);
    if (deadlineTimer) runtimeWindow.clearTimeout(deadlineTimer);
    pingTimer = null;
    deadlineTimer = null;
  };

  const scheduleReconnect = () => {
    if (cancelled || reconnectTimer || socketRefused) return;
    startPolling();
    // 1.5s doubling to a 60s ceiling: a sleeping or restarting API host is
    // retried patiently rather than hammered, and polling covers the gap.
    const delay = Math.min(60000, 1500 * (2 ** Math.min(reconnectAttempts, 6)));
    reconnectAttempts += 1;
    reconnectTimer = runtimeWindow.setTimeout(() => {
      reconnectTimer = null;
      connectSocket();
    }, delay);
  };

  const connectSocket = () => {
    if (cancelled) return;
    if (isLocalPreview() || !runtimeWindow.WebSocket) {
      startPolling();
      return;
    }

    const url = websocketUrl(campaignId);
    if (!url) {
      startPolling();
      return;
    }

    try {
      const connection = new runtimeWindow.WebSocket(url);
      socket = connection;
      let authenticated = false;
      const current = () => socket === connection && stillOurs();
      const disconnect = (code) => {
        if (!current()) return;
        socket = null;
        socketReady = false;
        clearSocketTimers();
        if (SOCKET_REFUSED_CODES.has(Number(code))) {
          socketRefused = true;
          refuse(Number(code) === 4001 ? 'signed-out' : 'denied');
          if (remoteReadInFlight) refreshQueued = true;
          startPolling();
        } else {
          scheduleReconnect();
        }
      };
      const abandon = () => {
        if (!current()) return;
        disconnect();
        try { connection.close(); } catch { /* polling is already active */ }
      };
      // Neither a stalled handshake nor a silent network drop is guaranteed
      // to produce an onclose event in the browser.
      deadlineTimer = runtimeWindow.setTimeout(abandon, 15000);
      connection.onopen = () => {
        const token = getAuthToken();
        if (!current() || !token || accountFromToken(token) !== account) {
          try { connection.close(); } catch { /* already closed */ }
          return;
        }
        try { connection.send(JSON.stringify({ type: 'auth', token })); } catch { abandon(); }
      };
      connection.onmessage = (event) => {
        if (!current()) return;
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        if (!authenticated) {
          if (message?.type !== 'auth_ok') return;
          authenticated = true;
          socketReady = true;
          reconnectAttempts = 0;
          clearSocketTimers();
          // Updates sent between our last GET and authentication are not
          // replayed by the socket. Check the latest state before going idle.
          requestRefresh();
          pingTimer = runtimeWindow.setInterval(() => {
            if (!current()) return;
            deadlineTimer = runtimeWindow.setTimeout(abandon, 12000);
            try { connection.send(JSON.stringify({ type: 'ping' })); } catch { abandon(); }
          }, 25000);
          return;
        }
        if (message?.type === 'pong') {
          runtimeWindow.clearTimeout(deadlineTimer);
          deadlineTimer = null;
        } else if (!accessRefusedStatus && message?.type === 'player_display_update' && isDisplaySnapshot(message.data, campaignId)) {
          applyRemoteState(message.data);
          onStatus('synced');
        }
      };
      connection.onerror = () => {
        // Let the close code distinguish refusal from an outage.
        try { connection.close(); } catch { abandon(); }
      };
      connection.onclose = event => disconnect(event?.code);
    } catch {
      socketReady = false;
      scheduleReconnect();
    }
  };

  // One initial read hydrates state for a fresh tab. After that, WebSocket is
  // authoritative while healthy; HTTP polling is only a reconnect fallback.
  readRemoteState();
  connectSocket();

  const onWake = () => {
    if (runtimeDocument?.visibilityState !== 'hidden') requestRefresh();
  };
  runtimeWindow.addEventListener('focus', onWake);
  runtimeWindow.addEventListener('online', onWake);
  if (runtimeDocument) runtimeDocument.addEventListener('visibilitychange', onWake);

  // Sign-out or a different account, in this tab or another: stop at once.
  // The socket was opened with this account's token and must not keep
  // delivering after it.
  const stop = () => {
    cancelled = true;
    stopPolling();
    if (reconnectTimer) runtimeWindow.clearTimeout(reconnectTimer);
    clearSocketTimers();
    try { socket?.close(); } catch { /* ignore */ }
    runtimeWindow.removeEventListener('focus', onWake);
    runtimeWindow.removeEventListener('online', onWake);
    if (runtimeDocument) runtimeDocument.removeEventListener('visibilitychange', onWake);
    runtimeWindow.removeEventListener('rqk:auth-scope-changed', onAccountMaybeChanged);
    runtimeWindow.removeEventListener('storage', onTokenStorage);
  };
  const onAccountMaybeChanged = () => {
    if (!cancelled && currentDisplayAccount() !== account) stop();
  };
  const onTokenStorage = (event) => {
    if (event.key === null || event.key === AUTH_TOKEN_KEY) onAccountMaybeChanged();
  };
  runtimeWindow.addEventListener('rqk:auth-scope-changed', onAccountMaybeChanged);
  runtimeWindow.addEventListener('storage', onTokenStorage);

  return () => {
    runtimeWindow.removeEventListener('rqk:auth-scope-changed', onAccountMaybeChanged);
    runtimeWindow.removeEventListener('storage', onTokenStorage);
    cancelled = true;
    stopPolling();
    if (reconnectTimer) runtimeWindow.clearTimeout(reconnectTimer);
    clearSocketTimers();
    try { socket?.close(); } catch { /* ignore */ }
    runtimeWindow.removeEventListener('focus', onWake);
    runtimeWindow.removeEventListener('online', onWake);
    if (runtimeDocument) runtimeDocument.removeEventListener('visibilitychange', onWake);
  };
}
