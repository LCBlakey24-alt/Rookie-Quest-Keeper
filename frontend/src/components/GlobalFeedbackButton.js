import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { MessageSquare, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getAuthToken } from '@/lib/auth';
import { feedbackSection, submitFeedback } from '@/lib/feedback';
import '@/styles/globalFeedbackPlayer.css';

const rq = {
  panel: 'var(--guild-bg-deep)',
  input: 'var(--guild-bg-deep)',
  border: 'rgba(224, 126, 46,0.18)',
  borderDefault: 'rgba(224, 126, 46,0.18)',
  accent: '#f2994a',
  accentHover: '#f2994a',
  accentSoft: 'rgba(var(--guild-h3-rgb),0.10)',
  text: '#FFFFFF',
  textSecondary: '#FFFFFF',
  muted: '#FFFFFF',
};

const hiddenPaths = ['/', '/auth', '/login', '/reset-password'];
const shellExactPaths = new Set(['/home', '/characters', '/player', '/campaigns', '/admin', '/account', '/homebrew', '/uploads']);

function launcherManagedByAppShell(pathname = '') {
  if (shellExactPaths.has(pathname)) return true;
  if (/^\/campaign\/[^/]+$/.test(pathname)) return true;
  if (pathname === '/characters/new' || pathname === '/characters/import') return true;
  if (/^\/characters\/[^/]+\/edit$/.test(pathname)) return true;
  return false;
}

export default function GlobalFeedbackButton({ isAuthenticated, hideLauncher = false }) {
  const location = useLocation();
  const [open, setOpen] = useState(false);

  const shouldShow = useMemo(() => {
    if (!isAuthenticated) return false;
    if (hiddenPaths.includes(location.pathname)) return false;
    return true;
  }, [isAuthenticated, location.pathname]);

  const launcherHidden = hideLauncher || launcherManagedByAppShell(location.pathname);
  const compactLauncher = /^\/(gm-screen|combat|gm-second-screen)(\/|$)/.test(location.pathname);

  useEffect(() => {
    const openFeedback = () => setOpen(true);
    window.addEventListener('rook-feedback-open', openFeedback);
    return () => window.removeEventListener('rook-feedback-open', openFeedback);
  }, []);

  if (!shouldShow) return null;

  return (
    <>
      {!launcherHidden && (
        <button
          type="button"
          data-testid="global-feedback-btn"
          onClick={() => setOpen(true)}
          style={compactLauncher ? { ...floatingButtonStyle, minWidth: 44, minHeight: 44, padding: 0, justifyContent: 'center' } : floatingButtonStyle}
          title="Send site feedback"
          aria-label="Send site feedback"
        >
          <MessageSquare size={17} />
          {/* On the busy table screens it is a compact icon, so it never covers controls. */}
          {!compactLauncher && <span style={{ display: 'inline-block' }}>Feedback</span>}
        </button>
      )}
      {open && <FeedbackModal pagePath={location.pathname} onClose={() => setOpen(false)} />}
    </>
  );
}

function FeedbackModal({ pagePath, onClose }) {
  const session = useRef(getAuthToken());
  const pending = useRef(false);
  const screen = useRef(feedbackSection(pagePath));
  const dialog = useRef(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    if (element.showModal) element.showModal();
    else element.setAttribute('open', '');
    return () => {
      element.close?.();
      if (trigger?.isConnected) trigger.focus();
    };
  }, []);
  const [form, setForm] = useState({
    category: 'improvement',
    area: inferArea(pagePath),
    priority: 'normal',
    title: '',
    message: '',
  });
  const [saving, setSaving] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (pending.current) return;
    if (!form.title.trim() || form.title.trim().length < 3) {
      toast.error('Please add a short title');
      return;
    }
    if (!form.message.trim() || form.message.trim().length < 10) {
      toast.error('Please describe the issue or improvement in a bit more detail');
      return;
    }

    try {
      pending.current = true;
      setSaving(true);
      setError('');
      await submitFeedback({ ...form, page_path: screen.current }, session.current);
      toast.success('Feedback sent to admin');
      onClose();
    } catch {
      setError('Could not confirm delivery. Your feedback is still here.');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="rqk-feedback-dialog"
      aria-labelledby="rqk-feedback-title"
      aria-describedby="rqk-feedback-description"
      onCancel={event => {
        event.preventDefault();
        if (!pending.current) onClose();
      }}
    >
      <form onSubmit={submit} aria-busy={saving} style={modalStyle} data-testid="global-feedback-modal">
        <div style={modalHeaderStyle}>
          <div>
            <p style={eyebrowStyle}>Site Feedback</p>
            <h2 id="rqk-feedback-title" style={titleStyle}>Tell us what needs work</h2>
            <p id="rqk-feedback-description" style={subtitleStyle}>Admins receive your username, feedback and the site section below. Leave out private information.</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} style={closeButtonStyle} aria-label="Close feedback form">
            <X size={18} />
          </button>
        </div>

        <div style={pagePathStyle}>Section {screen.current || 'unspecified'}</div>

        <div style={feedbackGridStyle}>
          <label style={fieldLabelStyle}>Type
            <select disabled={saving} value={form.category} onChange={e => setForm(prev => ({ ...prev, category: e.target.value }))} style={fieldStyle}>
              <option value="improvement">Improvement</option>
              <option value="bug">Bug</option>
              <option value="feature">Feature request</option>
              <option value="confusing">Confusing area</option>
              <option value="design">Design/UI</option>
            </select>
          </label>
          <label style={fieldLabelStyle}>Priority
            <select disabled={saving} value={form.priority} onChange={e => setForm(prev => ({ ...prev, priority: e.target.value }))} style={fieldStyle}>
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
          </label>
        </div>

        <label style={fieldLabelStyle}>Area
          <input disabled={saving} maxLength={80} value={form.area} onChange={e => setForm(prev => ({ ...prev, area: e.target.value }))} style={fieldStyle} placeholder="e.g. character sheet, campaign view, notes" />
        </label>
        <label style={fieldLabelStyle}>Title
          <input data-testid="global-feedback-title-input" disabled={saving} required minLength={3} value={form.title} onChange={e => setForm(prev => ({ ...prev, title: e.target.value }))} style={fieldStyle} placeholder="Short summary" maxLength={120} />
        </label>
        <label style={fieldLabelStyle}>What happened or what should improve?
          <textarea data-testid="global-feedback-message-input" disabled={saving} required minLength={10} value={form.message} onChange={e => setForm(prev => ({ ...prev, message: e.target.value }))} style={{ ...fieldStyle, minHeight: 112, resize: 'vertical' }} placeholder="Describe what happened, what you expected, or what would make this better..." maxLength={2000} />
        </label>

        {error && <p role="alert">{error}</p>}
        <div style={modalActionsStyle}>
          <Button type="button" onClick={onClose} disabled={saving} className="btn-outline">Cancel</Button>
          <Button data-testid="global-submit-feedback-btn" type="submit" disabled={saving} className="btn-primary">
            {saving ? 'Sending...' : 'Send Feedback'}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

