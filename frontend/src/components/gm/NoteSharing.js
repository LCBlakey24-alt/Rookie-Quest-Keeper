import React, { useLayoutEffect, useRef, useState } from 'react';
import { Users } from 'lucide-react';
import apiClient from '@/lib/apiClient';
import { campaignOwner } from './campaignOwner';

// Keep in-flight and confirmed deliveries in the campaign's Live Play session.
// Opening another tool while the server replies must not enable a second send.
export function useNoteSharing(campaignId, owner) {
  const [results, setResults] = useState(() => new Map());
  const [pending, setPending] = useState('');
  const sending = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const share = async (note, timeline) => {
    if (!mounted.current || !owner || campaignOwner() !== owner || sending.current
      || !note?.id || !note.content?.trim() || note.campaign_id !== campaignId
      || results.get(note.id)?.delivered) return;

    sending.current = true;
    setPending(note.id);
    let result;
    try {
      const response = await apiClient.post(`/campaigns/${campaignId}/sync-note`, {
        note_content: note.content,
        note_type: 'gm_note',
        title: 'Campaign Update',
        create_timeline_event: timeline,
      }, { rqkExpectedAuthScope: owner.toLowerCase() });
      const count = response.data?.synced_count;
      if (response.status !== 200 || !Number.isSafeInteger(count) || count < 0) throw new Error();
      if (!count) {
        result = { warning: true, message: 'No eligible players. Nothing was shared.' };
      } else {
        const eventId = response.data.timeline_event_id;
        const posted = typeof eventId === 'string' && Boolean(eventId.trim());
        const recipients = `Shared with ${count} player${count === 1 ? '' : 's'}.`;
        const detail = timeline && !posted ? ' Campaign timeline post unconfirmed.'
          : posted ? ' Excerpt posted to the campaign timeline.' : '';
        result = { delivered: true, warning: timeline !== posted, message: recipients + detail };
      }
    } catch {
      // A timeout can follow a partial or successful delivery. Never retry automatically.
      result = { warning: true, message: 'Delivery unconfirmed. Check with players before sending again.' };
    } finally {
      sending.current = false;
      if (mounted.current && owner === campaignOwner()) {
        setResults(previous => new Map(previous).set(note.id, result));
        setPending('');
      }
    }
  };

  return { results, pending, share };
}

const buttonStyle = {
  minHeight: 44, border: '1px solid var(--rq-border-default)', background: 'var(--rq-card)',
  borderRadius: 'var(--rq-radius-sm, 4px)', color: 'var(--rq-text-primary)', padding: '6px 11px',
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
  fontSize: 13, fontWeight: 800, cursor: 'pointer',
};

export default function NoteSharing({ note, sharing }) {
  const [review, setReview] = useState(false);
  const [timeline, setTimeline] = useState(false);
  const result = sharing.results.get(note.id);
  const busy = sharing.pending === note.id;
  const characters = timeline ? Array.from(note.content) : [];

  return (
    <div style={{ marginTop: 8, display: 'grid', justifyItems: 'start', gap: 6, fontSize: 13, lineHeight: 1.5 }}>
      {!busy && result && <strong role={result.warning ? 'alert' : 'status'}>{result.message}</strong>}
      {busy ? <span role="status">Sharing with players…</span> : !result?.delivered && (
        !review ? (
          <button type="button" disabled={!!sharing.pending} onClick={() => setReview(true)} style={buttonStyle}>
            <Users size={15} /> Share with Players
          </button>
        ) : (
          <div role="group" aria-label="Review note sharing" style={{ width: '100%', minWidth: 0 }}>
            Every player with an approved character in this campaign will receive a personal copy of the full note.
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44, cursor: 'pointer' }}>
              <input type="checkbox" checked={timeline} onChange={event => setTimeline(event.target.checked)} />
              Post an excerpt to the campaign timeline
            </label>
            {timeline && <p style={{ whiteSpace: 'pre-wrap', margin: '0 0 8px', color: 'var(--rq-text-secondary)' }}>
              {characters.slice(0, 200).join('')}{characters.length > 200 ? '...' : ''}
            </p>}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button type="button" style={buttonStyle} onClick={() => { setReview(false); setTimeline(false); }}>Cancel</button>
              <button type="button" disabled={!!sharing.pending} style={{ ...buttonStyle, background: 'var(--rq-guild-wine)' }}
                onClick={() => sharing.share(note, timeline)}>Share with party</button>
            </div>
          </div>
        )
      )}
    </div>
  );
}
