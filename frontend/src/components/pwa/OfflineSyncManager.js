import { isBattleId } from '@/components/combat/battleId';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, CloudUpload, Package, RefreshCw, Swords, X } from 'lucide-react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import { isAcceptedDisplayWrite, isOfflineResponse } from '@/lib/liveDisplayBus';
import { AUTH_TOKEN_KEY, AUTH_USERNAME_KEY } from '@/lib/auth';
import { getOfflineDataScope } from '@/offline/offlineApiCache';
import {
  combatStatesMatch,
  listOfflineCombatClosures,
  listOfflineCombatLootSyncs,
  listOfflineCombatSyncs,
  markOfflineCombatCloseError,
  markOfflineCombatConflict,
  markOfflineCombatError,
  markOfflineCombatLootError,
  removeOfflineCombatClose,
  removeOfflineCombatLootSync,
  removeOfflineCombatSync,
} from '@/offline/offlineCombatSyncQueue';
import '@/styles/offlineSyncManager.css';


/** Where a queued combat record reads the character's current combat state. */
export function combatStatePath(record = {}) {
  return `/campaigns/${encodeURIComponent(record.campaignId)}/characters/${encodeURIComponent(record.characterId)}/combat-state`;
}

/** Where a queued combat change is applied, atomically against its baseline. */
export function combatApplyPath(record = {}) {
  return `${combatStatePath(record)}/apply`;
}

/** A request option binding the request to the account that queued the work. */
const asAccount = (scope, options = {}) => ({ ...options, rqkExpectedAuthScope: scope });

/** True when replay must stop: the signed-in account is no longer `scope`. */
const accountChanged = (scope, error = null) => Boolean(error?.rqkAuthScopeChanged) || getOfflineDataScope() !== scope;

/**
 * Refresh the cached copy of a character after its combat change synced, so
 * reopening it offline later shows the new state, not the pre-combat one.
 * Owner-only on the server: a GM's refresh is refused, which is fine.
 */
const refreshCachedCharacter = (record, scope) => apiClient
  .get(`/characters/${encodeURIComponent(record.characterId)}`, asAccount(scope, { timeout: 15000 }))
  .catch(() => null);

/** The cloud combat state a 409 from the apply endpoint carries, if any. */
const liveReceipt = response => response?.status === 200 && !response.rqkQueued && !isOfflineResponse(response);

function completeState(state) {
  return Boolean(state && Number.isInteger(state.current_hit_points) && Number.isInteger(state.temporary_hit_points)
    && Number.isInteger(state.death_saves_successes) && Number.isInteger(state.death_saves_failures)
    && Array.isArray(state.conditions) && typeof state.concentrating_on === 'string');
}

function unconfirmed() {
  return Object.assign(new Error('Keeper could not confirm this update. The change is still on this device.'), {
    rqkUnconfirmed: true,
  });
}

/**
 * Apply one queued combat change for the account that queued it. The server
 * compares the baseline and writes in one step, so a change from another
 * device between the read and the write is reported, not overwritten, and a
 * retry after a lost response is recognised as already applied.
 * Returns 'applied' | 'conflict'; throws on transport errors.
 */
export async function applyQueuedCombatState(record, scope, expected = record.baseState) {
  try {
    const reply = await apiClient.post(combatApplyPath(record), { expected, state: record.state }, asAccount(scope, { timeout: 15000 }));
    if (!liveReceipt(reply) || reply.data?.applied !== true || !completeState(reply.data?.state)
        || !combatStatesMatch(reply.data.state, record.state)) throw unconfirmed();
    return { outcome: 'applied' };
  } catch (error) {
    if (error?.response?.status === 409) {
      const state = error.response.data?.detail?.state;
      if (!completeState(state)) throw unconfirmed();
      return { outcome: 'conflict', state };
    }
    throw error;
  }
}

