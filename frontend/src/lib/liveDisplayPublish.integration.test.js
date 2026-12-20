import apiClient from './apiClient';
import { clearAuthToken, setAuthToken } from './auth';
import {
  createDisplayState,
  loadDisplayState,
  loadRemoteDisplayState,
  publishCampaignDisplayState,
  publishDisplayState,
  reconcileRejectedDisplayState,
  subscribeDisplayState,
} from './liveDisplayBus';
import { publishCampaignDisplayStateWithStatus } from './liveDisplayPublishStatus';

jest.mock('./apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), put: jest.fn() },
}));

const account = 'table-gm';
const signIn = sub => setAuthToken(['fixture', window.btoa(JSON.stringify({ sub })), 'fixture'].join('.'));
const campaign = 'test-session';
const path = '/campaigns/test-session/display-state';
const scope = { rqkExpectedAuthScope: 'user:table-gm' };
const scene = () => createDisplayState('group-check', { title: 'Perception', results: [] });
const ack = state => ({ ...state, campaign_id: campaign, updated_at: '2026-11-28T01:02:03.987123+00:00' });
const send = state => publishCampaignDisplayStateWithStatus(campaign, state);

beforeEach(() => {
  localStorage.clear();
  jest.resetAllMocks();
  signIn(account);
  apiClient.put.mockImplementation(async (url, state) => ({ status: 200, data: ack(state) }));
});
afterEach(() => {
  jest.restoreAllMocks();
  clearAuthToken();
});

test('no display requests can leave after signing out, including a delayed combat import', async () => {
  const state = scene();
  const pending = publishCampaignDisplayState(campaign, state);
  clearAuthToken();
  await pending;
  await expect(send(state)).resolves.toMatchObject({ staleAccount: true, remoteSynced: false });
  expect(apiClient.put).not.toHaveBeenCalled();
});

test('a switch while loading the client cancels the read, reconciliation and legacy combat write', async () => {
  const staleRead = loadRemoteDisplayState(campaign);
  const staleConflict = reconcileRejectedDisplayState(campaign);
  const staleWrite = publishCampaignDisplayState(campaign, scene());
  signIn('second-table');
  await expect(staleRead).rejects.toThrow();
  await expect(staleConflict).resolves.toBeNull();
  await staleWrite;
  expect(apiClient.get).not.toHaveBeenCalled();
  expect(apiClient.put).not.toHaveBeenCalled();
  expect(loadDisplayState(campaign).mode).toBe('blank');
});

test('all three transports and the conflict read pin the issuing account through the HTTP interceptor', async () => {
  const state = scene();
  apiClient.get.mockResolvedValue({ data: ack(state) });
  await expect(send(state)).resolves.toMatchObject({ remoteSynced: true });
  await publishCampaignDisplayState(campaign, state);
  await loadRemoteDisplayState(campaign);
  await reconcileRejectedDisplayState(campaign);
  expect(apiClient.put).toHaveBeenCalledTimes(2);
  for (const call of apiClient.put.mock.calls) expect(call).toEqual([path, state, scope]);
  expect(apiClient.get.mock.calls).toEqual([[path, scope], [path, scope]]);
});

test.each([
  { rqkOffline: true },
  { headers: { 'x-rqk-offline-cache': '1' } },
  { status: 202 },
  { status: 0 },
  { status: undefined },
])('an offline or incomplete acknowledgement cannot confirm a reveal %p', async extra => {
  const state = scene();
  apiClient.put.mockResolvedValue({ status: 200, data: ack(state), ...extra });
  await expect(send(state)).resolves.toMatchObject({ remoteSynced: false, unconfirmed: true });
  expect(loadDisplayState(campaign).updated_at).toBe(state.updated_at);
});

