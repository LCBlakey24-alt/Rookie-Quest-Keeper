/**
 * One player action, one roll: the client side of roll de-duplication.
 *
 * The server records a roll once per (campaign, account, client_event_id).
 * These tests pin what the client must do for that to hold: give each roll
 * one id, send that same id on every retry, retry only when retrying can
 * help, and never append the same roll to local history twice.
 */
import {
  buildEndSessionStats,
  flushPendingRemoteRolls,
  normaliseRollEvent,
  recordRemoteRoll,
  recordSessionRoll,
} from './sessionRollStats';

jest.mock('./apiClient', () => ({
  __esModule: true,
  default: { post: jest.fn(), get: jest.fn() },
}));
jest.mock('./liveDisplayBus', () => ({ loadDisplayState: jest.fn(() => null), isOfflineResponse: response => response?.rqkOffline }));
jest.mock('@/offline/offlineApiCache', () => ({ getOfflineDataScope: jest.fn(() => 'account:player-a') }));
jest.mock('@/offline/offlineRollSyncQueue', () => ({
  listPendingRolls: jest.fn(() => []),
  queuePendingRoll: jest.fn(({ scope, campaignId, event }) => ({
    key: `${scope}:${campaignId}:${event.client_event_id}`,
    scope,
    campaignId,
    event,
  })),
  removePendingRoll: jest.fn(),
}));
const { loadDisplayState } = require('./liveDisplayBus');
const apiClient = require('./apiClient').default;
const { getOfflineDataScope } = require('@/offline/offlineApiCache');
const {
  listPendingRolls,
  queuePendingRoll,
  removePendingRoll,
} = require('@/offline/offlineRollSyncQueue');

const CAMPAIGN = 'synthetic-campaign';
const roll = (extra = {}) => ({
  actor_type: 'player',
  character_id: 'char-a',
  label: 'Stealth',
  total: 17,
  modifier: 3,
  rolls: [{ sides: 20, result: 14 }],
  ...extra,
});

const acceptRoll = (_path, event, extra = {}) => ({
  status: 200,
  data: {
    id: 'roll-server', user_id: 'player-a', campaign_id: CAMPAIGN, client_event_id: event.client_event_id,
    actor_type: event.actor_type, character_id: event.character_id, ...extra,
  },
});

// Let each retry's wait elapse and its promise chain settle.
async function settle(rounds = 10) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
    await Promise.resolve();
    jest.advanceTimersByTime(2000);
  }
}

async function settleMicrotasks(rounds = 12) {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve();
}

function signIn(sub) {
  localStorage.setItem('dm_token', ['fixture', btoa(JSON.stringify({ sub })), 'fixture'].join('.'));
  getOfflineDataScope.mockReturnValue('account:' + sub.toLowerCase());
}

beforeEach(() => {
  localStorage.clear();
  apiClient.post.mockReset();
  loadDisplayState.mockReset();
  loadDisplayState.mockReturnValue(null);
  getOfflineDataScope.mockReset();
  signIn('player-a');
  listPendingRolls.mockReset();
  listPendingRolls.mockReturnValue([]);
  queuePendingRoll.mockReset();
  queuePendingRoll.mockImplementation(({ scope, campaignId, event }) => ({
    key: `${scope}:${campaignId}:${event.client_event_id}`,
    scope,
    campaignId,
    event,
  }));
  removePendingRoll.mockReset();
  jest.useRealTimers();
});

test('every roll gets its own client event id, sent as both id and client_event_id', () => {
  const first = normaliseRollEvent(roll());
  const second = normaliseRollEvent(roll());
  expect(first.client_event_id).toBe(first.id);
  expect(first.id).toMatch(/^roll-[A-Za-z0-9._:-]{6,}$/);
  expect(second.id).not.toBe(first.id);
});

test('an event that already has an id keeps it', () => {
  expect(normaliseRollEvent(roll({ id: 'roll-existing-1' })).client_event_id).toBe('roll-existing-1');
});

