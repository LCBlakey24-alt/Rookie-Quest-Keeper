import { getOfflineDataScope } from '@/offline/offlineApiCache';

const STORAGE_PREFIX = 'rqk.rollSync.v1.';

function storage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

const part = value => encodeURIComponent(String(value || ''));

function scopePrefix(scope) {
  return `${STORAGE_PREFIX}${part(scope)}.`;
}

function recordKey(scope, campaignId, eventId) {
  return `${scopePrefix(scope)}${part(campaignId)}.${part(eventId)}`;
}

function readRecord(store, key) {
  try {
    const value = JSON.parse(store.getItem(key) || 'null');
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

/**
 * Persist one exact client event before delivery starts. The server's
 * client_event_id idempotency means replaying this record can acknowledge a
 * response that was lost without ever counting the roll twice.
 */
export function queuePendingRoll({ scope = getOfflineDataScope(), campaignId, event } = {}) {
  const store = storage();
  const eventId = event?.client_event_id || event?.id;
  if (!store || !scope || scope !== getOfflineDataScope() || !campaignId || !eventId || !event) return null;

  const key = recordKey(scope, campaignId, eventId);
  const existing = readRecord(store, key);
  // The first payload for a client event is authoritative even if another
  // tab races a retry. Never replace an unreadable or mismatched record.
  try {
    if (store.getItem(key) !== null && (
      !existing || existing.key !== key || existing.scope !== scope
      || existing.campaignId !== String(campaignId) || existing.event?.client_event_id !== eventId
    )) return null;
  } catch { return null; }
  const record = {
    key,
    scope: String(scope),
    campaignId: String(campaignId),
    event: { ...event, id: eventId, client_event_id: eventId },
    queuedAt: existing?.queuedAt || Date.now(),
    updatedAt: Date.now(),
  };

  try {
    const value = JSON.stringify(record);
    if (existing) return JSON.stringify(record.event) === JSON.stringify(existing.event) ? existing : null;
    store.setItem(key, value);
    return store.getItem(key) === value ? record : null;
  } catch {
    return null;
  }
}

/** Passing a stale scope must never reopen another player's queue. */
export function listPendingRolls(scope = getOfflineDataScope()) {
  const store = storage();
  if (!store || !scope || scope !== getOfflineDataScope()) return [];
  const prefix = scopePrefix(scope);
  const records = [];

  try {
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (!key || !key.startsWith(prefix)) continue;
      const record = readRecord(store, key);
      if (record?.scope === scope && record.key === key && record?.campaignId && record?.event?.client_event_id
          && key === recordKey(scope, record.campaignId, record.event.client_event_id)) {
        records.push(record);
      }
    }
  } catch {
    return [];
  }

  return records.sort((left, right) => Number(left.queuedAt || 0) - Number(right.queuedAt || 0));
}

export function removePendingRoll(key) {
  const store = storage();
  const scope = getOfflineDataScope();
  if (!store || !scope || !String(key || '').startsWith(scopePrefix(scope))) return false;
  const record = readRecord(store, key);
  if (!record || record.scope !== scope || record.key !== key || !record.campaignId
      || !record.event?.client_event_id || key !== recordKey(scope, record.campaignId, record.event.client_event_id)) return false;
  try {
    store.removeItem(key);
    return store.getItem(key) === null;
  } catch { return false; }
}
