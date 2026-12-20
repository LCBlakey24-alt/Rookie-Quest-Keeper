import React from 'react';
import { useParams } from 'react-router-dom';
import SecondScreenQuickRemote from '@/components/gm/SecondScreenQuickRemote';

export default function SecondScreenRemotePage() {
  const { campaignId } = useParams();
  return (
    <main className="rqk-remote-page" style={pageStyle} data-testid="second-screen-remote-page">
      <SecondScreenQuickRemote campaignId={campaignId} />
    </main>
  );
}

const pageStyle = {
  minHeight: '100dvh',
  background: 'var(--guild-sky)',
  color: 'var(--guild-text)',
  padding: 'clamp(10px, 2vw, 24px)',
  paddingBottom: 'calc(24px + env(safe-area-inset-bottom, 0px))',
  gridTemplateColumns: 'minmax(0, 1fr)',
  display: 'grid',
  alignContent: 'start',
  gap: 12,
  fontFamily: 'var(--guild-font-display)',
};
