import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import apiClient from '@/lib/apiClient';
import { toast } from 'sonner';
import { getOfflineDataScope } from '@/offline/offlineApiCache';
import OfflineSyncManager from './OfflineSyncManager';
import {
  listOfflineCombatClosures,
  listOfflineCombatLootSyncs,
  listOfflineCombatSyncs,
  removeOfflineCombatClose,
} from '@/offline/offlineCombatSyncQueue';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), put: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}));
jest.mock('sonner', () => ({
  toast: { warning: jest.fn(), success: jest.fn(), info: jest.fn(), error: jest.fn() },
}));
jest.mock('@/offline/offlineApiCache', () => ({ getOfflineDataScope: jest.fn() }));
jest.mock('@/offline/offlineCombatSyncQueue', () => ({
  listOfflineCombatSyncs: jest.fn().mockResolvedValue([]),
  listOfflineCombatLootSyncs: jest.fn().mockResolvedValue([]),
  listOfflineCombatClosures: jest.fn(),
  removeOfflineCombatClose: jest.fn(),
  removeOfflineCombatLootSync: jest.fn(),
  removeOfflineCombatSync: jest.fn(),
  markOfflineCombatCloseError: jest.fn(),
  markOfflineCombatConflict: jest.fn(),
  markOfflineCombatError: jest.fn(),
  markOfflineCombatLootError: jest.fn(),
  combatStateSnapshot: jest.fn(),
  combatStatesMatch: jest.requireActual('@/offline/offlineCombatSyncQueue').combatStatesMatch,
}));

const state = hp => ({
  current_hit_points: hp, temporary_hit_points: 0, conditions: [], concentrating_on: '',
  death_saves_successes: 0, death_saves_failures: 0,
});
const displayState = { mode: 'blank', sync_id: 'fixture-close', sequence: 120, payload: {} };
const savedDisplay = { status: 200, data: {
  ...displayState, campaign_id: 'campaign-1', updated_at: '2026-10-15T19:05:00Z',
} };

let queued;
beforeEach(() => {
  jest.clearAllMocks();
  getOfflineDataScope.mockReturnValue('account:gm');
  listOfflineCombatSyncs.mockResolvedValue([]);
  listOfflineCombatLootSyncs.mockResolvedValue([]);
  queued = null;
  listOfflineCombatClosures.mockImplementation(async () => queued ? [queued] : []);
  removeOfflineCombatClose.mockImplementation(async () => { queued = null; return true; });
  apiClient.get.mockResolvedValue({ data: {} });
  apiClient.delete.mockResolvedValue({ data: {} });
});

test('a stale display-close 409 does not clear a newer fight initiative queue', async () => {
  queued = {
    key: 'close-1', scope: 'account:gm', campaignId: 'campaign-1',
    displayState: { mode: 'blank', sync_id: 'old-end', sequence: 100,
      payload: { title: 'Old fight ended' } },
  };
  apiClient.put.mockRejectedValue({ response: { status: 409 } });
  render(<OfflineSyncManager />);
  await waitFor(() => expect(removeOfflineCombatClose).toHaveBeenCalledWith('close-1', expect.objectContaining({ key: 'close-1' })));
  expect(apiClient.put).toHaveBeenCalledTimes(1);
  expect(apiClient.delete).not.toHaveBeenCalled();
  expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('outdated combat display'));
});

test('legacy offline closure without a timestamped revision is discarded safely', async () => {
  queued = { key: 'legacy-close', scope: 'account:gm', campaignId: 'campaign-1',
    displayState: { mode: 'blank', payload: { title: 'Old fight ended' } } };
  render(<OfflineSyncManager />);
  await waitFor(() => expect(removeOfflineCombatClose).toHaveBeenCalledWith('legacy-close', expect.objectContaining({ key: 'legacy-close' })));
  expect(apiClient.put).not.toHaveBeenCalled();
  expect(apiClient.delete).not.toHaveBeenCalled();
  expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('Legacy combat display'));
});

