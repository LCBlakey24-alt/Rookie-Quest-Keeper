import apiClient from '@/lib/apiClient';
import {
  currentDisplayAccount, isAcceptedDisplayWrite, newerDisplayRevision,
  publishDisplayState, readStoredDisplayState, reconcileRejectedDisplayState, trackDisplayWrite,
} from '@/lib/liveDisplayBus';

/**
 * Publish a display state locally first, then report whether the campaign API
 * accepted the same state for other devices. This is intentionally separate
 * from publishCampaignDisplayState, whose tolerant return contract is relied
 * on by Combat/offline flows.
 */
export async function publishCampaignDisplayStateWithStatus(campaignId, state) {
  const publishingAccount = currentDisplayAccount();
  const stale = { state, remoteSynced: false, staleAccount: true };
  if (!campaignId || !publishingAccount) return stale;
  const write = trackDisplayWrite(campaignId, publishingAccount, state);
  try {
    publishDisplayState(campaignId, state, publishingAccount);
    const response = await apiClient.put(`/campaigns/${campaignId}/display-state`, state, {
      rqkExpectedAuthScope: `user:${publishingAccount}`,
    });
    if (currentDisplayAccount() !== publishingAccount) return stale;
    if (!isAcceptedDisplayWrite(response, campaignId, state)) {
      return { state, remoteSynced: false, unconfirmed: true };
    }
    const remoteState = response.data;
    const latestLocal = readStoredDisplayState(campaignId, publishingAccount);
    if (write.superseded || newerDisplayRevision(latestLocal, state, remoteState)) {
      return { state: latestLocal || state, remoteSynced: false, pendingNewer: true };
    }
    publishDisplayState(campaignId, remoteState, publishingAccount);
    return { state: remoteState, remoteSynced: true };
  } catch (error) {
    if (error?.rqkAuthScopeChanged || currentDisplayAccount() !== publishingAccount) return stale;
    if (write.superseded) return { state, remoteSynced: false, pendingNewer: true };
    if (Number(error?.response?.status) === 409) {
      const reconciledState = await reconcileRejectedDisplayState(campaignId, publishingAccount, write);
      if (currentDisplayAccount() !== publishingAccount) return stale;
      return { state: reconciledState || state, remoteSynced: false, conflict: true, error };
    }
    return { state, remoteSynced: false, error };
  } finally {
    write.finish();
  }
}

export default publishCampaignDisplayStateWithStatus;