test('a dropped connection is retried with the identical event', async () => {
  jest.useFakeTimers();
  apiClient.post
    .mockRejectedValueOnce(new Error('Network Error'))
    .mockRejectedValueOnce({ response: { status: 503 } })
    .mockImplementationOnce(async (path, event) => acceptRoll(path, event, { duplicate: false }));
  const pending = recordRemoteRoll(CAMPAIGN, roll());
  await settle();
  await expect(pending).resolves.toMatchObject({ id: 'roll-server', duplicate: false });
  expect(apiClient.post).toHaveBeenCalledTimes(3);
  const sent = apiClient.post.mock.calls.map(([, body]) => body.client_event_id);
  expect(new Set(sent).size).toBe(1);
  expect(queuePendingRoll).toHaveBeenCalledTimes(1);
  expect(removePendingRoll).toHaveBeenCalledWith(expect.stringContaining(sent[0]));
});

test.each([403, 413, 422])('a %s answer is final and not retried', async (status) => {
  apiClient.post.mockRejectedValue({ response: { status } });
  await expect(recordRemoteRoll(CAMPAIGN, roll())).resolves.toMatchObject({ syncFailed: true });
  expect(apiClient.post).toHaveBeenCalledTimes(1);
  expect(removePendingRoll).toHaveBeenCalledTimes(1);
});

test('reports failure when a roll cannot be queued and the connection is unavailable', async () => {
  jest.useFakeTimers();
  queuePendingRoll.mockReturnValue(null);
  apiClient.post.mockRejectedValue(new Error('Network Error'));
  const result = recordRemoteRoll(CAMPAIGN, roll());
  await settle();
  await expect(result).resolves.toMatchObject({ queued: false, syncFailed: true });
});

test.each([401, 408, 429])('a temporary %s answer leaves the durable roll queued', async (status) => {
  apiClient.post.mockRejectedValue({ response: { status } });
  await expect(recordRemoteRoll(CAMPAIGN, roll())).resolves.toMatchObject({ queued: true });
  expect(apiClient.post).toHaveBeenCalledTimes(1);
  expect(removePendingRoll).not.toHaveBeenCalled();
});

test('a roll is queued before its first request and remains queued after bounded retries', async () => {
  jest.useFakeTimers();
  apiClient.post.mockRejectedValue(new Error('Network Error'));
  const pending = recordRemoteRoll(CAMPAIGN, roll());
  expect(queuePendingRoll).toHaveBeenCalledTimes(1);
  expect(queuePendingRoll.mock.invocationCallOrder[0]).toBeLessThan(apiClient.post.mock.invocationCallOrder[0]);
  await settle();
  await expect(pending).resolves.toMatchObject({ queued: true });
  expect(apiClient.post).toHaveBeenCalledTimes(3);
  expect(removePendingRoll).not.toHaveBeenCalled();
});

test('a queued roll is replayed after reconnect and removed after idempotent acceptance', async () => {
  const event = normaliseRollEvent(roll({ id: 'roll-interrupted-1' }));
  listPendingRolls.mockReturnValue([{
    key: 'account:player-a:synthetic-campaign:roll-interrupted-1',
    scope: 'account:player-a',
    campaignId: CAMPAIGN,
    event,
  }]);
  apiClient.post.mockImplementation(async (path, event) => acceptRoll(path, event, { duplicate: true }));

  await expect(flushPendingRemoteRolls()).resolves.toEqual({ delivered: 1, remaining: 0 });

  expect(apiClient.post).toHaveBeenCalledWith(
    `/campaigns/${CAMPAIGN}/roll-events`,
    event,
    { rqkExpectedAuthScope: 'account:player-a' },
  );
  expect(removePendingRoll).toHaveBeenCalledWith('account:player-a:synthetic-campaign:roll-interrupted-1');
});

