import React, { useState } from 'react';
import { Send } from 'lucide-react';
import apiClient from '@/lib/apiClient';
import { campaignOwner } from './campaignOwner';

const button = {
  minHeight: 44, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
  border: '1px solid var(--rq-border-default)', borderRadius: 'var(--rq-radius-sm, 4px)',
  background: 'var(--rq-card)', color: 'var(--rq-text-primary)', fontWeight: 800,
  fontSize: 13, padding: '6px 12px', overflowWrap: 'anywhere', cursor: 'pointer',
};

export function knownRecipients(handout) {
  return Array.from(new Set([
    ...(handout.shared_with || []),
    ...(handout.delivery_status || []).map(row => row.username),
  ]));
}

function applyReceipt(item, names, version) {
  const statuses = new Map((item.delivery_status || []).map(row => [row.username, row]));
  // GM reveals refresh read status. Keep every other player's previous state.
  for (const username of names) statuses.set(username, { username, read: false });
  const delivery = Array.from(statuses.values());
  const known = Array.from(new Set([...knownRecipients(item), ...names]));
  const read = delivery.filter(row => row.read).length;
  return {
    ...item, shared_with: known, updated_at: version,
    delivery_status: delivery, delivery_count: known.length,
    read_count: read, unread_count: delivery.length - read,
  };
}

const label = row => row.character_name || row.display_name || row.username;
const display = row => label(row) === row.username ? label(row) : `${label(row)} (${row.username})`;

export default function GMHandoutAudience({ handout, workspace, editing }) {
  const { campaignId, owner, setHandouts, recipients, ready, pending, lock, alive, retryPlayers, setNotice, notice } = workspace;
  const [selected, setSelected] = useState([]);
  const [review, setReview] = useState(null);
  const known = knownRecipients(handout);
  const eligible = recipients.map(row => row.username);
  const disabled = !ready || Boolean(pending) || editing || !eligible.length;
  // Never fall back from "selected" to the server's special empty-list broadcast.
  const start = names => {
    if (disabled || !names.length || names.some(name => !eligible.includes(name))) return;
    setNotice(null);
    setReview({ names, handout });
  };
  const reviewing = review && handout === review.handout && ready && !editing;
  const send = async () => {
    if (!reviewing || disabled || !alive.current || !owner || owner !== campaignOwner() || lock.current) return;
    const { names } = review;
    if (!names.length || names.some(name => !eligible.includes(name))) return;
    lock.current = true;
    workspace.setPending(handout.id);
    try {
      const response = await apiClient.post(`/campaigns/${campaignId}/handouts/${encodeURIComponent(handout.id)}/share`,
        { recipients: names, expected_updated_at: handout.updated_at ?? null },
        { rqkExpectedAuthScope: owner.toLowerCase() });
      if (!alive.current || owner !== campaignOwner()) return;
      const { shared_count: count, shared_with: actual, updated_at: version } = response.data || {};
      if (response.status !== 200 || response.rqkOffline || response.headers?.['x-rqk-offline-cache'] === '1' || count !== names.length
        || !Array.isArray(actual) || actual.length !== count || !names.every(name => actual.includes(name))
        || typeof version !== 'string' || !version.trim() || version === handout.updated_at) throw new Error();
      setHandouts(items => items.map(item => item === handout ? applyReceipt(item, actual, version) : item));
      setSelected([]);
      setNotice({ id: handout.id, title: handout.title, message: owner === 'preview' ? 'Revealed in the local preview.' : `Revealed to ${count} player${count === 1 ? '' : 's'}.` });
    } catch (error) {
      if (!alive.current || owner !== campaignOwner()) return;
      if ([401, 403].includes(error?.response?.status)) {
        workspace.deny();
        return;
      }
      const conflict = [400, 404, 409].includes(error?.response?.status);
      if (conflict) {
        setSelected([]);
        retryPlayers();
      }
      setNotice({ id: handout.id, title: handout.title, warning: true, message: conflict
        ? 'The handout or party changed. Reload and review before sharing again.'
        : 'Delivery unconfirmed. Check with players before trying again.' });
    } finally {
      lock.current = false;
      if (alive.current) {
        workspace.setPending('');
        setReview(null);
      }
    }
  };

  return (
    <section aria-label={`Reveal ${handout.title}`} style={{ padding: 10, minWidth: 0, display: 'grid', gap: 8, fontSize: 13,
      color: 'var(--rq-text-primary)', background: 'var(--rq-bg-panel)', overflowWrap: 'anywhere' }}>
      {notice?.id === handout.id && <strong role={notice.warning ? 'alert' : 'status'}>{notice.message}</strong>}
      {pending === handout.id ? <span role="status">Revealing…</span> : reviewing ? (
        <>
          <strong>Reveal “{handout.title}” to {review.names.length} player{review.names.length === 1 ? '' : 's'}?</strong>
          <div>{recipients.filter(row => review.names.includes(row.username)).map(display).join(', ')}</div>
          <div>They will get the saved entry and any attachment. {handout.allow_player_sharing === false
            ? 'Player forwarding is off.' : 'Players can forward this to other party members.'}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" style={button} onClick={() => setReview(null)}>Cancel</button>
            <button type="button" style={{ ...button, background: 'var(--guild-accent)', color: 'var(--guild-ink)' }} disabled={disabled} onClick={send}>
              <Send size={15} /> Confirm reveal
            </button>
          </div>
        </>
      ) : (
        <>
          <strong>Choose players</strong>
          {ready && !recipients.length && <div>No linked players found yet.</div>}
          {ready && recipients.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {recipients.map(row => {
                const checked = selected.includes(row.username);
                return (
                  <label key={row.username} style={{ ...button, minWidth: 0, boxSizing: 'border-box', maxWidth: '100%',
                    background: checked ? 'var(--guild-select)' : 'var(--rq-card)' }}>
                    <input type="checkbox" checked={checked} disabled={disabled}
                      onChange={() => setSelected(prev => checked ? prev.filter(name => name !== row.username) : [...prev, row.username])} />
                    <span>{display(row)}{known.includes(row.username) ? ' · received' : ''}</span>
                  </label>
                );
              })}
            </div>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" style={button} disabled={disabled || !selected.length} onClick={() => start(selected)}>
              Reveal to selected ({selected.length})
            </button>
            <button type="button" style={button} disabled={disabled} onClick={() => start(eligible)}>Reveal all</button>
          </div>
        </>
      )}
    </section>
  );
}