test('replaying offline combat applies through the campaign, checked against its baseline', async () => {
  const { removeOfflineCombatSync } = jest.requireMock('@/offline/offlineCombatSyncQueue');
  listOfflineCombatClosures.mockResolvedValue([]);
  listOfflineCombatSyncs.mockResolvedValue([{
    key: 'combat-1', scope: 'account:gm', campaignId: 'campaign-1', characterId: 'char-9', characterName: 'Pip',
    baseState: { current_hit_points: 10 }, state: { current_hit_points: 4 }, status: 'queued',
  }]);
  apiClient.post.mockResolvedValue({ status: 200, data: { applied: true, state: state(4) } });
  render(<OfflineSyncManager />);
  await waitFor(() => expect(removeOfflineCombatSync).toHaveBeenCalledWith(
    'combat-1',
    expect.objectContaining({ key: 'combat-1' })
  ));
  const [url, body, options] = apiClient.post.mock.calls[0];
  expect(url).toBe('/campaigns/campaign-1/characters/char-9/combat-state/apply');
  expect(body).toEqual({ expected: { current_hit_points: 10 }, state: { current_hit_points: 4 } });
  expect(options.rqkExpectedAuthScope).toBe(getOfflineDataScope());
  expect(apiClient.patch).not.toHaveBeenCalled(); // never an unconditional write
});

test('a change made elsewhere between read and write is a conflict, and the change stays queued', async () => {
  const { markOfflineCombatConflict, removeOfflineCombatSync } = jest.requireMock('@/offline/offlineCombatSyncQueue');
  listOfflineCombatClosures.mockResolvedValue([]);
  listOfflineCombatSyncs.mockResolvedValue([{
    key: 'combat-1', scope: 'account:gm', campaignId: 'campaign-1', characterId: 'char-9', characterName: 'Pip',
    baseState: { current_hit_points: 10 }, state: { current_hit_points: 4 }, status: 'queued',
  }]);
  apiClient.post.mockRejectedValue({ response: { status: 409, data: { detail: { state: state(7) } } } });
  render(<OfflineSyncManager />);
  await waitFor(() => expect(markOfflineCombatConflict).toHaveBeenCalledWith(
    'combat-1',
    state(7),
    expect.any(String),
    expect.objectContaining({ key: 'combat-1' })
  ));
  expect(removeOfflineCombatSync).not.toHaveBeenCalled();
});

test('an account switch during replay stops it: nothing more is sent, removed or marked for the old account', async () => {
  const queue = jest.requireMock('@/offline/offlineCombatSyncQueue');
  listOfflineCombatClosures.mockResolvedValue([]);
  const scopeA = getOfflineDataScope();
  listOfflineCombatSyncs.mockResolvedValue([
    { key: 'a-1', scope: scopeA, campaignId: 'c', characterId: 'one', characterName: 'One', baseState: {}, state: { current_hit_points: 1 }, status: 'queued' },
    { key: 'a-2', scope: scopeA, campaignId: 'c', characterId: 'two', characterName: 'Two', baseState: {}, state: { current_hit_points: 2 }, status: 'queued' },
  ]);
  listOfflineCombatLootSyncs.mockResolvedValue([{ key: 'loot-a', scope: scopeA, campaignId: 'c', operationId: 'op', item: {} }]);
  // Account B signs in while the first request (whatever it is) is in flight.
  let first = true;
  const switchDuring = (data) => async () => {
    if (first) {
      first = false;
      getOfflineDataScope.mockReturnValue('account:player-b');
    }
    return { data };
  };
  apiClient.get.mockImplementation(switchDuring({ current_hit_points: 0 }));
  apiClient.post.mockImplementation(switchDuring({ applied: true }));
  apiClient.patch.mockResolvedValue({ data: {} });
  render(<OfflineSyncManager />);
  await waitFor(() => expect(first).toBe(false));
  await new Promise((resolve) => setTimeout(resolve, 30));
  // Nothing else goes out under B: no write, no second record, no loot.
  expect(apiClient.patch).not.toHaveBeenCalled();
  expect(apiClient.post.mock.calls.length).toBeLessThanOrEqual(1);
  expect(queue.removeOfflineCombatSync).not.toHaveBeenCalled();
  expect(queue.markOfflineCombatError).not.toHaveBeenCalled();
});