export default function OfflineSyncManager() {
  const [records, setRecords] = useState([]);
  const [lootRecords, setLootRecords] = useState([]);
  const [closures, setClosures] = useState([]);
  const [readError, setReadError] = useState(false);
  const loadRevision = useRef(0);
  const [syncing, setSyncing] = useState(false);
  const [open, setOpen] = useState(false);
  const [online, setOnline] = useState(() => navigator.onLine);
  const syncingRef = useRef(false);
  // The account whose queue is on screen; replay and buttons act for it only.
  const scopeRef = useRef(getOfflineDataScope());

  const load = useCallback(async () => {
    const scope = getOfflineDataScope();
    const revision = ++loadRevision.current;
    const current = () => scope === getOfflineDataScope() && revision === loadRevision.current;
    if (!scope || scopeRef.current !== scope) {
      scopeRef.current = scope;
      setRecords([]);
      setLootRecords([]);
      setClosures([]);
      setReadError(false);
      setOpen(false);
    }
    if (!scope) return null;
    try {
      const [nextRecords, nextLoot, nextClosures] = await Promise.all([
        listOfflineCombatSyncs(),
        listOfflineCombatLootSyncs(),
        listOfflineCombatClosures(),
      ]);
      if (scope !== getOfflineDataScope()) return null;
      // A newer refresh may own the display, but this account's records are
      // still good: a sync that started here must not be dropped.
      if (current()) {
        setReadError(false);
        setRecords(nextRecords);
        setLootRecords(nextLoot);
        setClosures(nextClosures);
      }
      return { records: nextRecords, loot: nextLoot, closures: nextClosures };
    } catch {
      if (current()) setReadError(true);
      return null;
    }
  }, []);

  const syncPending = useCallback(async () => {
    if (navigator.onLine === false || syncingRef.current || !getOfflineDataScope()) return;
    syncingRef.current = true;
    setSyncing(true);
    // Every request below is bound to this account. A sign-out or account
    // switch at any await stops the replay; the old account's unsent work
    // stays queued under its own account, and is never sent with, removed by
    // or shown to the new one.
    const scope = getOfflineDataScope();
    let checked = false;
    try {
      const batch = await load();
      if (!batch || accountChanged(scope)) return;
      checked = true;
      const { records: queued, loot: queuedLoot, closures: queuedClosures } = batch;
      let stopped = false;
      for (const record of queued.filter(item => item.status !== 'conflict' && item.scope === scope)) {
        if (accountChanged(scope)) { stopped = true; break; }
        try {
          // Through the campaign: the owner or the character's GM may apply.
          const result = await applyQueuedCombatState(record, scope);
          if (accountChanged(scope)) { stopped = true; break; }
          if (result.outcome === 'conflict') {
            await markOfflineCombatConflict(
              record.key,
              result.state,
              'Cloud combat state changed while this device was offline.',
              record
            );
            continue;
          }
          await refreshCachedCharacter(record, scope);
          if (accountChanged(scope)) { stopped = true; break; }
          await removeOfflineCombatSync(record.key, record);
        } catch (error) {
          if (accountChanged(scope, error)) { stopped = true; break; }
          if (error?.rqkUnconfirmed) {
            await markOfflineCombatError(record.key, error.message, record);
            continue;
          }
          if (error?.response?.status === 401) { stopped = true; break; }
          if (!error?.response) break;
          await markOfflineCombatError(record.key, error?.response?.data?.detail || error?.message || 'Sync failed', record);
        }
      }

      for (const record of stopped ? [] : queuedLoot.filter(item => item.scope === scope)) {
        if (accountChanged(scope)) { stopped = true; break; }
        try {
          const saved = await apiClient.post(
            `/campaigns/${encodeURIComponent(record.campaignId)}/inventory/offline-sync`,
            { operation_id: record.operationId, item: record.item },
            asAccount(scope, { timeout: 15000 })
          );
          if (accountChanged(scope)) { stopped = true; break; }
          // The operation id proves this loot was stored. Its name or quantity
          // may have been edited since, if an earlier reply was lost.
          if (!liveReceipt(saved) || !saved.data?.id || saved.data?.campaign_id !== record.campaignId
              || saved.data.offline_operation_id !== record.operationId) throw unconfirmed();
          await apiClient.get(`/campaigns/${encodeURIComponent(record.campaignId)}/inventory`, asAccount(scope, { timeout: 15000 })).catch(() => null);
          if (accountChanged(scope)) { stopped = true; break; }
          await removeOfflineCombatLootSync(record.key, record);
        } catch (error) {
          if (accountChanged(scope, error)) { stopped = true; break; }
          if (error?.rqkUnconfirmed) {
            await markOfflineCombatLootError(record.key, error.message, record);
            continue;
          }
          if (error?.response?.status === 401) { stopped = true; break; }
          if (!error?.response) break;
          await markOfflineCombatLootError(record.key, error?.response?.data?.detail || error?.message || 'Loot sync failed', record);
        }
      }

      // Closing the shared combat display is independent of character conflicts
      // or a loot retry. The fight is over even if one record still needs work.
      for (const record of stopped ? [] : queuedClosures.filter(item => item.scope === scope)) {
        if (accountChanged(scope)) break;
        const displayRevision = Number(record.displayState?.sequence);
        if (!Number.isSafeInteger(displayRevision) || displayRevision <= 0) {
          // An older queue record had no creation-time revision. Publishing
          // a newly timestamped "combat ended" state here could overwrite a
          // newer battle. Do not clear newer initiative submissions either.
          const removed = await removeOfflineCombatClose(record.key, record);
          if (!removed || accountChanged(scope)) continue;
          toast.warning('Legacy combat display cleanup skipped to protect the current battle');
          continue;
        }
        try {
          const display = await apiClient.put(
            `/campaigns/${encodeURIComponent(record.campaignId)}/display-state`,
            record.displayState,
            asAccount(scope, { timeout: 15000 })
          );
          if (accountChanged(scope)) break;
          if (!isAcceptedDisplayWrite(display, record.campaignId, record.displayState)) throw unconfirmed();
          if (isBattleId(record.battleId)) {
            const receipt = await apiClient.delete(`/campaigns/${encodeURIComponent(record.campaignId)}/combat-initiative/submissions`,
              asAccount(scope, { timeout: 15000, params: { combat_id: record.battleId } }));
            if (!liveReceipt(receipt) || receipt.data?.combat_id !== record.battleId
                || !Number.isSafeInteger(receipt.data?.deleted) || receipt.data.deleted < 0) throw unconfirmed();
          }
          if (accountChanged(scope)) break;
          await apiClient.get(`/campaigns/${encodeURIComponent(record.campaignId)}/display-state`, asAccount(scope, { timeout: 15000 })).catch(() => null);
          if (accountChanged(scope)) break;
          const removed = await removeOfflineCombatClose(record.key, record);
          if (accountChanged(scope)) break;
          if (!removed) { toast.warning('The device still has a combat change to review.'); continue; }
          toast.success('Offline combat cleanup synced');
        } catch (error) {
          if (accountChanged(scope, error)) break;
          if (error?.rqkUnconfirmed) {
            await markOfflineCombatCloseError(record.key, error.message, record);
            continue;
          }
          if (error?.response?.status === 401) { stopped = true; break; }
          if (!error?.response) break;
          if (error.response.status === 409) {
            // A newer combat/scene already owns the display. This old
            // closure is obsolete: never delete the new fight's initiative,
            // and don't retry it indefinitely on each reconnect.
            const removed = await removeOfflineCombatClose(record.key, record);
            if (!removed || accountChanged(scope)) continue;
            toast.info('Skipped outdated combat display cleanup; a newer display is active');
            continue;
          }
          await markOfflineCombatCloseError(record.key, error?.response?.data?.detail || error?.message || 'Combat cleanup failed', record);
        }
      }
    } finally {
      syncingRef.current = false;
      setSyncing(false);
      if (checked) await load();
    }
  }, [load]);

  const hasAutoSyncWork = useCallback(next => next && (
    next.records.some(item => item.status !== 'conflict') || next.loot.length > 0 || next.closures.length > 0
  ), []);

  // After a sign-out or account switch, show only the new account's queue.
  useEffect(() => {
    const check = () => { if (scopeRef.current !== getOfflineDataScope()) load(); };
    const timer = window.setInterval(check, 2000);
    window.addEventListener('storage', check);
    window.addEventListener('focus', check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('storage', check);
      window.removeEventListener('focus', check);
    };
  }, [load]);

  useEffect(() => {
    load().then(next => {
      if (navigator.onLine && hasAutoSyncWork(next)) syncPending();
    });
  }, [hasAutoSyncWork, load, syncPending]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      syncPending();
    };
    const onOffline = () => setOnline(false);
    const onQueued = () => {
      load().then(next => {
        if (navigator.onLine && hasAutoSyncWork(next)) syncPending();
      });
    };
    const onScopeChanged = () => {
      // Hide the old account's queue immediately, before IndexedDB returns
      // the new account's records.
      setRecords([]);
      setLootRecords([]);
      setClosures([]);
      load();
    };
    const onStorage = event => {
      if (event.key === null || [AUTH_TOKEN_KEY, AUTH_USERNAME_KEY, 'token', 'auth_token'].includes(event.key)) {
        onScopeChanged();
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('rqk:offline-sync-queued', onQueued);
    window.addEventListener('rqk:auth-scope-changed', onScopeChanged);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('rqk:offline-sync-queued', onQueued);
      window.removeEventListener('rqk:auth-scope-changed', onScopeChanged);
      window.removeEventListener('storage', onStorage);
    };
  }, [hasAutoSyncWork, load, syncPending]);

  const conflicts = useMemo(() => records.filter(item => item.status === 'conflict'), [records]);
  const pendingCombat = records.length - conflicts.length;
  const pending = pendingCombat + lootRecords.length + closures.length;
  const total = records.length + lootRecords.length + closures.length;

  if (readError) {
    const retryRead = async () => {
      const current = await load();
      if (current && !current.records.length && !current.loot.length && !current.closures.length) {
        setOpen(false);
        toast.info('No pending combat changes for this account on this device.');
      }
    };
    return (
      <div className="rqk-sync-control" data-open={open ? 'true' : 'false'}>
        {open && (
          <section className="rqk-sync-card" aria-label="Offline changes">
            <header>
              <span><AlertTriangle size={16} /><strong>Offline changes</strong></span>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close offline changes"><X size={14} /></button>
            </header>
            <div className="rqk-sync-card__body">
              <p role="alert">Keeper could not read this device’s combat changes. Keep your browser data and try again before making more offline changes.</p>
              <button type="button" className="rqk-sync-retry" onClick={retryRead}><RefreshCw size={14} /> Retry reading</button>
            </div>
          </section>
        )}
        <button type="button" className="rqk-sync-launcher" data-conflict="true"
          aria-expanded={open} onClick={() => setOpen(value => !value)}>
          <AlertTriangle size={15} /> Check offline changes
        </button>
      </div>
    );
  }
  if (!total) return null;

  // Manual conflict actions act only for the account whose queue is shown.
  const shownAccountChanged = () => scopeRef.current !== getOfflineDataScope();

  const keepCloud = async record => {
    if (shownAccountChanged() || record.scope !== scopeRef.current) { await load(); return; }
    const removed = await removeOfflineCombatSync(record.key, record);
    await load();
    if (record.scope !== getOfflineDataScope()) return;
    if (!removed) { toast.error('Could not clear that offline change. Check the current copy and try again.'); return; }
    toast.success(`${record.characterName}: kept cloud combat state`);
  };

  const applyOffline = async record => {
    if (record.scope && record.scope !== getOfflineDataScope()) return;
    if (!online) {
      toast.error('Reconnect before applying the offline combat state');
      return;
    }
    if (shownAccountChanged() || record.scope !== scopeRef.current) { await load(); return; }
    const scope = scopeRef.current;
    if (!window.confirm(`Apply the offline combat state for ${record.characterName} over the newer cloud combat state?`)) return;
    try {
      // Over the cloud state shown in the conflict, and only if it is still that.
      const result = await applyQueuedCombatState(record, scope, record.serverState || record.baseState);
      if (accountChanged(scope)) { await load(); return; }
      if (result.outcome === 'conflict') {
        await markOfflineCombatConflict(record.key, result.state, 'Cloud combat state changed again.', record);
        await load();
        toast.error(`${record.characterName}: the cloud changed again. Check it and choose again.`);
        return;
      }
      await refreshCachedCharacter(record, scope);
      if (accountChanged(scope)) { await load(); return; }
      const removed = await removeOfflineCombatSync(record.key, record);
      await load();
      if (record.scope !== getOfflineDataScope()) return;
      if (!removed) { toast.warning('Cloud change applied. The device copy still needs review.'); return; }
      toast.success(`${record.characterName}: offline combat state applied`);
    } catch (error) {
      if (accountChanged(scope, error)) { await load(); return; }
      toast.error(error?.response?.data?.detail?.message || error?.response?.data?.detail || 'Could not apply offline combat state');
    }
  };

  return (
    <div className="rqk-sync-control" data-open={open ? 'true' : 'false'}>
      {open && (
        <section className="rqk-sync-card" aria-label="Offline changes">
          <header>
            <span><CloudUpload size={16} /><strong>Offline Changes</strong></span>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close offline changes"><X size={14} /></button>
          </header>
          <div className="rqk-sync-card__body">
            {pending > 0 && (
              <div className="rqk-sync-summary" data-tone="pending">
                {syncing ? <RefreshCw size={15} className="rqk-sync-spin" /> : <CloudUpload size={15} />}
                <span><strong>{syncing ? 'Syncing offline changes…' : `${pending} change${pending === 1 ? '' : 's'} waiting`}</strong><small>{online ? 'Rookie will sync safe changes automatically.' : 'They will sync after this device reconnects.'}</small></span>
              </div>
            )}

            {conflicts.length > 0 && (
              <div className="rqk-sync-summary" data-tone="conflict">
                <AlertTriangle size={15} />
                <span><strong>{conflicts.length} change{conflicts.length === 1 ? '' : 's'} need a decision</strong><small>The cloud character changed while this device was offline, so Rookie did not overwrite it.</small></span>
              </div>
            )}

            <div className="rqk-sync-list">
              {records.map(record => (
                <article key={record.key} data-conflict={record.status === 'conflict' ? 'true' : 'false'}>
                  <span className="rqk-sync-character"><Swords size={14} /><span><strong>{record.characterName}</strong><small>{record.status === 'conflict' ? 'Conflict · combat state not applied' : 'Combat state queued'}</small></span></span>
                  {record.status === 'conflict' && (
                    <div className="rqk-sync-compare">
                      <span><small>Cloud HP</small><strong>{record.serverState?.current_hit_points ?? '?'}</strong></span>
                      <span><small>Offline HP</small><strong>{record.state?.current_hit_points ?? '?'}</strong></span>
                    </div>
                  )}
                  {record.status === 'conflict' ? (
                    <div className="rqk-sync-actions">
                      <button type="button" onClick={() => keepCloud(record)}><CheckCircle2 size={13} /> Keep Cloud</button>
                      <button type="button" className="rqk-sync-apply" onClick={() => applyOffline(record)} disabled={!online}><CloudUpload size={13} /> Apply Offline</button>
                    </div>
                  ) : (
                    <small className="rqk-sync-waiting">{record.lastError || (online ? 'Waiting for sync attempt…' : 'Stored safely on this device.')}</small>
                  )}
                </article>
              ))}

              {lootRecords.map(record => (
                <article key={record.key}>
                  <span className="rqk-sync-character"><Package size={14} /><span><strong>{record.itemName || 'Combat loot'}</strong><small>Party loot queued</small></span></span>
                  <small className="rqk-sync-waiting">{record.lastError || (online ? 'Waiting for sync attempt…' : 'Stored safely on this device.')}</small>
                </article>
              ))}

              {closures.map(record => (
                <article key={record.key}>
                  <span className="rqk-sync-character"><Swords size={14} /><span><strong>Finish combat cleanup</strong><small>Player display + initiative submissions · campaign {record.campaignId}</small></span></span>
                  <small className="rqk-sync-waiting">{record.lastError || (online ? 'Waiting for sync attempt…' : 'Stored safely on this device.')}</small>
                </article>
              ))}
            </div>

            {online && pending > 0 && !syncing && (
              <button type="button" className="rqk-sync-retry" onClick={syncPending}><RefreshCw size={13} /> Sync Now</button>
            )}
          </div>
        </section>
      )}

      <button type="button" className="rqk-sync-launcher" aria-expanded={open} data-conflict={conflicts.length > 0 ? 'true' : 'false'} onClick={() => setOpen(value => !value)}>
        {conflicts.length > 0 ? <AlertTriangle size={15} /> : syncing ? <RefreshCw size={15} className="rqk-sync-spin" /> : <CloudUpload size={15} />}
        <span>{conflicts.length > 0 ? `${conflicts.length} Sync Conflict${conflicts.length === 1 ? '' : 's'}` : `${total} Offline Change${total === 1 ? '' : 's'}`}</span>
      </button>
    </div>
  );
}
