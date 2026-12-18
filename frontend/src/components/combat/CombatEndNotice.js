import React, { useEffect, useRef } from 'react';
import './CombatEndNotice.css';

// Keep the sticky toolbar usable. A floating toast can cover End combat and
// pause its own dismissal when the mouse is still over the button.
export default function CombatEndNotice({ message, onRetry, onDismiss }) {
  const notice = useRef(null);
  useEffect(() => {
    notice.current?.focus({ preventScroll: true });
    notice.current?.scrollIntoView?.({ block: 'nearest' });
  }, [message]);

  return (
    <section className="combat-end-notice" ref={notice} tabIndex={-1} aria-label="Combat save problem">
      <div role="alert">
        <strong>Combat is still open</strong>
        <p>{message}</p>
      </div>
      <div className="combat-end-notice__actions">
        <button type="button" onClick={onDismiss}>Keep playing</button>
        <button type="button" onClick={onRetry}>Retry ending combat</button>
      </div>
    </section>
  );
}