test('an older queued character roll is delivered before a newer roll from that character', async () => {
  const olderEvent = normaliseRollEvent(roll({ id: 'roll-older-1', total: 9 }));
  const records = [{
    key: 'account:player-a:synthetic-campaign:roll-older-1',
    scope: 'account:player-a',
    campaignId: CAMPAIGN,
    event: olderEvent,
    queuedAt: 1,
  }];
  listPendingRolls.mockImplementation(() => [...records]);
  queuePendingRoll.mockImplementation(({ scope, campaignId, event }) => {
    const record = {
      key: `${scope}:${campaignId}:${event.client_event_id}`,
      scope,
      campaignId,
      event,
      queuedAt: records.length + 1,
    };
    records.push(record);
    return record;
  });
  removePendingRoll.mockImplementation(key => {
    const index = records.findIndex(record => record.key === key);
    if (index >= 0) records.splice(index, 1);
  });
  apiClient.post.mockImplementation(async (path, event) => acceptRoll(path, event));

  await expect(recordRemoteRoll(CAMPAIGN, roll({ id: 'roll-newer-1', total: 18 })))
    .resolves.toMatchObject({ queued: true });
  await settleMicrotasks();

  expect(apiClient.post.mock.calls.map(([, body]) => body.client_event_id))
    .toEqual(['roll-older-1', 'roll-newer-1']);
  expect(records).toEqual([]);
});

test('a queued roll is never replayed through a different signed-in account', async () => {
  const event = normaliseRollEvent(roll({ id: 'roll-player-a-1' }));
  listPendingRolls.mockReturnValue([{
    key: 'account:player-a:synthetic-campaign:roll-player-a-1',
    scope: 'account:player-a',
    campaignId: CAMPAIGN,
    event,
  }]);
  signIn('player-b');

  await expect(flushPendingRemoteRolls()).resolves.toEqual({ delivered: 0, remaining: 0 });

  expect(apiClient.post).not.toHaveBeenCalled();
  expect(removePendingRoll).not.toHaveBeenCalled();
});

test('only a kept d20 joins an active GM group check; damage does not', async () => {
  loadDisplayState.mockReturnValue({
    mode: 'group-check', payload: { group_check_id: 'check-12345678', title: 'Dexterity save' },
  });
  apiClient.post.mockImplementation(async (path, event) => acceptRoll(path, event));
  await recordRemoteRoll(CAMPAIGN, roll({ rolls: [{ sides: 8, result: 5 }], total: 8 }));
  await recordRemoteRoll(CAMPAIGN, roll());
  const damage = apiClient.post.mock.calls[0][1];
  const d20 = apiClient.post.mock.calls[1][1];
  expect(damage.group_check_id).toBe('');
  expect(d20.group_check_id).toBe('check-12345678');
});

test('an empty group-check placeholder is filled without overriding explicit roll metadata', async () => {
  loadDisplayState.mockReturnValue({
    mode: 'group-check', payload: { group_check_id: 'check-active', id: 'request-active', title: 'Save' },
  });
  apiClient.post.mockImplementation(async (path, event) => acceptRoll(path, event));
  await recordRemoteRoll(CAMPAIGN, roll({ group_check_id: '', requestedRollId: 'request-explicit', checkName: 'Stealth' }));
  expect(apiClient.post.mock.calls[0][1]).toMatchObject({
    group_check_id: 'check-active', requested_roll_id: 'request-explicit', check_name: 'Stealth',
  });
});

test('an explicitly supplied camel-case group check is not replaced by the active check', async () => {
  loadDisplayState.mockReturnValue({ mode: 'group-check', payload: { group_check_id: 'check-active' } });
  apiClient.post.mockImplementation(async (path, event) => acceptRoll(path, event));
  await recordRemoteRoll(CAMPAIGN, roll({ groupCheckId: 'check-explicit' }));
  expect(apiClient.post.mock.calls[0][1].group_check_id).toBe('check-explicit');
});

test('recording the same roll twice adds it to local history once', () => {
  const event = normaliseRollEvent(roll());
  recordSessionRoll(CAMPAIGN, event);
  recordSessionRoll(CAMPAIGN, event);
  expect(buildEndSessionStats(CAMPAIGN).session.totalRolls).toBe(1);
  recordSessionRoll(CAMPAIGN, roll());
  expect(buildEndSessionStats(CAMPAIGN).session.totalRolls).toBe(2);
});


