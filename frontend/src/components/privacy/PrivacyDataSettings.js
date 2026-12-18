import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { BrainCircuit, CheckCircle2, ShieldCheck, SlidersHorizontal, XCircle } from 'lucide-react';
import {
  getRookAiConsent,
  invalidateRookAiChecks,
  ROOK_AI_CONSENT_KEY,
  grantRookAiConsent,
  refreshRookAiConsent,
  revokeRookAiConsent,
} from '@/privacy/rookAiConsent';
import { AUTH_TOKEN_KEY, AUTH_USERNAME_KEY } from '@/lib/auth';
import { ANALYTICS_KEY, getAnalyticsConsent, setAnalyticsConsent, stopAnalytics } from '@/privacy/analyticsConsent';
import '@/styles/privacyDataSettings.css';

export default function PrivacyDataSettings() {
  const [mountNode, setMountNode] = useState(null);
  const [rookAllowed, setRookAllowed] = useState(() => getRookAiConsent() === 'granted');
  const [rookBusy, setRookBusy] = useState(false);
  const [rookError, setRookError] = useState('');
  const [analyticsError, setAnalyticsError] = useState('');
  const [analyticsAllowed, setAnalyticsAllowed] = useState(() => getAnalyticsConsent() === 'granted');

  useEffect(() => {
    let cancelled = false;
    const findTarget = () => {
      if (cancelled || window.location.pathname !== '/account') {
        setMountNode(null);
        return;
      }
      // Its own slot above the Danger Zone; the page end as a fallback.
      const target = document.querySelector('.account-settings-privacy-slot')
        || document.querySelector('.account-settings-container');
      setMountNode(target);
    };

    findTarget();
    const timer = window.setInterval(findTarget, 400);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let sequence = 0;
    const syncRook = () => {
      sequence += 1;
      setRookAllowed(getRookAiConsent() === 'granted');
      setRookError('');
    };
    const syncAnalytics = () => setAnalyticsAllowed(getAnalyticsConsent() === 'granted');
    const refresh = async () => {
      if (!mountNode) return;
      syncRook();
      const read = sequence;
      try {
        const status = await refreshRookAiConsent();
        if (!cancelled && read === sequence) setRookAllowed(status.granted);
      } catch {
        if (!cancelled && read === sequence) setRookError('Could not verify Rook AI permission. Try again.');
      }
    };
    const onStorage = ({ key }) => {
      if (key === null || key === ANALYTICS_KEY) {
        if (getAnalyticsConsent() !== 'granted') stopAnalytics();
        syncAnalytics();
      }
      if (key === null || key === AUTH_TOKEN_KEY || key === AUTH_USERNAME_KEY ||
          key?.startsWith(`${ROOK_AI_CONSENT_KEY}:account:`)) {
        invalidateRookAiChecks();
        refresh();
      }
    };
    refresh();
    window.addEventListener('rqk:rook-ai-consent-changed', syncRook);
    window.addEventListener('rqk:analytics-consent-changed', syncAnalytics);
    window.addEventListener('rqk:auth-scope-changed', refresh);
    window.addEventListener('storage', onStorage);
    return () => {
      cancelled = true;
      window.removeEventListener('rqk:rook-ai-consent-changed', syncRook);
      window.removeEventListener('rqk:analytics-consent-changed', syncAnalytics);
      window.removeEventListener('rqk:auth-scope-changed', refresh);
      window.removeEventListener('storage', onStorage);
    };
  }, [mountNode]);

  if (!mountNode) return null;

  return createPortal(
    <section className="rqk-privacy-settings" aria-label="Privacy and data">
      <header className="rqk-privacy-settings__heading">
        <ShieldCheck size={20} />
        <span><strong>Privacy & Data</strong><small>Manage Rook AI for your account and analytics for this device.</small></span>
      </header>

      <div className="rqk-privacy-settings__rows">
        <article>
          <span className="rqk-privacy-settings__icon"><BrainCircuit size={18} /></span>
          <span className="rqk-privacy-settings__copy">
            <strong>Rook AI</strong>
            <small>When you ask Rook to generate something, your request and relevant saved campaign context are sent to OpenAI to create the response. Passwords are not included.</small>
          </span>
          <span className="rqk-privacy-settings__status" data-on={rookAllowed ? 'true' : 'false'}>
            {rookAllowed ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
            {rookAllowed ? 'Allowed' : 'Ask first'}
          </span>
          <button
            type="button"
            className="rqk-privacy-settings__button"
            disabled={rookBusy}
            aria-busy={rookBusy ? 'true' : 'false'}
            onClick={async () => {
              setRookBusy(true);
              setRookError('');
              try {
                const status = rookAllowed
                  ? await revokeRookAiConsent()
                  : await grantRookAiConsent();
                setRookAllowed(status.granted === true);
              } catch {
                setRookError('Rook AI permission was not changed. Try again.');
              } finally {
                setRookBusy(false);
              }
            }}
          >
            {rookBusy ? 'Saving…' : rookAllowed ? 'Revoke Rook AI consent' : 'Allow Rook AI'}
          </button>
          {rookError && <small role="alert">{rookError}</small>}
        </article>

        <article>
          <span className="rqk-privacy-settings__icon"><SlidersHorizontal size={18} /></span>
          <span className="rqk-privacy-settings__copy">
            <strong>Usage analytics</strong>
            <small>Optional product analytics help measure how Rookie is used. They are off by default. Session recording is disabled. You can withdraw analytics permission at any time.</small>
          </span>
          <span className="rqk-privacy-settings__status" data-on={analyticsAllowed ? 'true' : 'false'}>
            {analyticsAllowed ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
            {analyticsAllowed ? 'Allowed' : 'Off'}
          </span>
          <button
            type="button"
            className="rqk-privacy-settings__button"
            onClick={() => {
              const grant = !analyticsAllowed;
              if (grant && !window.confirm('Allow optional usage analytics on this device? This sends product-usage events to PostHog.')) return;
              if (!setAnalyticsConsent(grant ? 'granted' : '')) {
                setAnalyticsError('Could not save this preference. Check your browser storage settings and try again.');
                return;
              }
              setAnalyticsError('');
              if (grant) window.location.reload();
            }}
          >
            {analyticsAllowed ? 'Turn analytics off' : 'Allow analytics'}
          </button>
          {analyticsError && <small role="alert">{analyticsError}</small>}
        </article>
      </div>

      <p className="rqk-privacy-settings__note">
        Rook AI permission is saved to your signed-in account. Analytics permission is stored on this device. Account deletion remains available below in the Danger Zone.
      </p>
    </section>,
    mountNode
  );
}