test('Apply Offline on a conflict writes only over the cloud state shown, as the queuing account', async () => {
  const queue = jest.requireMock('@/offline/offlineCombatSyncQueue');
  listOfflineCombatClosures.mockResolvedValue([]);
  listOfflineCombatSyncs.mockResolvedValue([{
    key: 'combat-1', scope: 'account:gm', campaignId: 'campaign-1', characterId: 'char-9', characterName: 'Pip', status: 'conflict',
    baseState: { current_hit_points: 10 }, serverState: { current_hit_points: 7 }, state: { current_hit_points: 4 },
  }]);
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  apiClient.post.mockRejectedValue({ response: { status: 409, data: { detail: { state: state(2) } } } });
  render(<OfflineSyncManager />);
  await waitFor(() => expect(document.querySelector('.rqk-sync-launcher')).not.toBeNull());
  fireEvent.click(document.querySelector('.rqk-sync-launcher'));
  fireEvent.click(await screen.findByRole('button', { name: /Apply Offline/ }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalled());
  const [, body, options] = apiClient.post.mock.calls[0];
  expect(body.expected).toEqual({ current_hit_points: 7 });
  expect(options.rqkExpectedAuthScope).toBe(getOfflineDataScope());
  // The cloud moved on again: still a conflict, still queued.
  await waitFor(() => expect(queue.markOfflineCombatConflict).toHaveBeenCalledWith(
    'combat-1',
    state(2),
    expect.any(String),
    expect.objectContaining({ key: 'combat-1' })
  ));
  expect(queue.removeOfflineCombatSync).not.toHaveBeenCalled();
  window.confirm.mockRestore();
});

test('stops replay when the signed-in account changes during the atomic apply', async () => {
  const { removeOfflineCombatSync } = jest.requireMock('@/offline/offlineCombatSyncQueue');
  listOfflineCombatSyncs.mockResolvedValue([{
    key: 'combat-1', scope: 'account:gm', campaignId: 'campaign-1', characterId: 'char-9',
    baseState: { current_hit_points: 10 }, state: { current_hit_points: 4 }, status: 'pending',
  }]);
  let resolveApply;
  apiClient.post.mockImplementationOnce(() => new Promise(resolve => { resolveApply = resolve; }));
  render(<OfflineSyncManager />);
  await waitFor(() => expect(resolveApply).toBeDefined());
  getOfflineDataScope.mockReturnValue('account:player');
  await act(async () => { resolveApply({ data: { applied: true } }); });
  expect(removeOfflineCombatSync).not.toHaveBeenCalled();
});

test('hides the previous account queue immediately when another tab changes auth', async () => {
  listOfflineCombatSyncs.mockResolvedValue([{
    key: 'combat-1', scope: 'account:gm', campaignId: 'campaign-1', characterId: 'char-9',
    characterName: 'Pip', status: 'conflict',
  }]);
  render(<OfflineSyncManager />);
  expect(await screen.findByText('1 Sync Conflict')).toBeInTheDocument();

  getOfflineDataScope.mockReturnValue('account:player');
  listOfflineCombatSyncs.mockImplementation(() => new Promise(() => {}));
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'dm_token' })); });
  expect(screen.queryByText('1 Sync Conflict')).not.toBeInTheDocument();
});

