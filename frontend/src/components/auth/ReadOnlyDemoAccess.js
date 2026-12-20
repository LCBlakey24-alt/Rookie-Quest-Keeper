import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import AdultDeclaration from '@/components/auth/AdultDeclaration';
import '../AuthDemoAccess.css';

const GOOGLE_CLIENT_ID = String(process.env.REACT_APP_GOOGLE_CLIENT_ID || '').trim();
const GOOGLE_SCRIPT_ID = 'rqk-google-identity-services';

function loadGoogleIdentityScript() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google);

  return new Promise((resolve, reject) => {
    const existing = document.getElementById(GOOGLE_SCRIPT_ID);
    const script = existing || document.createElement('script');
    const cleanup = () => {
      window.clearTimeout(timer);
      script.removeEventListener('load', handleLoad);
      script.removeEventListener('error', handleError);
    };
    const handleError = () => {
      cleanup();
      script.remove();
      reject(new Error('Could not load Google Identity Services'));
    };
    const handleLoad = () => {
      if (!window.google?.accounts?.id) return handleError();
      cleanup();
      resolve(window.google);
    };
    const timer = window.setTimeout(handleError, 12000);
    script.addEventListener('load', handleLoad);
    script.addEventListener('error', handleError);
    if (!existing) {
      script.id = GOOGLE_SCRIPT_ID;
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
  });
}