test('local player recap is empty when the GM is the only person rolling', () => {
  recordSessionRoll(CAMPAIGN, {
    actor_type: 'gm',
    actor: 'GM / Table',
    label: 'GM-ONLY secret trap result',
    total: 20,
    rolls: [{ sides: 20, result: 20 }],
  });
  const summary = buildEndSessionStats(CAMPAIGN);
  for (const section of [summary.session, summary.allTime]) {
    expect(section.playerRolls).toBe(0);
    expect(section.gmRolls).toBe(1);
    expect(section.totalRolls).toBe(0);
    expect(section.totalDice).toBe(0);
    expect(section.nat20s).toBe(0);
    expect(section.actors).toEqual([]);
    expect(section.awards).toEqual([]);
    expect(section.highestTotal ?? null).toBeNull();
    expect(JSON.stringify(section)).not.toContain('secret trap');
  }
});

test('local mixed recap counts player dice without exposing higher GM dice', () => {
  recordSessionRoll(CAMPAIGN, {
    actor_type: 'gm', actor: 'GM / Table', label: 'GM-ONLY secret trap',
    total: 20, rolls: [{ sides: 20, result: 20 }],
  });
  recordSessionRoll(CAMPAIGN, roll({ character_name: 'Aria', total: 17 }));
  const summary = buildEndSessionStats(CAMPAIGN);
  for (const section of [summary.session, summary.allTime]) {
    expect(section.playerRolls).toBe(1);
    expect(section.gmRolls).toBe(1);
    expect(section.totalRolls).toBe(1);
    expect(section.nat20s).toBe(0);
    expect(section.totalDice).toBe(1);
    expect(section.highestTotal.total).toBe(17);
    expect(section.actors.map(actor => actor.name)).toEqual(['Aria']);
    expect(JSON.stringify(section)).not.toContain('GM-ONLY');
  }
});


test('local statistics keep same-named characters and their awards separate by ID', () => {
  recordSessionRoll(CAMPAIGN, roll({
    character_id: 'char-a', character_name: 'Aria',
    total: 23, rolls: [{ sides: 20, result: 20 }],
  }));
  recordSessionRoll(CAMPAIGN, roll({
    character_id: 'char-a', character_name: 'Aria',
    total: 7, rolls: [{ sides: 20, result: 4 }],
  }));
  recordSessionRoll(CAMPAIGN, roll({
    character_id: 'char-b', character_name: 'Aria',
    total: 4, rolls: [{ sides: 20, result: 1 }],
  }));
  for (const board of Object.values(buildEndSessionStats(CAMPAIGN)).filter(
    value => value && typeof value === 'object' && Array.isArray(value.actors)
  )) {
    expect(board.totalRolls).toBe(3);
    expect(board.actors).toHaveLength(2);
    expect(board.actors.map(actor => actor.name)).toEqual(['Aria', 'Aria']);
    expect(Object.fromEntries(board.actors.map(actor => [actor.character_id, actor.rolls])))
      .toEqual({ 'char-a': 2, 'char-b': 1 });
    expect(board.nat20s).toBe(1);
    expect(board.nat1s).toBe(1);
    expect(board.awards.find(award => award.title === 'Crit Goblin').character_id).toBe('char-a');
    expect(board.awards.find(award => award.title === 'Dice Betrayal').character_id).toBe('char-b');
  }
});

