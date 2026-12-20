import React from 'react';
import { clearAuthToken, getAuthToken, SESSION_STORAGE_WARNING, sessionSubject } from '@/lib/auth';
import { submitFeedback } from '@/lib/feedback';

function createErrorReference() {
  // An opaque support reference. No part comes from the error or the URL.
  return 'RQK-' + Math.random().toString(36).slice(2, 10).padEnd(8, '0').toUpperCase();
}

class AppErrorBoundary extends React.Component {
  state = { hasError: false, reportStatus: 'idle' };
  sending = false;

  static getDerivedStateFromError() {
    return { hasError: true, errorReference: createErrorReference(), reportStatus: 'idle' };
  }

  componentDidCatch() {
    this.session = getAuthToken();
    this.setState({ canReport: Boolean(sessionSubject(this.session)) });
  }

  componentWillUnmount() {
    this.session = null;
  }

  handleSendReport = async () => {
    if (this.sending || this.state.reportStatus === 'sent') return;
    const { errorReference } = this.state;
    this.sending = true;
    this.setState({ reportStatus: 'sending' });
    try {
      await submitFeedback({
        category: 'bug',
        area: 'app-error-boundary',
        title: 'App error ' + errorReference,
        message: 'Keeper could not display a screen. Error code ' + errorReference + '.',
        page_path: '',
        priority: 'urgent',
      }, this.session);
      if (this.session) this.setState({ reportStatus: 'sent' });
    } catch {
      if (this.session) this.setState({ reportStatus: 'failed' });
    } finally {
      this.sending = false;
    }
  };

  handleLogout = () => {
    if (this.session !== getAuthToken()) {
      this.setState({ canReport: false, sessionChanged: true });
      return;
    }
    this.session = null;
    if (clearAuthToken() === false) {
      this.setState({ canReport: false, storageBlocked: true });
      return;
    }
    window.location.assign('/auth');
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    const { canReport, errorReference, reportStatus } = this.state;
    const isSending = reportStatus === 'sending';
    const isSent = reportStatus === 'sent';
    return (
      <main style={styles.shell} data-testid="app-error-boundary">
        <section style={styles.card} aria-labelledby="recovery-title">
          <h1 id="recovery-title" style={styles.title} aria-live="assertive">Keeper couldn’t display this screen</h1>
          <p style={styles.copy}>Try reloading the page or returning home. Unsaved changes may be lost when you leave.</p>
          <p style={styles.code}>Error code <code>{errorReference}</code></p>
          {this.state.sessionChanged && <p role="alert">The signed-in account changed. Check the current session before logging out.</p>}
          {this.state.storageBlocked && <p role="alert">{SESSION_STORAGE_WARNING}</p>}
          <div style={styles.actions}>
            <button type="button" onClick={() => window.location.reload()} style={styles.primary}>Reload page</button>
            <button type="button" onClick={() => window.location.assign('/home')} style={styles.button}>Go home</button>
            {canReport && <button type="button" onClick={this.handleLogout} style={styles.button}>Log out</button>}
          </div>
          {canReport && (
            <>
              <p style={styles.copy}>You can send the error code and your Keeper username to the admin. The report leaves out the page address and screen contents.</p>
              <button type="button" onClick={this.handleSendReport} disabled={isSending || isSent} style={styles.button}>
                {isSent ? 'Report sent' : isSending ? 'Sending…' : 'Send report to admin'}
              </button>
              <p role="status" style={styles.status}>
                {isSent && 'Report saved for the admin.'}
                {reportStatus === 'failed' && 'Could not confirm delivery. Keep the error code and try again later.'}
              </p>
            </>
          )}
        </section>
      </main>
    );
  }
}

const button = {
  minHeight: 46, font: 'inherit', fontWeight: 700, padding: '8px 12px', cursor: 'pointer',
  background: 'var(--guild-bg-deep, #141517)', color: 'inherit',
  border: '1px solid var(--guild-muted, #9c9ca3)', borderRadius: 6,
};

const styles = {
  shell: {
    minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 16,
    background: 'var(--guild-bg-deep, #141517)', color: 'var(--guild-text, #f5f5f6)',
  },
  card: {
    width: 'min(100%, 540px)', minWidth: 0, padding: 'clamp(16px, 5vw, 30px)', overflowWrap: 'anywhere',
    background: 'var(--guild-bg, #1a1b1f)', border: '1px solid var(--guild-line)', borderRadius: 12,
  },
  title: { margin: '0 0 12px', lineHeight: 1.2, fontWeight: 800, fontSize: 'clamp(22px, 5vw, 30px)' },
  copy: { lineHeight: 1.5, margin: '0 0 14px' },
  code: { margin: '0 0 20px', fontWeight: 700, color: 'var(--guild-hi, #f5ad6b)' },
  actions: {
    display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(125px, 100%), 1fr))',
    gap: 10, marginBottom: 20,
  },
  status: { lineHeight: 1.5, margin: '12px 0 0' },
  button,
  primary: { ...button, background: 'var(--guild-accent, #f2994a)', color: '#141517', borderColor: 'transparent' },
};

export default AppErrorBoundary;