export default function ReadOnlyDemoAccess({ requestSignIn }) {
  const buttonRef = useRef(null);
  const panel = useRef(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [pendingCredential, setPendingCredential] = useState('');
  const [rookieName, setRookieName] = useState('');
  const [adultSelfAttested, setAdultSelfAttested] = useState(false);
  const [googleState, setGoogleState] = useState('loading');
  const [attempt, setAttempt] = useState(0);

  const exchangeGoogleCredential = useCallback(async (credential, username = '', adultConfirmed = false) => {
    const current = panel.current;
    if (!current || current.busy || !credential) return;
    const stillOpen = () => panel.current === current && current.details?.open !== false;
    if (!stillOpen()) return;
    current.busy = true;
    setGoogleLoading(true);
    if (!username) setAdultSelfAttested(false);
    try {
      const payload = { credential };
      if (username) {
        payload.username = username;
        payload.adult_self_attested = adultConfirmed;
      }
      const reply = await requestSignIn('google', payload, stillOpen);
      if (stillOpen() && reply?.requires_username) {
        setAdultSelfAttested(false);
        setPendingCredential(credential);
        setRookieName(reply.suggested_username);
      }
    } finally {
      current.busy = false;
      if (stillOpen()) setGoogleLoading(false);
    }
  }, [requestSignIn]);

  useEffect(() => {
    const button = buttonRef.current;
    if (!GOOGLE_CLIENT_ID || !button) return undefined;
    const current = { details: button.closest('details'), busy: false };
    panel.current = current;
    let observer;
    let lastWidth;
    const failed = () => {
      if (panel.current === current) setGoogleState('failed');
    };
    loadGoogleIdentityScript()
      .then((google) => {
        if (panel.current !== current) return;
        google.accounts.id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: (reply) => {
            if (panel.current === current) exchangeGoogleCredential(reply?.credential);
          },
          auto_select: false,
          cancel_on_tap_outside: true,
        });

        // Google renders a fixed-width iframe. Fit the space available
        // after card padding, including after a phone changes orientation.
        const render = () => {
          if (panel.current !== current) return;
          const width = Math.min(320, button.clientWidth || 240);
          if (width === lastWidth) return;
          lastWidth = width;
          button.replaceChildren();
          try {
            google.accounts.id.renderButton(button, {
              type: 'standard', theme: 'outline', size: 'large',
              text: 'continue_with', shape: 'pill', logo_alignment: 'left', width,
            });
            setGoogleState('ready');
          } catch { failed(); }
        };
        render();
        if (typeof ResizeObserver === 'function') {
          observer = new ResizeObserver(render);
          observer.observe(button);
        }
      })
      .catch(failed);

    return () => {
      panel.current = null;
      observer?.disconnect();
      try { window.google?.accounts?.id?.cancel(); } catch {}
    };
  }, [attempt, exchangeGoogleCredential]);

  const startOver = () => {
    setPendingCredential('');
    setRookieName('');
    setAdultSelfAttested(false);
    setGoogleState('loading');
    setAttempt(count => count + 1);
  };

  const finishGoogleSignup = async (event) => {
    event.preventDefault();
    const username = rookieName.trim();

    if (!username) {
      toast.error('Choose a Rookie name to finish your account');
      return;
    }

    if (!adultSelfAttested) {
      toast.error('You must confirm you are at least 18 before creating a new account.');
      return;
    }

    await exchangeGoogleCredential(pendingCredential, username, adultSelfAttested);
  };

  return (
    <>
      {GOOGLE_CLIENT_ID && (
        <section className="rqk-google-access" aria-label="Sign in with Google">
          <div className="rqk-google-access__copy">
            <span className="rqk-google-access__eyebrow">Fast sign in</span>
            <strong>Continue with Google</strong>
            <p>Use your Google account, then keep the same Rookie Quest characters, campaigns, and table tools.</p>
          </div>

          <div hidden={Boolean(pendingCredential)}>
            <div
              ref={buttonRef}
              className="rqk-google-access__official-button"
              aria-busy={googleLoading || googleState === 'loading'}
            />
            {googleState === 'loading' && <p role="status">Preparing Google sign-in…</p>}
            {googleState === 'failed' && (
              <>
                <p role="status">Google sign-in is unavailable. Try again or use your Keeper password above.</p>
                <button type="button" className="rqk-auth-secondary" onClick={startOver}>
                  Retry Google sign-in
                </button>
              </>
            )}
          </div>
          {pendingCredential && (
            <form className="rqk-google-access__nickname" onSubmit={finishGoogleSignup}>
              <label htmlFor="google-rookie-name">
                <span>Choose your Rookie name</span>
                <small>This is what your table sees. You only need to choose it once.</small>
              </label>
              <input
                id="google-rookie-name"
                type="text"
                value={rookieName}
                onChange={(event) => setRookieName(event.target.value)}
                minLength={3}
                maxLength={24}
                pattern="[A-Za-z0-9_\-]+"
                autoComplete="username"
                disabled={googleLoading}
                required
              />
              <AdultDeclaration
                id="google-adult-attestation"
                checked={adultSelfAttested}
                disabled={googleLoading}
                onChange={setAdultSelfAttested}
              >
                I confirm that I am aged 18 or over. Public account creation is currently for adults only.
              </AdultDeclaration>
              <button type="submit" disabled={googleLoading}>
                {googleLoading ? 'Finishing account…' : 'Finish Google sign in'}
              </button>
              <button type="button" disabled={googleLoading} onClick={startOver}>
                Choose a different Google account
              </button>
            </form>
          )}

          <div className="rqk-google-access__divider" aria-hidden="true">
            <span>or explore without signing in</span>
          </div>
        </section>
      )}

      <section className="rqk-demo-access" aria-label="Read-only demo account">
        <div className="rqk-demo-access__copy">
          <span className="rqk-demo-access__eyebrow">No account needed</span>
          <strong>Explore the demo first</strong>
          <p>
            Open sample characters, campaigns, player tools, and GM pages without signing in.
            Demo Mode is read-only, so nothing can be saved, edited, or deleted.
          </p>
        </div>
        <a className="rqk-demo-access__button" href="/home?demo=1" data-testid="demo-access-btn">
          <Sparkles size={16} aria-hidden="true" />
          <span>Explore read-only demo</span>
        </a>
      </section>
    </>
  );
}