test.each([
  { mode: 'title' }, { sequence: 0 }, { sequence: 50 }, { sequence: undefined },
  { updated_at: 'invalid' }, { campaign_id: 'wrong' }, { sync_id: 'wrong' },
])('ignores malformed or unrelated responses in both write paths %p', async extra => {
  const state = scene();
  apiClient.put.mockResolvedValue({ status: 200, data: {
    ...ack(state), payload: { title: 'Wrong scene' }, ...extra,
  } });
  await expect(send(state)).resolves.toMatchObject({ remoteSynced: false, unconfirmed: true });
  await publishCampaignDisplayState(campaign, state);
  expect(loadDisplayState(campaign).payload.title).toBe('Perception');
});

test('storage exhaustion cannot invent a new blank that supersedes an accepted reveal', async () => {
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Quota exceeded'); });
  const state = scene();
  await expect(send(state)).resolves.toMatchObject({ state: ack(state), remoteSynced: true });
});

test('a player answer received before a delayed server reply survives even in the same millisecond', async () => {
  const state = scene();
  const corrected = {
    ...ack(state), updated_at: '2026-11-28T01:02:03.987456+00:00',
    payload: { ...state.payload, results: [{ total: 17 }] },
  };
  const pending = send(state);
  publishDisplayState(campaign, corrected);
  await expect(pending).resolves.toMatchObject({
    state: { sync_id: corrected.sync_id, updated_at: corrected.updated_at },
    remoteSynced: false, pendingNewer: true,
  });
  expect(loadDisplayState(campaign).payload.results).toEqual([{ total: 17 }]);
});

test('an unrelated equal sequence published locally is not overwritten by a delayed HTTP response', async () => {
  const state = scene();
  const pending = send(state);
  const other = { ...scene(), sequence: state.sequence };
  publishDisplayState(campaign, other);
  await expect(pending).resolves.toMatchObject({ state: other, remoteSynced: false, pendingNewer: true });
  expect(loadDisplayState(campaign).sync_id).toBe(other.sync_id);
});

test('an old reply cannot undo a newer combat action when storage is full', async () => {
  const original = scene();
  const newer = createDisplayState('combat', { title: 'New battle' });
  const received = [];
  let answer;
  apiClient.put.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Quota exceeded'); });
  const unsubscribe = subscribeDisplayState(campaign, state => received.push(state.sync_id));
  try {
    const first = send(original);
    await publishCampaignDisplayState(campaign, newer);
    answer({ status: 200, data: ack(original) });
    await expect(first).resolves.toMatchObject({ remoteSynced: false, pendingNewer: true });
    expect(received.at(-1)).toBe(newer.sync_id);
  } finally {
    unsubscribe();
  }
});

test('a late rejection from a previous GM cannot trigger reconciliation under the new account', async () => {
  let reject;
  apiClient.put.mockReturnValueOnce(new Promise((_, onError) => { reject = onError; }));
  const pending = send(scene());
  signIn('second-table');
  reject({ response: { status: 409 } });
  await expect(pending).resolves.toMatchObject({ remoteSynced: false, staleAccount: true });
  expect(apiClient.get).not.toHaveBeenCalled();
});

test('a new action during conflict recovery is preserved without storage', async () => {
  const rejected = scene();
  const server = scene();
  const latest = createDisplayState('combat', { title: 'Battle underway' });
  const received = [];
  let answer;
  apiClient.put.mockRejectedValueOnce({ response: { status: 409 } });
  apiClient.get.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Quota exceeded'); });
  const stop = subscribeDisplayState(campaign, state => received.push(state.sync_id));
  try {
    const request = send(rejected);
    for (let index = 0; index < 20 && !answer; index += 1) await Promise.resolve();
    expect(answer).toBeDefined();
    await send(latest);
    answer({ data: ack(server) });
    await request;
    expect(received.at(-1)).toBe(latest.sync_id);
  } finally {
    stop();
  }
});

test('another campaign cannot suppress the pending confirmation', async () => {
  const state = scene();
  const pending = send(state);
  publishDisplayState('separate-campaign', scene());
  await expect(pending).resolves.toMatchObject({ remoteSynced: true });
});
