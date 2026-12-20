import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { describeLiveLoadErrors } from '@/data/livePlayLoaders';

export default function LiveDataWarning({ errors = [], onRetry, compact = false }) {
  if (!errors.length) return null;
  const failed = describeLiveLoadErrors(errors);

  return (
    <div role="alert" data-testid="live-data-warning" style={{
      display: 'flex',
      alignItems: compact ? 'center' : 'flex-start',
      justifyContent: 'space-between',
      gap: 12,
      padding: compact ? '8px 10px' : '10px 12px',
      border: '1px solid rgba(var(--guild-h1-rgb),0.45)',
      background: 'var(--guild-select)',
      color: 'var(--rq-text-primary, #fff)',
      fontSize: 12,
      lineHeight: 1.4,
    }}>
      <span style={{ display: 'flex', gap: 8, alignItems: 'flex-start', minWidth: 0 }}>
        <AlertTriangle size={16} color="var(--guild-accent)" style={{ marginTop: 1, flex: '0 0 auto' }} />
        <span>
          <strong>Some Live Play data could not load.</strong>{' '}
          Could not refresh {failed}. Showing earlier data where available. Some sections may be incomplete.
        </span>
      </span>
      {onRetry && (
        <button type="button" onClick={onRetry} style={{
          display: 'inline-flex', alignItems: 'center', gap: 5, flex: '0 0 auto', minHeight: 44,
          border: '1px solid rgba(var(--guild-h3-rgb),0.45)', background: 'var(--guild-bg)', color: 'var(--guild-text)',
          padding: '6px 9px', fontWeight: 800, cursor: 'pointer',
        }}>
          <RefreshCw size={13} /> Retry
        </button>
      )}
    </div>
  );
}