function inferArea(pathname) {
  if (pathname.startsWith('/characters')) return 'character sheet';
  if (pathname.startsWith('/campaign')) return 'campaign tools';
  if (pathname.startsWith('/gm-screen')) return 'gm screen';
  if (pathname.startsWith('/player')) return 'player dashboard';
  if (pathname.startsWith('/admin')) return 'admin';
  if (pathname.startsWith('/account')) return 'account';
  if (pathname.startsWith('/homebrew')) return 'homebrew workshop';
  if (pathname.startsWith('/home')) return 'dashboard';
  return 'general';
}

const floatingButtonStyle = {
  position: 'fixed',
  right: '18px',
  bottom: '18px',
  zIndex: 1450,
  display: 'inline-flex',
  alignItems: 'center',
  gap: '7px',
  minHeight: '40px',
  padding: '0 11px',
  background: 'var(--guild-panel)',
  color: rq.text,
  border: `1px solid ${rq.accent}`,
  borderRadius: 5,
  boxShadow: 'none',
  fontWeight: 850,
  cursor: 'pointer',
};
const modalStyle = { width: 'min(600px, 100%)', maxHeight: '92dvh', overflowY: 'auto', background: rq.panel, border: `1px solid ${rq.borderDefault}`, borderRadius: 7, padding: 14, boxShadow: 'none' };
const modalHeaderStyle = { display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start', marginBottom: 7 };
const eyebrowStyle = { color: rq.text, fontSize: 10, fontWeight: 900, letterSpacing: '.1em', textTransform: 'uppercase', margin: '0 0 3px' };
const titleStyle = { color: rq.text, fontSize: 20, fontWeight: 900, margin: '0 0 5px', lineHeight: 1.08, fontFamily: 'inherit' };
const subtitleStyle = { color: rq.textSecondary, fontSize: 12, lineHeight: 1.4, margin: 0 };
const closeButtonStyle = { width: 44, minWidth: 44, height: 44, display: 'grid', placeItems: 'center', background: 'var(--guild-panel)', border: `1px solid ${rq.borderDefault}`, color: 'var(--guild-h3)', borderRadius: 5, padding: 0, cursor: 'pointer' };
const pagePathStyle = { color: rq.text, fontSize: 11, padding: '7px 8px', background: 'var(--guild-panel)', border: `1px solid ${rq.borderDefault}`, borderRadius: 5, margin: '10px 0' };
const feedbackGridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, marginTop: 10 };
const fieldLabelStyle = { display: 'flex', flexDirection: 'column', gap: 4, color: rq.text, minWidth: 0, fontSize: 13, fontWeight: 700, marginTop: 8 };
const fieldStyle = { width: '100%', minWidth: 0, boxSizing: 'border-box', minHeight: 40, background: rq.input, color: rq.text, border: `1px solid ${rq.borderDefault}`, borderRadius: 5, padding: '8px 9px', outline: 'none', boxShadow: 'none', font: 'inherit' };
const modalActionsStyle = { display: 'flex', justifyContent: 'flex-end', gap: 7, flexWrap: 'wrap', marginTop: 12 };