test('local recaps follow the signed-in account and campaign even on a shared device', () => {
  recordSessionRoll(CAMPAIGN, roll({ character_name: 'Lantern' }));
  expect(buildEndSessionStats(CAMPAIGN).session.totalRolls).toBe(1);
  expect(buildEndSessionStats('another').session.totalRolls).toBe(0);
  signIn('player-b');
  expect(buildEndSessionStats(CAMPAIGN).session.totalRolls).toBe(0);
  expect(buildEndSessionStats(CAMPAIGN).allTime.totalRolls).toBe(0);
  recordSessionRoll(CAMPAIGN, roll({ character_name: 'Beacon', character_id: 'char-b' }));
  expect(JSON.stringify(buildEndSessionStats(CAMPAIGN))).not.toContain('Lantern');
  signIn('player-a');
  expect(buildEndSessionStats(CAMPAIGN).session.totalRolls).toBe(1);
  expect(JSON.stringify(buildEndSessionStats(CAMPAIGN))).not.toContain('Beacon');
});

test('local history keys cannot collide at a separator', () => {
  signIn('old:name');
  recordSessionRoll('one', roll());
  signIn('old');
  expect(buildEndSessionStats('name:one').session.totalRolls).toBe(0);
});

test('ownerless legacy histories are never adopted or overwritten', () => {
  const old = 'rqk.rollStats.session.' + CAMPAIGN;
  const legacy = JSON.stringify([roll({ character_name: 'Legacy' })]);
  localStorage.setItem(old, legacy);
  expect(buildEndSessionStats(CAMPAIGN).session.totalRolls).toBe(0);
  recordSessionRoll(CAMPAIGN, roll());
  expect(localStorage.getItem(old)).toBe(legacy);
  expect(JSON.stringify(buildEndSessionStats(CAMPAIGN))).not.toContain('Legacy');
});

test('logged out with a stale username cannot append or replay private rolls', async () => {
  recordSessionRoll(CAMPAIGN, roll());
  const pending = normaliseRollEvent(roll());
  listPendingRolls.mockReturnValue([{ scope: 'account:player-a', campaignId: CAMPAIGN, event: pending }]);
  localStorage.removeItem('dm_token');
  localStorage.setItem('dm_username', 'player-a');
  expect(buildEndSessionStats(CAMPAIGN).session.totalRolls).toBe(0);
  expect(recordSessionRoll(CAMPAIGN, roll())).toBeNull();
  await expect(recordRemoteRoll(CAMPAIGN, roll())).resolves.toMatchObject({ syncFailed: true });
  await flushPendingRemoteRolls();
  expect(queuePendingRoll).not.toHaveBeenCalled();
  expect(apiClient.post).not.toHaveBeenCalled();
  expect(removePendingRoll).not.toHaveBeenCalled();
});

test.each([
  ['empty', () => ({ status: 204 })],
  ['missing the server ID', (path, event) => acceptRoll(path, event, { id: '' })],
  ['queued by a proxy', (path, event) => ({ ...acceptRoll(path, event), status: 202 })],
  ['wrong campaign', (path, event) => acceptRoll(path, event, { campaign_id: 'another' })],
  ['wrong account', (path, event) => acceptRoll(path, event, { user_id: 'player-b' })],
  ['wrong roll', (path, event) => acceptRoll(path, event, { client_event_id: 'roll-wrong' })],
  ['wrong role', (path, event) => acceptRoll(path, event, { actor_type: 'gm' })],
  ['wrong character', (path, event) => acceptRoll(path, event, { character_id: 'char-b' })],
  ['stale cache', (path, event) => ({ ...acceptRoll(path, event), rqkOffline: true })],
])('keeps the queued roll when the reply is %s and does not count replay as delivery', async (_, respond) => {
  apiClient.post.mockImplementation(async (path, event) => respond(path, event));
  const submitted = await recordRemoteRoll(CAMPAIGN, roll());
  expect(submitted).toMatchObject({ queued: true, syncFailed: false });
  const record = queuePendingRoll.mock.results[0].value;
  listPendingRolls.mockReturnValue([record]);
  await expect(flushPendingRemoteRolls()).resolves.toEqual({ delivered: 0, remaining: 1 });
  expect(removePendingRoll).not.toHaveBeenCalled();
  expect(apiClient.post.mock.calls.map(([, event]) => event.client_event_id)).toEqual([submitted.id, submitted.id]);
});

