import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Monitor, RefreshCw } from 'lucide-react';
import apiClient from '@/lib/apiClient';
import { currentDisplayAccount, isNewerState, isOfflineResponse, subscribeDisplayState } from '@/lib/liveDisplayBus';
import { isLocalPreview } from '@/preview/previewMode';

const FRESH_ACK_MS = 20000;
// States that need no action from the GM. A display that was never opened
// is a choice, not a fault, so it is not shown as a warning.
const NEUTRAL_STATES = new Set(['pending', 'waiting', 'unacknowledged']);

function parsedTime(value) {
  const parsed = Date.parse(value || '');
  return Number.isFinite(parsed) ? parsed : 0;
}

export function derivePlayerDisplayDeliveryStatus(state, nowMs = Date.now()) {
  const syncId = String(state?.sync_id || '').trim();
  const acknowledgement = state?.delivery_ack && typeof state.delivery_ack === 'object' ? state.delivery_ack : {};
  const ackSyncId = String(acknowledgement.sync_id || '').trim();
  const updatedAt = parsedTime(state?.updated_at);
  const acknowledgedAt = parsedTime(acknowledgement.acknowledged_at);
  const acknowledgementAge = acknowledgedAt ? Math.max(0, nowMs - acknowledgedAt) : Infinity;
  const fresh = acknowledgedAt <= nowMs && acknowledgementAge <= FRESH_ACK_MS;
  const exactState = Boolean(syncId && ackSyncId && syncId === ackSyncId);
  const afterLatestUpdate = Boolean(acknowledgedAt && (!updatedAt || acknowledgedAt >= updatedAt));

  if (!syncId) {
    return {
      state: 'waiting',
      label: 'Ready for your first reveal.',
      detail: 'Open the player display and send a reveal when you are ready.',
    };
  }

  if (exactState && updatedAt && acknowledgement.updated_at === state.updated_at && afterLatestUpdate && fresh) {
    const target = acknowledgement.display_target;
    return {
      state: 'received',
      label: 'Latest update received.',
      detail: target === 'virtual-table' ? 'Confirmed by the virtual table.' :
        target === 'standing-tv' ? 'Confirmed by the standing TV.' : 'Confirmed by a player screen.',
    };
  }

  if (fresh) {
    return {
      state: 'pending',
      label: 'Waiting for the latest update.',
      detail: exactState
        ? 'The screen is online, but has not yet confirmed the newest change.'
        : 'The screen is online, but its last acknowledgement belongs to the previous reveal.',
    };
  }

  if (acknowledgedAt && acknowledgedAt <= nowMs) {
    const seconds = Math.max(1, Math.round(acknowledgementAge / 1000));
    return {
      state: 'stale',
      label: 'Screen confirmation expired.',
      detail: `Last confirmed ${seconds}s ago. Check the TV/table or its connection.`,
    };
  }

  return {
    state: 'unacknowledged',
    label: 'Waiting for screen confirmation.',
    detail: 'Optional. Open the TV/table display when you want players to see reveals.',
  };
}

function validStatus(data, campaignId) {
  if (data?.campaign_id !== campaignId || !parsedTime(data.checked_at)
      || !data.delivery_ack || typeof data.delivery_ack !== 'object' || Array.isArray(data.delivery_ack)) return false;
  if (data.sync_id === null) return data.sequence === null && data.updated_at === null && !Object.keys(data.delivery_ack).length;
  return typeof data.sync_id === 'string' && data.sync_id.trim() && parsedTime(data.updated_at)
    && Number.isSafeInteger(data.sequence) && data.sequence > 0;
}

function newerLocalScene(local, status) {
  if (!local?.sync_id) return false;
  if (local.sequence !== status.sequence) return local.sequence > (status.sequence || 0);
  return local.sync_id !== status.sync_id || !isNewerState(status, local);
}

export default function PlayerDisplayDeliveryStatus({ campaignId, pollMs = 4000 }) {
  const account = currentDisplayAccount();
  if (!campaignId || !account || isLocalPreview()) return null;
  return <CampaignDelivery key={JSON.stringify([account, campaignId])} campaignId={campaignId} account={account} pollMs={pollMs} />;
}

