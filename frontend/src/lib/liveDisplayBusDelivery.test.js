import { clearAuthToken, setAuthToken } from './auth';
import apiClient from '@/lib/apiClient';
import {
  acknowledgePlayerDisplayState,
  createDisplayState,
  displayStateRevisionIdentity,
  isPlayerDisplayPath,
} from './liveDisplayBus';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
  },
}));

describe('player display delivery acknowledgement', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const sub = window.btoa(JSON.stringify({ sub: 'synthetic-player' }));
    setAuthToken(`header.${sub}.sig`);
  });

  afterEach(() => clearAuthToken());

  test('only treats the real player-display route as a display client', () => {
    expect(isPlayerDisplayPath('/campaign/c-1/player-display')).toBe(true);
    expect(isPlayerDisplayPath('/campaign/c-1/player-display/')).toBe(true);
    expect(isPlayerDisplayPath('/gm-screen/c-1')).toBe(false);
    expect(isPlayerDisplayPath('/campaign/c-1')).toBe(false);
  });

  const runtime = { location: { pathname: '/campaign/c-1/player-display' } };
  const request = { sync_id: 'sync-42', updated_at: '2026-12-01T00:11:22.123456Z', display_target: 'virtual-table' };
  const receipt = { acknowledged: true, ...request };

  test('posts only the committed revision and screen type in the original account', async () => {
    apiClient.post.mockResolvedValue({ data: receipt });
    const result = await acknowledgePlayerDisplayState('c-1', { ...request, payload: { title: 'Not needed' } }, runtime);
    expect(apiClient.post).toHaveBeenCalledWith('/campaigns/c-1/display-state/ack', request, {
      rqkExpectedAuthScope: 'user:synthetic-player',
    });
    expect(result).toEqual(receipt);
  });

  test.each([
    {}, { data: { acknowledged: true } }, { data: receipt, rqkOffline: true },
    { data: { ...receipt, sync_id: 'different' } }, { data: { ...receipt, updated_at: 'old' } },
  ])('never treats a missing, cached or mismatched reply as confirmation %#', async response => {
    apiClient.post.mockResolvedValue(response);
    expect((await acknowledgePlayerDisplayState('c-1', request, runtime)).acknowledged).toBe(false);
  });

  test('never posts after an account switch, or for an unversioned scene', async () => {
    await acknowledgePlayerDisplayState('c-1', request, runtime, 'different-account');
    await acknowledgePlayerDisplayState('c-1', { ...request, updated_at: '' }, runtime);
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  test('never acknowledges from GM or unrelated pages', async () => {
    const runtimeWindow = { location: { pathname: '/gm-screen/c-1' } };
    const result = await acknowledgePlayerDisplayState('c-1', { sync_id: 'sync-42', mode: 'title', payload: {} }, runtimeWindow);

    expect(apiClient.post).not.toHaveBeenCalled();
    expect(result).toEqual({ acknowledged: false, skipped: true });
  });

  test('keeps display rendering tolerant when acknowledgement is offline', async () => {
    const error = new Error('offline');
    apiClient.post.mockRejectedValue(error);
    const runtimeWindow = { location: { pathname: '/campaign/c-1/player-display' } };

    const result = await acknowledgePlayerDisplayState('c-1', request, runtimeWindow);

    expect(result.acknowledged).toBe(false);
    expect(result.error).toBe(error);
  });

  test('treats a newer revision of the same reveal as a fresh display update', () => {
    const first = displayStateRevisionIdentity({
      sync_id: 'group-check-1',
      updated_at: '2026-09-14T12:00:00.000Z',
      sequence: 10,
    });
    const next = displayStateRevisionIdentity({
      sync_id: 'group-check-1',
      updated_at: '2026-09-14T12:00:05.000Z',
      sequence: 10,
    });

    expect(next).not.toBe(first);
  });
});


test('two rapid GM display announcements get distinct increasing sequences within one millisecond', () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(1794150000123);
  try {
    const alert = createDisplayState('battle-start', { title: 'Battle starting' });
    const battle = createDisplayState('combat', { title: 'Combat in progress' });
    expect(battle.sequence).toBeGreaterThan(alert.sequence);
    expect(alert.sync_id).not.toBe(battle.sync_id);
    expect(Date.parse(battle.updated_at)).toBeGreaterThan(Date.parse(alert.updated_at));
  } finally {
    now.mockRestore();
  }
});
