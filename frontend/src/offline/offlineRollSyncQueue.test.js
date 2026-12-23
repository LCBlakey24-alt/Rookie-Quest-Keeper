import {
  listPendingRolls,
  queuePendingRoll,
  removePendingRoll,
} from './offlineRollSyncQueue';

jest.mock('@/offline/offlineApiCache', () => ({ getOfflineDataScope: jest.fn(() => 'account:player-a') }));
const { getOfflineDataScope } = require('@/offline/offlineApiCache');

const event = (id, total = 17) => ({
  id,
  client_event_id: id,
  actor_type: 'player',
  character_id: 'char-a',
  total,
  rolls: [{ sides: 20, result: total }],
});

beforeEach(() => {
  localStorage.clear();
  getOfflineDataScope.mockReset();
  getOfflineDataScope.mockReturnValue('account:player-a');
});

test('pending rolls are isolated to the signed-in account', () => {
  queuePendingRoll({ campaignId: 'camp-a', event: event('roll-a-1') });
  getOfflineDataScope.mockReturnValue('account:player-b');
  queuePendingRoll({ campaignId: 'camp-a', event: event('roll-b-1') });

  expect(listPendingRolls().map(record => record.event.client_event_id)).toEqual(['roll-b-1']);
  expect(listPendingRolls('account:player-a')).toEqual([]);
  getOfflineDataScope.mockReturnValue('account:player-a');
  expect(listPendingRolls().map(record => record.event.client_event_id)).toEqual(['roll-a-1']);
});

test('queueing the same client event id updates one durable record rather than duplicating it', () => {
  const first = queuePendingRoll({ campaignId: 'camp-a', event: event('roll-same-1', 12) });
  const second = queuePendingRoll({ campaignId: 'camp-a', event: event('roll-same-1', 12) });

  expect(second.key).toBe(first.key);
  expect(listPendingRolls()).toHaveLength(1);
});

test('removing a delivered record leaves unrelated pending rolls intact', () => {
  const delivered = queuePendingRoll({ campaignId: 'camp-a', event: event('roll-a-1') });
  queuePendingRoll({ campaignId: 'camp-a', event: event('roll-a-2') });

  removePendingRoll(delivered.key);

  expect(listPendingRolls().map(record => record.event.client_event_id)).toEqual(['roll-a-2']);
});

test('ambiguous old rolls are preserved and a different account cannot read or delete pending work', () => {
  const key = 'rqk.rollSync.v1.user%3Afixture.table.pending';
  localStorage.setItem(key, JSON.stringify({ key, scope: 'user:fixture', campaignId: 'table', event: event('pending') }));
  const first = queuePendingRoll({ campaignId: 'table', event: event('roll-a-1') });
  expect(listPendingRolls()).toEqual([first]);
  getOfflineDataScope.mockReturnValue('account:player-b');
  expect(listPendingRolls()).toEqual([]);
  expect(removePendingRoll(first.key)).toBe(false);
  expect(queuePendingRoll({ scope: first.scope, campaignId: 'table', event: event('roll-a-1') })).toBeNull();
  expect(removePendingRoll(key)).toBe(false);
  expect(localStorage.getItem(key)).toBeTruthy();
  getOfflineDataScope.mockReturnValue('account:player-a');
  expect(listPendingRolls()).toEqual([first]);
});

test('a reused roll id with a different result cannot overwrite the pending roll', () => {
  const first = queuePendingRoll({ campaignId: 'table', event: event('roll-a-1', 14) });
  expect(queuePendingRoll({ campaignId: 'table', event: event('roll-a-1', 18) })).toBeNull();
  expect(listPendingRolls()).toEqual([first]);
  localStorage.setItem(first.key, '{');
  expect(queuePendingRoll({ campaignId: 'table', event: event('roll-a-1') })).toBeNull();
  expect(localStorage.getItem(first.key)).toBe('{');
});