function CampaignDelivery({ campaignId, account, pollMs }) {
  const [report, setReport] = useState(null);
  const [local, setLocal] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [clock, setClock] = useState(Date.now);
  const refresh = useRef(null);

  useEffect(() => {
    let active = true;
    let pending = false;
    const current = () => active && currentDisplayAccount() === account;
    const check = async (manual = false) => {
      if (!current() || pending || document.visibilityState === 'hidden') return;
      pending = true;
      if (manual) setRefreshing(true);
      const start = Date.now();
      try {
        const result = await apiClient.get(`/campaigns/${campaignId}/display-status`, {
          rqkExpectedAuthScope: `user:${account}`,
        });
        if (!current()) return;
        if (isOfflineResponse(result) || !validStatus(result?.data, campaignId)) throw new Error('Invalid display status');
        // Compare on the server clock. Count the journey too, so a delayed
        // response cannot keep an old confirmation green.
        setReport({ state: result.data, offset: parsedTime(result.data.checked_at) - start });
        setClock(Date.now());
        setLoadError(false);
      } catch {
        if (current()) setLoadError(true);
      } finally {
        pending = false;
        if (manual && current()) setRefreshing(false);
      }
    };
    const wake = () => {
      if (document.visibilityState === 'hidden') return;
      setClock(Date.now());
      check();
    };
    refresh.current = check;
    const unsubscribe = subscribeDisplayState(campaignId, scene => {
      if (!current()) return;
      // The read endpoint synthesises a blank for campaigns with no
      // saved scene. It is never a GM publication waiting for delivery.
      const initialBlank = scene.mode === 'blank' && scene.sync_id === `${campaignId}-${scene.sequence}`;
      setLocal(initialBlank ? null : { sequence: scene.sequence, sync_id: scene.sync_id, updated_at: scene.updated_at });
    }, account, { pollStorage: false });
    check();
    const timer = window.setInterval(wake, Math.max(2500, Number(pollMs) || 4000));
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      active = false;
      refresh.current = null;
      window.clearInterval(timer);
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
      unsubscribe();
    };
  }, [campaignId, account, pollMs]);

  let view = { state: 'waiting', label: 'Checking the player display…' };
  if (loadError) {
    view = { state: 'error', label: 'Could not check delivery.', detail: 'Check the connection and try again.' };
  } else if (report && newerLocalScene(local, report.state)) {
    view = { state: 'pending', label: 'Latest change unconfirmed.', detail: 'Check the connection before sending again.' };
  } else if (report) {
    view = derivePlayerDisplayDeliveryStatus(report.state, clock + report.offset);
  }
  const Icon = view.state === 'received' ? CheckCircle2 : NEUTRAL_STATES.has(view.state) ? Monitor : AlertTriangle;

  return (
    <section
      role="status"
      data-testid="player-display-delivery-status"
      data-delivery-state={view.state}
      style={shellStyle(view.state)}
    >
      <Icon size={16} />
      <span style={copyStyle}>
        <strong>Player Display</strong>
        <span>{view.label}</span>
        {view.detail && view.state !== 'unacknowledged' && <small style={{ fontSize: '0.95em' }}>{view.detail}</small>}
      </span>
      <button
        type="button"
        onClick={() => refresh.current?.(true)}
        disabled={refreshing}
        style={buttonStyle}
      >
        <RefreshCw size={13} /> {refreshing ? 'Checking…' : 'Check now'}
      </button>
    </section>
  );
}

const shellStyle = (state) => ({
  display: 'grid',
  gridTemplateColumns: 'auto minmax(0,1fr) auto',
  gap: 9,
  alignItems: 'center',
  minHeight: 44,
  padding: '7px 10px',
  background: 'var(--rq-bg-panel)',
  border: `1px solid ${state === 'received'
    ? 'var(--rq-success, #5FA67A)'
    : NEUTRAL_STATES.has(state)
      ? 'var(--rq-info, #3C92E0)'
      : state === 'error'
        ? 'var(--rq-danger, #B94A4F)'
        : 'var(--rq-warning, #D39A43)'}`,
  color: 'var(--rq-text-primary)',
  fontSize: 13,
  borderRadius: 12,
});
const copyStyle = { minWidth: 0, display: 'grid', gap: 2, overflowWrap: 'anywhere' };
const buttonStyle = {
  minHeight: 44,
  border: '1px solid var(--rq-border-default)',
  background: 'var(--rq-card)',
  color: 'var(--rq-text-primary)',
  padding: '0 8px',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  fontSize: 12,
  borderRadius: 9,
  fontWeight: 900,
  cursor: 'pointer',
};