test('after a combat change syncs, the cached character is refreshed for the same account', async () => {
  const { removeOfflineCombatSync } = jest.requireMock('@/offline/offlineCombatSyncQueue');
  listOfflineCombatClosures.mockResolvedValue([]);
  listOfflineCombatSyncs.mockResolvedValue([{
    key: 'combat-1', scope: 'account:gm', campaignId: 'campaign-1', characterId: 'char-9', characterName: 'Pip',
    baseState: { current_hit_points: 10 }, state: { current_hit_points: 4 }, status: 'queued',
  }]);
  apiClient.post.mockResolvedValue({ status: 200, data: { applied: true, state: state(4) } });
  render(<OfflineSyncManager />);
  await waitFor(() => expect(removeOfflineCombatSync).toHaveBeenCalledWith('combat-1', expect.anything()));
  const refresh = apiClient.get.mock.calls.find(([url]) => url === '/characters/char-9');
  expect(refresh).toBeTruthy();
  expect(refresh[1].rqkExpectedAuthScope).toBe(getOfflineDataScope());
});

test('replaying a confirmed closure carries only its own battle reference to cleanup', async () => {
  const battleId = 'rqk-battle-' + 'a'.repeat(32);
  queued = { key: 'close', scope: 'account:gm', campaignId: 'campaign-1', battleId, displayState };
  apiClient.put.mockResolvedValue(savedDisplay);
  apiClient.delete.mockResolvedValue({ status: 200, data: { combat_id: battleId, deleted: 0 } });
  render(<OfflineSyncManager />);
  await waitFor(() => expect(apiClient.delete).toHaveBeenCalledWith(
    '/campaigns/campaign-1/combat-initiative/submissions',
    expect.objectContaining({ params: { combat_id: battleId } }),
  ));
});

test.each([
  ['missing', {}],
  ['unconfirmed', { applied: false, state: state(4) }],
  ['incomplete', { applied: true, state: { current_hit_points: 4 } }],
  ['wrong state', { applied: true, state: state(3) }],
])('a %s combat receipt retains the offline change', async (_label, data) => {
  const queue = jest.requireMock('@/offline/offlineCombatSyncQueue');
  const record = {
    key: 'combat-1', scope: 'account:gm', campaignId: 'campaign-1', characterId: 'char-9',
    characterName: 'Pip', baseState: state(12), state: state(4), status: 'pending',
  };
  listOfflineCombatSyncs.mockResolvedValue([record]);
  apiClient.post.mockResolvedValue({ status: 200, data });
  render(<OfflineSyncManager />);
  await waitFor(() => expect(queue.markOfflineCombatError).toHaveBeenCalledWith(
    record.key, expect.stringMatching(/could not confirm/), record,
  ));
  expect(queue.removeOfflineCombatSync).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
});

test.each(['missing', 'wrong operation', 'wrong campaign', 'saved', 'saved, then edited'])(
  'loot waits for a matching receipt (%s)', async variant => {
    const queue = jest.requireMock('@/offline/offlineCombatSyncQueue');
    const record = {
      key: 'loot', scope: 'account:gm', campaignId: 'campaign-1', operationId: 'first',
      item: { name: 'Boots', quantity: 2 },
    };
    listOfflineCombatLootSyncs.mockResolvedValue([record]);
    const data = { id: 'server', campaign_id: record.campaignId, offline_operation_id: 'first', ...record.item };
    if (variant === 'wrong operation') data.offline_operation_id = 'different';
    if (variant === 'wrong campaign') data.campaign_id = 'another';
    // An earlier reply was lost and the GM has since used and renamed the item.
    if (variant === 'saved, then edited') Object.assign(data, { name: 'Old boots', quantity: 1 });
    apiClient.post.mockResolvedValue({ status: 200, data: variant === 'missing' ? {} : data });
    render(<OfflineSyncManager />);
    if (variant.startsWith('saved')) {
      await waitFor(() => expect(queue.removeOfflineCombatLootSync).toHaveBeenCalledWith(record.key, record));
    } else {
      await waitFor(() => expect(queue.markOfflineCombatLootError).toHaveBeenCalledWith(
        record.key, expect.stringMatching(/could not confirm/), record,
      ));
      expect(queue.removeOfflineCombatLootSync).not.toHaveBeenCalled();
    }
  },
);

