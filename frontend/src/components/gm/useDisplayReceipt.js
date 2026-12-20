import { useEffect } from 'react';
import apiClient from '@/lib/apiClient';
import { acknowledgePlayerDisplayState } from '@/lib/liveDisplayBus';

const RECEIPT_MS = 10000;

/** Confirm only the committed, unobstructed scene on this display. Never
 * report delivery just because the transport received an event. */
export default function useDisplayReceipt({ tvCode, campaignId, account, state, target, visible }) {
  const syncId = state?.sync_id;
  const version = state?.updated_at;
  useEffect(() => {
    if (!visible || !syncId || !version || (!tvCode && (!account || !campaignId))) return undefined;
    let pending = false;
    const confirm = async () => {
      if (pending || document.visibilityState === 'hidden') return;
      pending = true;
      const receipt = { sync_id: syncId, updated_at: version, display_target: target };
      try {
        if (tvCode) await apiClient.post('/tv/display-state/ack', { code: tvCode, ...receipt });
        else await acknowledgePlayerDisplayState(campaignId, receipt, window, account);
      } catch {
        // Leave the scene visible during an outage. The GM sees no confirmation.
      } finally {
        pending = false;
      }
    };
    confirm();
    const timer = window.setInterval(confirm, RECEIPT_MS);
    return () => window.clearInterval(timer);
  }, [tvCode, campaignId, account, visible, syncId, version, target]);
}
