import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ClipboardCheck, RefreshCw, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { confirmedReview, privacyRows } from '@/privacy/privacyRequests';
import { getAuthToken, sessionSubject } from '@/lib/auth';
import apiClient from '@/lib/apiClient';
import './AdminPrivacyRequestsTab.css';

const choices = ['received', 'in_review', 'needs_information', 'responded', 'closed'];
const labels = {
  received: 'Received', in_review: 'In review',
  needs_information: 'Need information', responded: 'Responded', closed: 'Closed',
};

export default function AdminPrivacyRequestsTab({ username = sessionSubject(getAuthToken()), onSaved }) {
  return <ReviewQueue key={username} username={username} onSaved={onSaved} />;
}

function ReviewQueue({ username, onSaved }) {
  const [items, setItems] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [pending, setPending] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [savingId, setSavingId] = useState('');
  const [failures, setFailures] = useState({});
  const active = useRef(false);
  const saving = useRef(false);
  const generation = useRef(0);

  const load = useCallback(async () => {
    const read = ++generation.current;
    setPending(true);
    setLoadError('');
    setFailures({});
    setDrafts({});
    try {
      const response = await apiClient.get('/admin/privacy/requests', { rqkExpectedAccount: username });
      if (read === generation.current) setItems(privacyRows(response, true));
    } catch {
      if (read !== generation.current) return;
      setItems([]);
      setLoadError('Unable to read the protected privacy request queue.');
    } finally {
      if (read === generation.current) setPending(false);
    }
  }, [username]);
  useEffect(() => {
    active.current = true;
    load();
    return () => { active.current = false; generation.current += 1; };
  }, [load]);

  const refresh = () => {
    if (saving.current || pending) return;
    if (Object.keys(drafts).length && !window.confirm('Discard all unsaved review changes and reload the queue?')) return;
    load();
  };
  const count = items.filter(item => !['responded', 'closed'].includes(item.status)).length;
  const change = (id, patch) => setDrafts(prev => ({ ...prev, [id]: { ...prev[id], ...patch } }));

  const save = async item => {
    if (saving.current || !drafts[item.id] || failures[item.id]?.conflict) return;
    saving.current = true;
    setSavingId(item.id);
    setFailures(prev => ({ ...prev, [item.id]: undefined }));
    const sent = {
      status: item.status, admin_notes: (item.admin_notes || '').trim(), public_note: (item.public_note || '').trim(),
      expected_updated_at: item.updated_at ?? null,
    };
    try {
      const response = await apiClient.patch('/admin/privacy/requests/' + encodeURIComponent(item.id), sent,
        { rqkExpectedAccount: username });
      if (!active.current) return;
      const updated = confirmedReview(response, item, sent);
      setItems(prev => prev.map(row => row.id === item.id ? updated : row));
      setDrafts(prev => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      toast.success('Request status saved.');
      onSaved?.();
    } catch (error) {
      if (!active.current) return;
      const status = error.response?.status;
      if (status === 401 || status === 403) {
        setItems([]);
        setDrafts({});
        setLoadError('Access to the protected privacy request queue could not be verified.');
        return;
      }
      const conflict = status === 409 || status === 404;
      const message = conflict ? 'This request changed. Copy any drafts, then refresh before reviewing again.'
        : 'Save unconfirmed. Your draft is still here. Check the request before retrying.';
      setFailures(prev => ({ ...prev, [item.id]: { message, conflict } }));
      toast.error(message);
    } finally {
      saving.current = false;
      if (active.current) setSavingId('');
    }
  };

  return (
    <section className="rqk-admin-rights" aria-label="Privacy request administration" data-testid="admin-privacy-requests-tab">
      <div className="rqk-admin-rights__heading">
        <div>
          <h2><ShieldCheck size={20} aria-hidden="true" /> Private data-rights queue</h2>
          {!pending && !loadError && <p role="status">{count} request(s) awaiting review in this list.</p>}
          <p>Record progress here. Verify identity and complete any response separately. Saving a status does not send an email, export data or delete an account.</p>
        </div>
        <button type="button" onClick={refresh} disabled={pending || Boolean(savingId)}>
          <RefreshCw size={16} aria-hidden="true" /> Refresh
        </button>
      </div>
      {pending ? <p role="status">Loading protected requests…</p> : loadError ? (
        <p role="alert">{loadError}</p>
      ) : items.length === 0 ? (
        <p>No privacy requests have been received yet.</p>
      ) : (
        <div className="rqk-admin-rights__list">
          {items.map(record => {
            const item = { ...record, ...drafts[record.id] };
            return (
              <article key={item.id} className="rqk-admin-rights__item">
                <div className="rqk-admin-rights__item-heading">
                  <strong>{item.request_type} — {item.username}</strong>
                  <small>{item.created_at ? new Date(item.created_at).toLocaleString() : ''}</small>
                </div>
                <small>Reference {item.id}</small>
                {item.details ? <p>{item.details}</p> : <p>No additional details supplied.</p>}
                <div className="rqk-admin-rights__fields">
                  <label>
                    Status
                    <select
                      value={item.status || 'received'}
                      onChange={event => change(item.id, { status: event.target.value })}
                      disabled={savingId === item.id}
                    >
                      {choices.map(value => <option key={value} value={value}>{labels[value]}</option>)}
                    </select>
                  </label>
                  <label>
                    Internal operator notes (never shown to the requester)
                    <textarea
                      value={item.admin_notes || ''}
                      maxLength={1200}
                      rows={2}
                      onChange={event => change(item.id, { admin_notes: event.target.value })}
                      disabled={savingId === item.id}
                      placeholder="Record next steps and verification requirements. Do not paste ID documents or raw user data."
                    />
                  </label>
                  <label>
                    Message visible to this requester
                    <textarea
                      value={item.public_note || ''}
                      maxLength={500}
                      rows={2}
                      onChange={event => change(item.id, { public_note: event.target.value })}
                      disabled={savingId === item.id}
                      placeholder="Use a verified private channel for sensitive information."
                    />
                  </label>
                </div>
                {failures[item.id] && <p role="alert">{failures[item.id].message}</p>}
                <button type="button" onClick={() => save(item)}
                  disabled={Boolean(savingId) || !drafts[item.id] || failures[item.id]?.conflict}>
                  <ClipboardCheck size={15} aria-hidden="true" />
                  {savingId === item.id ? 'Saving…' : 'Save review status'}
                </button>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
