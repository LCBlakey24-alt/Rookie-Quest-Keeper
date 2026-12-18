import apiClient from '@/lib/apiClient';
import { currentDisplayAccount, loadDisplayState, publishDisplayState, reconcileRejectedDisplayState } from '@/lib/liveDisplayBus';

/**
 * Publish a display state locally first, then report whether the campaign API
 * accepted the same state for other devices. This is intentionally separate
 * from publishCampaignDisplayState, whose tolerant return contract is relied
 * on by Combat/offline flows.
 */
export async function publishCampaignDisplayStateWithStatus(campaignId, state) {
  const publishingAccount = currentDisplayAccount();
  publishDisplayState(campaignId, state, publishingAccount);

  try {
    const response = await apiClient.put(`/campaigns/${campaignId}/display-state`, state);
    const remoteState = response?.data;
    if (!publishingAccount || currentDisplayAccount() !== publishingAccount) {
      return { state, remoteSynced: false, staleAccount: true };
    }
    // Only the matching campaign write can confirm this reveal. Never
    // rebroadcast a malformed response under the current campaign.
    if (!state.sync_id || remoteState?.sync_id !== state.sync_id ||
        remoteState.campaign_id !== campaignId || remoteState.mode !== state.mode ||
        !remoteState.payload || typeof remoteState.payload !== 'object' || Array.isArray(remoteState.payload)) {
      return { state, remoteSynced: false, unconfirmed: true };
    }
    // The server accepted this request, but another GM action may already
    // have been published optimistically while its response was in flight.
    // Do not roll the second screen back to this older acknowledged reveal.
    const latestLocal = loadDisplayState(campaignId, publishingAccount);
    const remoteSequence = Number(remoteState.sequence || state.sequence || 0);
    if (latestLocal?.sync_id !== state.sync_id &&
        Number(latestLocal?.sequence || 0) > remoteSequence) {
      return { state: latestLocal, remoteSynced: false, pendingNewer: true };
    }
    publishDisplayState(campaignId, remoteState, publishingAccount);
    return { state: remoteState, remoteSynced: true };
  } catch (error) {
    if (Number(error?.response?.status) === 409) {
      const reconciledState = await reconcileRejectedDisplayState(campaignId, publishingAccount);
      return { state: reconciledState || state, remoteSynced: false, conflict: true, error };
    }
    return { state, remoteSynced: false, error };
  }
}

export default publishCampaignDisplayStateWithStatus;
