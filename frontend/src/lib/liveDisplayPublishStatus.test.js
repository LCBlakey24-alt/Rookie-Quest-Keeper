import apiClient from '@/lib/apiClient';
import { currentDisplayAccount, readStoredDisplayState, publishDisplayState, reconcileRejectedDisplayState } from '@/lib/liveDisplayBus';
import { publishCampaignDisplayStateWithStatus } from './liveDisplayPublishStatus';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: { put: jest.fn() },
}));

jest.mock('@/lib/liveDisplayBus', () => ({
  ...jest.requireActual('@/lib/liveDisplayBus'),
  currentDisplayAccount: jest.fn(),
  publishDisplayState: jest.fn(),
  readStoredDisplayState: jest.fn(),
  reconcileRejectedDisplayState: jest.fn(),
}));

describe('publishCampaignDisplayStateWithStatus', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    currentDisplayAccount.mockReturnValue('account-a');
    readStoredDisplayState.mockReturnValue(null);
  });

  test('publishes locally first and reports a successful remote sync', async () => {
    const state = { sync_id: 'state-1', sequence: 2, mode: 'title', payload: { title: 'Reveal' } };
    const remoteState = { ...state, campaign_id: 'campaign-1', updated_at: '2026-11-08T19:00:00.000Z' };
    apiClient.put.mockResolvedValue({ status: 200, data: remoteState });

    const result = await publishCampaignDisplayStateWithStatus('campaign-1', state);

    expect(publishDisplayState).toHaveBeenNthCalledWith(1, 'campaign-1', state, 'account-a');
    expect(apiClient.put).toHaveBeenCalledWith('/campaigns/campaign-1/display-state', state, { rqkExpectedAuthScope: 'user:account-a' });
    expect(publishDisplayState).toHaveBeenNthCalledWith(2, 'campaign-1', remoteState, 'account-a');
    expect(result).toEqual({ state: remoteState, remoteSynced: true });
  });

  test('keeps the local publish and reports remoteSynced false when the API fails', async () => {
    const state = { sync_id: 'state-2', mode: 'image', payload: { title: 'Map' } };
    const error = new Error('offline');
    apiClient.put.mockRejectedValue(error);

    const result = await publishCampaignDisplayStateWithStatus('campaign-1', state);

    expect(publishDisplayState).toHaveBeenCalledTimes(1);
    expect(publishDisplayState).toHaveBeenCalledWith('campaign-1', state, 'account-a');
    expect(result).toEqual({ state, remoteSynced: false, error });
  });

  test('a delayed successful ACK cannot overwrite a newer local GM reveal', async () => {
    const olderState = { sync_id: 'old-warning', sequence: 100, mode: 'battle-start' };
    const newerState = { sync_id: 'new-combat', sequence: 101, mode: 'combat' };
    const delayedServerState = { ...olderState, campaign_id: 'campaign-1', payload: {}, updated_at: '2026-11-08T19:00:00.000Z' };
    readStoredDisplayState.mockReturnValue(newerState);
    apiClient.put.mockResolvedValueOnce({ status: 200, data: delayedServerState });

    const result = await publishCampaignDisplayStateWithStatus('campaign-1', olderState);

    expect(result).toEqual({ state: newerState, remoteSynced: false, pendingNewer: true });
    expect(publishDisplayState).toHaveBeenCalledTimes(1);
    expect(publishDisplayState).toHaveBeenCalledWith('campaign-1', olderState, 'account-a');
  });

  test.each([{ campaign_id: 'another' }, { sync_id: 'different' }, { mode: 'combat' }, { payload: null }])(
    'does not confirm or rebroadcast an invalid reply %p', async invalid => {
      const state = { sync_id: 'this', sequence: 42, updated_at: '2026-11-08T19:00:00.000Z', mode: 'image', payload: { caption: 'City' } };
      apiClient.put.mockResolvedValueOnce({ status: 200, data: { ...state, campaign_id: 'campaign-1', ...invalid } });
      const result = await publishCampaignDisplayStateWithStatus('campaign-1', state);
      expect(result).toMatchObject({ remoteSynced: false, unconfirmed: true });
      expect(publishDisplayState).toHaveBeenCalledTimes(1);
    },
  );

  test('a server 409 reports a conflict and refreshes from authoritative state', async () => {
    const proposed = { sync_id: 'old-battle-start', sequence: 100, mode: 'battle-start' };
    const authoritative = { sync_id: 'current-combat', sequence: 101, mode: 'combat' };
    const conflict = Object.assign(new Error('stale revision'), { response: { status: 409 } });
    apiClient.put.mockRejectedValueOnce(conflict);
    reconcileRejectedDisplayState.mockResolvedValueOnce(authoritative);

    const result = await publishCampaignDisplayStateWithStatus('campaign-1', proposed);

    expect(reconcileRejectedDisplayState).toHaveBeenCalledWith('campaign-1', 'account-a', expect.objectContaining({
      superseded: false, syncId: proposed.sync_id,
    }));
    expect(result).toEqual({
      state: authoritative,
      remoteSynced: false,
      conflict: true,
      error: conflict,
    });
    expect(publishDisplayState).toHaveBeenCalledTimes(1);
  });

  test('does not publish an old account response after a sign-in switch', async () => {
    const state = { sync_id: 'state-a', mode: 'title', payload: { title: 'Account A only' } };
    let answer;
    apiClient.put.mockReturnValue(new Promise(resolve => { answer = resolve; }));

    const pending = publishCampaignDisplayStateWithStatus('campaign-1', state);
    currentDisplayAccount.mockReturnValue('account-b');
    answer({ data: { ...state, sequence: 2 } });

    await expect(pending).resolves.toEqual({ state, remoteSynced: false, staleAccount: true });
    expect(publishDisplayState).toHaveBeenCalledTimes(1);
    expect(publishDisplayState).toHaveBeenCalledWith('campaign-1', state, 'account-a');
  });
});
