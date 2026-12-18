import { AUTH_TOKEN_KEY, clearAuthToken, setAuthToken } from '@/lib/auth';
import {
  describeLiveLoadErrors,
  getLiveBootstrapExtras,
  loadEncounterReviewSections,
  loadLiveSessionSections,
} from './livePlayLoaders';

function apiFrom(map) {
  return {
    get: jest.fn(async (url) => {
      const value = map[url];
      if (value instanceof Error) throw value;
      if (value && value.reject) throw value.reject;
      return { data: value };
    }),
  };
}

function signIn(sub) {
  setAuthToken(['fixture', window.btoa(JSON.stringify({ sub })), 'fixture'].join('.'));
}

describe('Live Play section loading', () => {
  beforeEach(() => signIn('first'));
  afterEach(() => clearAuthToken());

  const bootstrap = '/campaigns/c0/live-bootstrap';
  const first = { maps: [{ id: 'private-map' }], notes: [{ id: 'private-note' }] };

  test('isolates campaign widget data on account changes and sign-out, even on re-entry', async () => {
    await loadLiveSessionSections(apiFrom({ [bootstrap]: first }), 'c0');
    expect(getLiveBootstrapExtras('other')).toBeNull();
    signIn('second');
    expect(getLiveBootstrapExtras('c0')).toBeNull();

    await loadLiveSessionSections(apiFrom({ [bootstrap]: first }), 'c0');
    clearAuthToken();
    signIn('second');
    expect(getLiveBootstrapExtras('c0')).toBeNull();
  });

  test('a sign-out in another tab also invalidates the in-memory data', async () => {
    await loadLiveSessionSections(apiFrom({ [bootstrap]: first }), 'c0');
    window.dispatchEvent(new StorageEvent('storage', { key: AUTH_TOKEN_KEY }));
    expect(getLiveBootstrapExtras('c0')).toBeNull();
  });

  test('does not seed private widgets without a token identity', async () => {
    clearAuthToken();
    await loadLiveSessionSections(apiFrom({ [bootstrap]: first }), 'c0');
    expect(getLiveBootstrapExtras('c0')).toBeNull();
  });

  test.each(['late success', 'late failure'])('%s cannot replace or erase a new session', async outcome => {
    let finish;
    const oldApi = { get: jest.fn().mockImplementationOnce(() => new Promise((resolve, reject) => {
      finish = () => outcome === 'late success' ? resolve({ data: first }) : reject(new Error('offline'));
    })) };
    const pending = loadLiveSessionSections(oldApi, 'c0');
    signIn('second');
    const maps = [{ id: 'second-map' }];
    await loadLiveSessionSections(apiFrom({ [bootstrap]: { maps } }), 'c0');
    finish();
    const result = await pending;
    expect(result.sections.notes.ok).toBe(false);
    expect(result.sections.notes.data).toBeUndefined();
    expect(oldApi.get).toHaveBeenCalledTimes(1);
    expect(getLiveBootstrapExtras('c0').maps).toEqual(maps);
  });

  test.each([
    ['denied', { response: { status: 404 } }],
    ['superseded', { rqkAuthScopeChanged: true }],
  ])(
    'does not retry a %s bootstrap through older endpoints', async (_, error) => {
      await loadLiveSessionSections(apiFrom({ [bootstrap]: first }), 'c0');
      const api = apiFrom({ [bootstrap]: { reject: error } });
      const result = await loadLiveSessionSections(api, 'c0');
      expect(api.get).toHaveBeenCalledTimes(1);
      expect(result.errors).toHaveLength(5);
      expect(getLiveBootstrapExtras('c0')).toBeNull();
    },
  );

  test('discards fallback data if sign-in changes during loading', async () => {
    const api = apiFrom({ [bootstrap]: new Error('offline'), '/campaigns/c0/ingame-notes': first.notes });
    const pending = loadLiveSessionSections(api, 'c0');
    await Promise.resolve();
    expect(api.get).toHaveBeenCalledTimes(6);
    signIn('second');
    expect((await pending).sections.notes.ok).toBe(false);
  });

  test('loads the Live Play shell and always-on widget seeds from one bootstrap request', async () => {
    const apiClient = apiFrom({
      '/campaigns/c0/live-bootstrap': {
        campaign: { id: 'c0', name: 'Fast Table' },
        players: [{ id: 'p1', name: 'Hero' }],
        scenarios: [{ id: 's1', name: 'Ambush' }],
        calendar: { current_day: 4 },
        notes: [{ id: 'n1', content: 'Previously...' }],
        story_arcs: [{ id: 'a1', title: 'The Road North' }],
        maps: [{ id: 'm1', name: 'Town Map' }],
        npcs: [{ id: 'npc1', name: 'Innkeeper' }],
        display_state: { sync_id: 'sync-1', mode: 'blank', updated_at: '2026-09-16T12:00:00Z' },
      },
    });

    const result = await loadLiveSessionSections(apiClient, 'c0');

    expect(apiClient.get).toHaveBeenCalledTimes(1);
    expect(apiClient.get).toHaveBeenCalledWith('/campaigns/c0/live-bootstrap');
    expect(result.errors).toEqual([]);
    expect(result.sections.campaign).toEqual({ ok: true, data: { id: 'c0', name: 'Fast Table' } });
    expect(result.sections.players.data).toHaveLength(1);
    expect(result.sections.scenarios.data).toHaveLength(1);
    expect(result.sections.notes.data).toHaveLength(1);
    expect(getLiveBootstrapExtras('c0')).toEqual({
      storyArcs: [{ id: 'a1', title: 'The Road North' }],
      maps: [{ id: 'm1', name: 'Town Map' }],
      npcs: [{ id: 'npc1', name: 'Innkeeper' }],
      displayState: { sync_id: 'sync-1', mode: 'blank', updated_at: '2026-09-16T12:00:00Z' },
    });
  });

  test('keeps a failed party read distinct from a legitimate empty party when bootstrap falls back', async () => {
    const apiClient = apiFrom({
      '/campaigns/c1/live-bootstrap': new Error('bootstrap unavailable'),
      '/campaigns/c1': { id: 'c1', name: 'Test' },
      '/campaigns/c1/players': new Error('offline'),
      '/campaigns/c1/combat-scenarios': [],
      '/campaigns/c1/calendar': null,
      '/campaigns/c1/ingame-notes': [],
    });

    const result = await loadLiveSessionSections(apiClient, 'c1');

    expect(apiClient.get).toHaveBeenCalledWith('/campaigns/c1/live-bootstrap');
    expect(apiClient.get).toHaveBeenCalledWith('/campaigns/c1/players');
    expect(getLiveBootstrapExtras('c1')).toBeNull();
    expect(result.sections.players.ok).toBe(false);
    expect(result.sections.players.data).toBeUndefined();
    expect(result.sections.scenarios).toEqual({ ok: true, data: [] });
    expect(result.errors.map(item => item.key)).toEqual(['players']);
    expect(describeLiveLoadErrors(result.errors)).toBe('party');
  });

  test('uses the legacy player endpoint when live-party is unavailable', async () => {
    const apiClient = apiFrom({
      '/campaigns/c2': { id: 'c2', name: 'Fallback' },
      '/campaigns/c2/combat-scenarios': [],
      '/campaigns/c2/live-party': new Error('new endpoint unavailable'),
      '/campaigns/c2/players': [{ id: 'p1', name: 'Hero' }],
      '/campaigns/c2/npcs': [],
      '/campaigns/c2/live-state': { companion_npc_ids: [] },
    });

    const result = await loadEncounterReviewSections(apiClient, 'c2');

    expect(result.sections.players.ok).toBe(true);
    expect(result.sections.players.source).toBe('players-fallback');
    expect(result.sections.players.data).toHaveLength(1);
    expect(result.errors).toEqual([]);
  });

  test('reports party unavailable only when both party endpoints fail', async () => {
    const apiClient = apiFrom({
      '/campaigns/c3': { id: 'c3', name: 'Offline' },
      '/campaigns/c3/combat-scenarios': [],
      '/campaigns/c3/live-party': new Error('live fail'),
      '/campaigns/c3/players': new Error('legacy fail'),
      '/campaigns/c3/npcs': [],
      '/campaigns/c3/live-state': { companion_npc_ids: [] },
    });

    const result = await loadEncounterReviewSections(apiClient, 'c3');

    expect(result.sections.players.ok).toBe(false);
    expect(result.errors.map(item => item.key)).toContain('players');
  });

  test('describes multiple failed sections without calling them empty', () => {
    expect(describeLiveLoadErrors([
      { label: 'party' },
      { label: 'encounters' },
      { label: 'notes' },
    ])).toBe('party, encounters, and notes');
  });
});
