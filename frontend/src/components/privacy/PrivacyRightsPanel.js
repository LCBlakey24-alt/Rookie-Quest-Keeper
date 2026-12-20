import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ClipboardList, RefreshCw, Send } from 'lucide-react';
import { toast } from 'sonner';
import { acceptedRequest, privacyRows } from '@/privacy/privacyRequests';
import apiClient from '@/lib/apiClient';
import './PrivacyRightsPanel.css';

const rights = [
  ['access', 'Access my information'],
  ['correction', 'Correct inaccurate information'],
  ['deletion', 'Request deletion'],
  ['portability', 'Receive a portable copy'],
  ['restriction', 'Restrict use of my information'],
  ['objection', 'Object to a particular use'],
  ['other', 'Another privacy question'],
];
const statusLabels = {
  received: 'Received',
  in_review: 'Under review',
  needs_information: 'More information needed',
  responded: 'Response recorded',
  closed: 'Closed',
};

export default function PrivacyRightsPanel({ username }) {
  return <RequestHistory key={username} username={username} />;
}

function RequestHistory({ username }) {
  const [kind, setKind] = useState('access');
  const [details, setDetails] = useState('');
  const [items, setItems] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const active = useRef(false);
  const sending = useRef(false);
  const generation = useRef(0);
  const fetchRequests = useCallback(async () => {
    if (sending.current) return;
    const read = ++generation.current;
    setLoading(true);
    setError('');
    try {
      const response = await apiClient.get('/privacy/requests', { rqkExpectedAccount: username });
      if (read !== generation.current) return;
      setItems(privacyRows(response));
    } catch {
      if (read !== generation.current) return;
      setItems(null);
      setError('Could not load your private requests. Please try again.');
    } finally {
      if (read === generation.current) setLoading(false);
    }
  }, [username]);

  useEffect(() => {
    active.current = true;
    fetchRequests();
    return () => { active.current = false; generation.current += 1; };
  }, [fetchRequests]);

  const send = async event => {
    event.preventDefault();
    if (sending.current) return;
    sending.current = true;
    setSubmitting(true);
    setSubmitError('');
    const sent = { request_type: kind, details: details.trim() };
    try {
      const response = await apiClient.post('/privacy/requests', sent, { rqkExpectedAccount: username });
      if (!active.current) return;
      const receipt = acceptedRequest(response, sent);
      generation.current += 1;
      setLoading(false);
      if (items == null || loading) setError('Refresh to check your full request history.');
      setItems(prev => [receipt, ...(prev || []).filter(item => item.id !== receipt.id)]);
      setDetails('');
      toast.success('Your privacy request was received for review.');
    } catch {
      if (!active.current) return;
      const message = 'Could not confirm receipt. Your draft is here. Refresh your history before trying again.';
      setSubmitError(message);
      toast.error(message);
    } finally {
      sending.current = false;
      if (active.current) setSubmitting(false);
    }
  };

  return (
    <section className="rqk-rights-panel" aria-label="Privacy rights requests" data-testid="privacy-rights-panel">
      <div className="rqk-rights-panel__heading">
        <div>
          <h2><ClipboardList size={20} aria-hidden="true" /> Privacy rights requests</h2>
          <p>Ask for access, correction, deletion or other privacy action. Requests are reviewed individually. Submitting one does not automatically change or delete your account.</p>
        </div>
        <button type="button" onClick={fetchRequests} disabled={loading || submitting} className="rqk-rights-panel__secondary">
          <RefreshCw size={15} aria-hidden="true" /> Refresh
        </button>
      </div>
      <form onSubmit={send} className="rqk-rights-panel__form">
        <label htmlFor="rqk-right-kind">What would you like us to review?</label>
        <select id="rqk-right-kind" value={kind} onChange={event => setKind(event.target.value)} disabled={submitting}>
          {rights.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
        <label htmlFor="rqk-right-details">Further details (optional)</label>
        <textarea
          id="rqk-right-details"
          rows={3}
          maxLength={1000}
          value={details}
          onChange={event => setDetails(event.target.value)}
          placeholder="Briefly describe what you need. Do not include passwords, identification documents or private details about other people."
          disabled={submitting}
        />
        <p className="rqk-rights-panel__hint">This feature records requests for review. We may need to verify your identity or contact you separately before disclosing or changing information. A verified public contact route for people who cannot sign in is still being prepared.</p>
        {submitError && <p role="alert">{submitError}</p>}
        <button type="submit" disabled={submitting} className="rqk-rights-panel__primary" data-testid="privacy-rights-submit">
          <Send size={15} aria-hidden="true" />
          {submitting ? 'Sending request…' : 'Submit privacy request'}
        </button>
      </form>
      <div className="rqk-rights-panel__history">
        <h3>Your requests</h3>
        {loading && <p role="status">Loading your request history…</p>}
        {error && <p role={items ? 'status' : 'alert'}>{error}</p>}
        {!loading && !error && items?.length === 0 && <p>No privacy requests to display for this account.</p>}
        {!loading && items?.length > 0 && (
          <div className="rqk-rights-panel__history-list">
            {items.map(item => (
              <article key={item.id} className="rqk-rights-panel__request">
                <div className="rqk-rights-panel__request-header">
                  <strong>{rights.find(([value]) => value === item.request_type)?.[1] || 'Privacy request'}</strong>
                  <span>{statusLabels[item.status] || 'Received'}</span>
                </div>
                <small>Submitted {item.created_at ? new Date(item.created_at).toLocaleDateString() : 'recently'}</small>
                <p>Reference {item.id}</p>
                {item.details ? <p>{item.details}</p> : null}
                {item.public_note ? <p className="rqk-rights-panel__reply">Operator update: {item.public_note}</p> : null}
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
