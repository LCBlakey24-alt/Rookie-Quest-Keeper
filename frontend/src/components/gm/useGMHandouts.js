import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import apiClient from '@/lib/apiClient';
import { campaignOwner } from './campaignOwner';

const offlineCopy = response => Boolean(response?.rqkOffline || response?.headers?.['x-rqk-offline-cache'] === '1');
const string = value => typeof value === 'string' && Boolean(value.trim());

export function validHandout(row, campaignId) {
  return string(row?.id) && string(row.title) && (row.campaign_id == null || row.campaign_id === campaignId)
    && ['content', 'category', 'attachment_url', 'attachment_name', 'attachment_type', 'image_url', 'updated_at']
      .every(key => row[key] == null || typeof row[key] === 'string')
    && (row.allow_player_sharing == null || typeof row.allow_player_sharing === 'boolean')
    && (row.shared_with == null || (Array.isArray(row.shared_with) && row.shared_with.every(string)))
    && (row.delivery_status == null || (Array.isArray(row.delivery_status) && row.delivery_status.every(item => string(item?.username))));
}

export function useGMHandouts(campaignId, owner) {
  const [handouts, setHandouts] = useState([]);
  const [recipients, setRecipients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [offline, setOffline] = useState(false);
  const [recipientState, setRecipientState] = useState('loading');
  const [attempt, setAttempt] = useState(0);
  const [recipientAttempt, setRecipientAttempt] = useState(0);
  const [pending, setPending] = useState('');
  const [notice, setNotice] = useState(null);
  const lock = useRef(false);
  const alive = useRef(false);

  useLayoutEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiClient.get(`/campaigns/${campaignId}/handouts`, { rqkExpectedAuthScope: owner.toLowerCase() }).then(response => {
      if (!active || campaignOwner() !== owner) return;
      if (!Array.isArray(response.data) || !response.data.every(row => validHandout(row, campaignId))
        || new Set(response.data.map(row => row.id)).size !== response.data.length) {
        throw new Error('Incomplete handout list');
      }
      setHandouts(response.data);
      setOffline(offlineCopy(response));
      setLoadError(false);
    }).catch(() => {
      if (active) setLoadError(true);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [campaignId, owner, attempt]);

  useEffect(() => {
    let active = true;
    setRecipientState('loading');
    setRecipients([]);
    apiClient.get(`/campaigns/${campaignId}/handout-recipients`, { rqkExpectedAuthScope: owner.toLowerCase() }).then(response => {
      if (!active || campaignOwner() !== owner) return;
      const rows = response.data?.recipients;
      if (offlineCopy(response) || !Array.isArray(rows)
        || !rows.every(row => string(row?.username) && ['display_name', 'character_name'].every(
          key => row[key] == null || typeof row[key] === 'string'))
        || new Set(rows.map(row => row.username)).size !== rows.length
        || (response.data.count != null && response.data.count !== rows.length)) {
        throw new Error('Recipients unavailable');
      }
      setRecipients(rows);
      setAccessDenied(false);
      setRecipientState('ready');
    }).catch(error => {
      if (!active) return;
      setRecipientState('error');
      if ([401, 403].includes(error?.response?.status)) setAccessDenied(true);
    });
    return () => { active = false; };
  }, [campaignId, owner, recipientAttempt, attempt]);

  return {
    owner, campaignId, handouts, setHandouts, recipients, recipientState, offline,
    loading, loadError: loadError || accessDenied, lock, alive, pending, setPending,
    notice, setNotice,
    deny: () => setAccessDenied(true),
    ready: !offline && !loading && !loadError && !accessDenied && recipientState === 'ready',
    retry: () => setAttempt(value => value + 1),
    retryPlayers: () => setRecipientAttempt(value => value + 1),
  };
}

const buttonStyle = {
  color: 'var(--rq-text-primary)', background: 'var(--rq-card)', minHeight: 44, padding: '5px 10px',
  border: '1px solid var(--rq-border-default)', borderRadius: 'var(--rq-radius-sm, 4px)', cursor: 'pointer',
};

export function GMHandoutStatus({ workspace, shown = [] }) {
  const { loading, loadError, offline, recipientState, retryPlayers, retry, notice } = workspace;
  if (loading) return <p role="status">Loading handouts…</p>;
  if (loadError) return (
    <div role="alert">Could not load handouts. <button type="button" style={buttonStyle} onClick={retry}>Retry handouts</button></div>
  );
  if (offline) return (
    <div role="status">Offline copy. Reconnect and refresh before sharing. <button type="button" style={buttonStyle} onClick={retry}>Refresh</button></div>
  );
  if (recipientState === 'loading') return <p role="status">Loading players…</p>;
  if (recipientState === 'error') return (
    <div role="alert">Could not load players. Sharing is unavailable. <button type="button" style={buttonStyle} onClick={retryPlayers}>Retry players</button></div>
  );
  return notice && !shown.includes(notice.id) && (
    <div role={notice.warning ? 'alert' : 'status'} style={{ overflowWrap: 'anywhere' }}>
      <strong>{notice.title}</strong> · <span>{notice.message}</span>
    </div>
  );
}