test.each(['display', 'initiative', 'cleanup'])('a missing %s receipt never announces a synced end', async missing => {
  const queue = jest.requireMock('@/offline/offlineCombatSyncQueue');
  const battleId = 'rqk-battle-' + 'b'.repeat(32);
  queued = { key: 'close', scope: 'account:gm', campaignId: 'campaign-1', battleId, displayState };
  apiClient.put.mockResolvedValue(missing === 'display' ? { status: 200, data: {} } : savedDisplay);
  apiClient.delete.mockResolvedValue({ status: 200, data: {
    combat_id: missing === 'initiative' ? 'other' : battleId, deleted: 0,
  } });
  removeOfflineCombatClose.mockResolvedValue(false);
  render(<OfflineSyncManager />);
  if (missing === 'cleanup') {
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(expect.stringMatching(/device/)));
  } else {
    await waitFor(() => expect(queue.markOfflineCombatCloseError).toHaveBeenCalled());
    expect(removeOfflineCombatClose).not.toHaveBeenCalled();
  }
  if (missing === 'display') expect(apiClient.delete).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
});

test('a failed local removal after Keep Cloud never reports success', async () => {
  const queue = jest.requireMock('@/offline/offlineCombatSyncQueue');
  queue.removeOfflineCombatSync.mockResolvedValueOnce(false);
  listOfflineCombatSyncs.mockResolvedValue([{
    key: 'combat-1', scope: 'account:gm', campaignId: 'campaign-1', characterId: 'char-9',
    characterName: 'Pip', status: 'conflict', baseState: state(12), serverState: state(7), state: state(4),
  }]);
  render(<OfflineSyncManager />);
  fireEvent.click(await screen.findByText('1 Sync Conflict'));
  fireEvent.click(screen.getByRole('button', { name: /keep cloud/i }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/could not clear/i)));
  expect(toast.success).not.toHaveBeenCalled();
});

test('unreadable combat changes stop replay and can be checked again without erasing data', async () => {
  listOfflineCombatSyncs.mockRejectedValueOnce(new Error('unavailable'));
  queued = { key: 'keep', scope: 'account:gm', campaignId: 'one', displayState };
  render(<OfflineSyncManager />);
  fireEvent.click(await screen.findByRole('button', { name: /check offline changes/i }));
  expect(screen.getByRole('alert')).toHaveTextContent(/could not read/i);
  expect(apiClient.put).not.toHaveBeenCalled();
  expect(removeOfflineCombatClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /retry reading/i }));
  expect(await screen.findByText('1 Offline Change')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(removeOfflineCombatClose).not.toHaveBeenCalled();
});

test('a late storage failure from another account cannot cover the current queue', async () => {
  let fail;
  listOfflineCombatSyncs.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
  render(<OfflineSyncManager />);
  getOfflineDataScope.mockReturnValue('account:next');
  await act(async () => window.dispatchEvent(new Event('rqk:auth-scope-changed')));
  await act(async () => fail(new Error('previous storage error')));
  expect(screen.queryByRole('button', { name: /check offline changes/i })).toBeNull();
});

test('refreshing the list for the same account does not drop a sync that is starting', async () => {
  const queue = jest.requireMock('@/offline/offlineCombatSyncQueue');
  render(<OfflineSyncManager />);
  await act(async () => {});
  const record = {
    key: 'loot', scope: 'account:gm', campaignId: 'campaign-1', operationId: 'first',
    item: { name: 'Boots', quantity: 2 },
  };
  let finishFirstRead;
  listOfflineCombatLootSyncs
    .mockImplementationOnce(() => new Promise(resolve => { finishFirstRead = () => resolve([record]); }))
    .mockResolvedValue([record]);
  apiClient.post.mockResolvedValue({ status: 200, data: {
    id: 'server', campaign_id: record.campaignId, offline_operation_id: 'first', ...record.item,
  } });
  await act(async () => window.dispatchEvent(new Event('online')));
  await act(async () => window.dispatchEvent(new Event('rqk:auth-scope-changed')));
  await act(async () => finishFirstRead());
  await waitFor(() => expect(queue.removeOfflineCombatLootSync).toHaveBeenCalledWith(record.key, record));
  expect(apiClient.post).toHaveBeenCalledTimes(1);
});
