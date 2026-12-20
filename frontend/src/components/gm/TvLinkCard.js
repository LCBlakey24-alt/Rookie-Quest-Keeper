import React, { useEffect, useRef, useState } from 'react';
import { Copy, RefreshCw, Tv, X } from 'lucide-react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import './TvLinkCard.css';

const origin = () => (typeof window !== 'undefined' ? window.location.origin : '');

/**
 * Put the player display on any TV or computer, with no sign-in there:
 * open <site>/tv and type the code, or open the link. Reset the code to
 * cut off any screen still using the old one.
 */
export default function TvLinkCard({ campaignId }) {
  return <CampaignTvLink key={campaignId} campaignId={campaignId} />;
}

function linkCode(response) {
  const value = response?.data?.code;
  if (response?.rqkOffline || response?.headers?.['x-rqk-offline-cache'] === '1'
      || (value !== null && (typeof value !== 'string' || !/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/.test(value)))) {
    throw new Error('Unconfirmed TV link');
  }
  return value;
}

function CampaignTvLink({ campaignId }) {
  const [code, setCode] = useState(null);
  const [status, setStatus] = useState('loading');
  const [attempt, setAttempt] = useState(0);
  const revision = useRef(0);
  const busy = status === 'saving';
  const path = `/campaigns/${campaignId}/tv-link`;

  useEffect(() => {
    const request = ++revision.current;
    setStatus('loading');
    const read = async () => {
      try {
        const value = linkCode(await apiClient.get(path));
        if (request !== revision.current) return;
        setCode(value);
        setStatus('ready');
      } catch {
        if (request === revision.current) setStatus('unknown');
      }
    };
    read();
    return () => { revision.current += 1; };
  }, [path, attempt]);

  // The fragment stays in the browser. Send the code in the API body only.
  const link = code ? `${origin()}/tv?target=standing-tv#${code}` : '';
  const tableLink = code ? `${origin()}/tv?target=virtual-table#${code}` : '';

  const changeLink = async (disable = false) => {
    if (status !== 'ready') return;
    const question = disable ? 'Turn off the TV link?' : 'Make a new TV code?';
    if (code && !window.confirm(`${question} Screens using the old code will go blank when they reconnect.`)) return;
    const request = ++revision.current;
    setStatus('saving');
    try {
      const change = { expected_code: code };
      const response = disable ? await apiClient.delete(path, { data: change }) : await apiClient.post(path, change);
      if (request !== revision.current) return;
      const value = linkCode(response);
      if (disable ? value !== null : !value || value === code) throw new Error('TV link change not confirmed');
      setCode(value);
      setStatus('ready');
      toast.success(disable ? 'TV link turned off' : code ? 'New TV code made' : 'TV link ready');
    } catch {
      if (request === revision.current) setStatus('unknown');
    }
  };

  const copy = async (url = link, label = 'TV link') => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(`${label} copied`);
    } catch {
      toast.error('Could not copy the link. Enter the code on the TV instead.');
    }
  };

  return (
    <section className="rq-tv-link" aria-labelledby="rq-tv-link-title" data-testid="tv-link-card">
      <div className="rq-tv-link__text">
        <h3 id="rq-tv-link-title"><Tv size={16} aria-hidden="true" /> TV link</h3>
        {status === 'unknown' ? (
          <p role="alert">Couldn’t check the current TV link. Retry before changing it.</p>
        ) : status === 'loading' ? (
          <p role="status">Checking the TV link…</p>
        ) : code ? (
          <p>Open <strong>{origin()}/tv</strong> on the other screen and enter the code. Anyone with the code can see the player display. Share it only with your group.</p>
        ) : (
          <p>Show the player display on a smart TV or someone else&apos;s computer without signing in there.</p>
        )}
      </div>
      {status === 'unknown' ? (
        <button type="button" onClick={() => setAttempt(value => value + 1)}>Retry</button>
      ) : status === 'loading' ? null : code ? (
        <div className="rq-tv-link__code-row">
          <strong className="rq-tv-link__code" aria-label={`TV code ${code.split('').join(' ')}`} data-testid="tv-link-code">{code}</strong>
          <button type="button" disabled={busy} onClick={() => copy(link, 'Standing TV link')}><Copy size={14} aria-hidden="true" /> Standing TV link</button>
          <button type="button" disabled={busy} onClick={() => copy(tableLink, 'Table link')}><Copy size={14} aria-hidden="true" /> Table link</button>
          <button type="button" onClick={() => changeLink()} disabled={busy}><RefreshCw size={14} aria-hidden="true" /> New code</button>
          <button type="button" onClick={() => changeLink(true)} disabled={busy}><X size={14} aria-hidden="true" /> Turn off</button>
        </div>
      ) : (
        <button type="button" className="rq-tv-link__make" onClick={() => changeLink()} disabled={busy} data-testid="tv-link-make">
          <Tv size={14} aria-hidden="true" /> Make TV link
        </button>
      )}
    </section>
  );
}