test('a late response after switching accounts cannot claim success or clear a queued event', async () => {
  let finish;
  apiClient.post.mockImplementation((path, event) => new Promise(resolve => {
    finish = () => resolve(acceptRoll(path, event));
  }));
  const result = recordRemoteRoll(CAMPAIGN, roll());
  signIn('player-b');
  finish();
  await expect(result).resolves.toMatchObject({ queued: true, staleAccount: true });
  expect(removePendingRoll).not.toHaveBeenCalled();
});

test('an unconfirmed reply and unavailable storage returns a failure with the original retry id', async () => {
  queuePendingRoll.mockReturnValue(null);
  apiClient.post.mockResolvedValue({ status: 200, data: {} });
  await expect(recordRemoteRoll(CAMPAIGN, roll({ id: 'roll-unchanged' }))).resolves.toMatchObject({
    id: 'roll-unchanged', client_event_id: 'roll-unchanged', queued: false, syncFailed: true,
  });
  expect(removePendingRoll).not.toHaveBeenCalled();
});

test('a confirmed GM roll needs no character and does not enter the player recap', async () => {
  apiClient.post.mockImplementation(async (path, event) => acceptRoll(path, event));
  await expect(recordRemoteRoll(CAMPAIGN, { actor_type: 'gm', total: 12 })).resolves.toMatchObject({
    id: 'roll-server', character_id: '', actor_type: 'gm',
  });
  expect(removePendingRoll).toHaveBeenCalledTimes(1);
  expect(buildEndSessionStats(CAMPAIGN).session.totalRolls).toBe(0);
});

test.each(['success', 'refusal'])('a late %s from a replay cannot remove another session’s roll', async outcome => {
  let finish;
  const event = normaliseRollEvent(roll());
  listPendingRolls.mockReturnValue([{ scope: 'account:player-a', key: 'pending', campaignId: CAMPAIGN, event }]);
  apiClient.post.mockImplementation((path, body) => new Promise((resolve, reject) => {
    finish = () => outcome === 'success' ? resolve(acceptRoll(path, body)) : reject({ response: { status: 403 } });
  }));
  const sent = flushPendingRemoteRolls();
  signIn('player-b');
  finish();
  await expect(sent).resolves.toEqual({ delivered: 0, remaining: 1 });
  expect(removePendingRoll).not.toHaveBeenCalled();
});

test('a reused username cannot access earlier roll summaries or replay its pending records', async () => {
  recordSessionRoll(CAMPAIGN, roll());
  const first = getOfflineDataScope();
  listPendingRolls.mockReturnValue([{ scope: first, key: 'pending', campaignId: CAMPAIGN, event: normaliseRollEvent(roll()) }]);
  getOfflineDataScope.mockReturnValue('account:replacement');
  expect(buildEndSessionStats(CAMPAIGN).session.totalRolls).toBe(0);
  await flushPendingRemoteRolls();
  expect(apiClient.post).not.toHaveBeenCalled();
  expect(removePendingRoll).not.toHaveBeenCalled();
  getOfflineDataScope.mockReturnValue(first);
  expect(buildEndSessionStats(CAMPAIGN).session.totalRolls).toBe(1);
});

test('a legacy session can still make a live roll without storing a shared history', async () => {
  localStorage.setItem('dm_token', ['fixture', btoa(JSON.stringify({ sub: 'player-a', exp: 4102444800 })), 'fixture'].join('.'));
  getOfflineDataScope.mockReturnValue('');
  apiClient.post.mockImplementation(async (path, event) => acceptRoll(path, event));
  await expect(recordRemoteRoll(CAMPAIGN, roll())).resolves.toMatchObject({ id: 'roll-server' });
  expect(queuePendingRoll).not.toHaveBeenCalled();
  expect(buildEndSessionStats(CAMPAIGN).session.totalRolls).toBe(0);
  const { rqkSessionCurrent } = apiClient.post.mock.calls[0][2];
  expect(rqkSessionCurrent()).toBe(true);
  signIn('player-b');
  expect(rqkSessionCurrent()).toBe(false);
});
