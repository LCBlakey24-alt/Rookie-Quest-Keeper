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
  afterEach(() => { clearAuthToken(); localStorage.clear(); });

  const bootstrap = '/campaigns/c0/live-bootstrap';
  const first = { campaign: { id: 'c0' }, players: [], calendar: null, scenarios: [], maps: [{ id: 'private-map' }], notes: [{ id: 'private-note' }] };

  test.each([
    ['missing', undefined],
    ['empty object', {}],
    ['array', []],
    ['wrong campaign', { campaign: { id: 'elsewhere' } }],
    ['different GM', { campaign: { id: 'c0', dm_user_id: 'other' } }],
    ['wrong party', { ...first, players: [{ id: 'a', campaign_id: 'elsewhere' }] }],
    ['wrong map', { ...first, maps: [{ id: 'm', campaign_id: 'elsewhere' }] }],
    ['wrong scene', { ...first, display_state: { campaign_id: 'elsewhere' } }],
  ])('withholds the entire workspace for an invalid response (%s)', async (_, data) => {
    await loadLiveSessionSections(apiFrom({ [bootstrap]: first }), 'c0');
    expect(getLiveBootstrapExtras('c0').maps).toEqual(first.maps);
    const api = apiFrom({ [bootstrap]: data });
    const result = await loadLiveSessionSections(api, 'c0');
    expect(result.errors).toHaveLength(5);
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(getLiveBootstrapExtras('c0')).toBeNull();
    expect(Object.values(result.sections).every(item => !item.ok && !item.data)).toBe(true);
  });

  test('distinguishes invalid sections, missing sections, valid empty arrays and a campaign with no calendar', async () => {
    const bad = { campaign: first.campaign, players: null, scenarios: [{}].concat(null), notes: { detail: 'failed' } };
    const result = await loadLiveSessionSections(apiFrom({ [bootstrap]: bad }), 'c0');
    expect(result.sections.campaign.ok).toBe(true);
    expect(result.errors.map(item => item.key)).toEqual(['players', 'scenarios', 'calendar', 'notes']);
    expect(result.sections.players.data).toBeUndefined();
    const good = await loadLiveSessionSections(apiFrom({ [bootstrap]: first }), 'c0');
    expect(good.errors).toEqual([]);
    expect(good.sections.players.data).toEqual([]);
    expect(good.sections.calendar.data).toBeNull();
  });

  test.each(['success', 'refusal'])('a late %s cannot displace a newer refresh in the same campaign', async outcome => {
    let release;
    const old = loadLiveSessionSections({ get: () => new Promise((resolve, reject) => {
      release = () => outcome === 'success' ? resolve({ data: first }) : reject({ response: { status: 403 } });
    }) }, 'c0');
    const maps = [{ id: 'later' }];
    await loadLiveSessionSections(apiFrom({ [bootstrap]: { ...first, maps } }), 'c0');
    release();
    expect((await old).sections.campaign.ok).toBe(false);
    expect(getLiveBootstrapExtras('c0').maps).toEqual(maps);
  });

  test('an earlier load cannot restore a workspace refused on a newer request', async () => {
    let release;
    const pending = loadLiveSessionSections({ get: () => new Promise(resolve => {
      release = () => resolve({ data: first });
    }) }, 'c0');
    const refusal = await loadLiveSessionSections(apiFrom({ [bootstrap]: { reject: { response: { status: 404 } } } }), 'c0');
    expect(refusal.accessDenied).toBe(true);
    release();
    expect((await pending).sections.campaign.ok).toBe(false);
    expect(getLiveBootstrapExtras('c0')).toBeNull();
  });

  test('fallback access refusal withholds even successful sibling reads', async () => {
    const result = await loadLiveSessionSections(apiFrom({
      [bootstrap]: new Error('unavailable'),
      '/campaigns/c0': { reject: { response: { status: 404 } } },
      '/campaigns/c0/live-party': [{ id: 'a' }],
      '/campaigns/c0/ingame-notes': first.notes,
    }), 'c0');
    expect(result.accessDenied).toBe(true);
    expect(result.sections.notes.data).toBeUndefined();
    expect(result.sections.players.data).toBeUndefined();
  });

  test('fallback uses linked characters and legacy players together, including zero HP', async () => {
    const roster = [{ character_id: 'linked', hp: 0 }, { id: 'legacy', hp: 12 }];
    const api = apiFrom({
      [bootstrap]: new Error('unavailable'),
      '/campaigns/c0': first.campaign,
      '/campaigns/c0/live-party': roster,
      '/campaigns/c0/players': [roster[1]],
      '/campaigns/c0/calendar': null,
      '/campaigns/c0/combat-scenarios': [],
      '/campaigns/c0/ingame-notes': [],
    });
    const result = await loadLiveSessionSections(api, 'c0');
    expect(result.sections.players.data).toEqual(roster);
    expect(api.get.mock.calls.map(([path]) => path)).not.toContain('/campaigns/c0/players');
  });

  test.each([[{}], [null], ['missing'], [{ id: '' }]])('an incomplete player record identifies the roster as unavailable (%p)', async row => {
    const api = apiFrom({ [bootstrap]: { ...first, players: [row] } });
    const result = await loadLiveSessionSections(api, 'c0');
    expect(result.sections.players.ok).toBe(false);
    expect(result.errors.map(item => item.key)).toEqual(['players']);
  });

  test('does not turn invalid fallback party or notes reads into empty lists', async () => {
    const result = await loadLiveSessionSections(apiFrom({
      [bootstrap]: new Error('unavailable'),
      '/campaigns/c0': first.campaign,
      '/campaigns/c0/live-party': { error: 'read failed' },
      '/campaigns/c0/calendar': null,
      '/campaigns/c0/combat-scenarios': [],
    }), 'c0');
    expect(result.errors.map(item => item.key)).toEqual(['players', 'notes']);
  });

  test('accepts an intact offline copy for this campaign and marks it as saved data', async () => {
    const result = await loadLiveSessionSections({ get: async () => ({ status: 200, data: first, rqkOffline: true }) }, 'c0');
    expect(result.offline).toBe(true);
    expect(result.sections.notes.data).toEqual(first.notes);
  });
  test('a refusal locks the old offline copy across sign-in until a new online owner check succeeds', async () => {
    const offline = { get: async () => ({ status: 200, data: first, rqkOffline: true }) };
    await loadLiveSessionSections(apiFrom({ [bootstrap]: { reject: { response: { status: 403 } } } }), 'c0');
    clearAuthToken();
    signIn('first');
    expect((await loadLiveSessionSections(offline, 'c0')).accessDenied).toBe(true);
    expect(getLiveBootstrapExtras('c0')).toBeNull();
    expect((await loadLiveSessionSections(apiFrom({ [bootstrap]: first }), 'c0')).errors).toEqual([]);
    expect((await loadLiveSessionSections(offline, 'c0')).sections.players.ok).toBe(true);
  });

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
    await loadLiveSessionSections(apiFrom({ [bootstrap]: { ...first, maps } }), 'c0');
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
    let started;
    const readingNotes = new Promise(resolve => { started = resolve; });
    const api = { get: jest.fn(async path => {
      if (path === bootstrap) throw new Error('offline');
      if (path.endsWith('/ingame-notes')) {
        started();
        return { data: first.notes };
      }
      return { data: first.campaign };
    }) };
    const pending = loadLiveSessionSections(api, 'c0');
    await readingNotes;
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
    expect(apiClient.get).toHaveBeenCalledWith('/campaigns/c0/live-bootstrap', { rqkExpectedAuthScope: 'user:first' });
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
      '/campaigns/c1/live-party': new Error('offline'),
      '/campaigns/c1/combat-scenarios': [],
      '/campaigns/c1/calendar': null,
      '/campaigns/c1/ingame-notes': [],
    });

    const result = await loadLiveSessionSections(apiClient, 'c1');

    expect(apiClient.get).toHaveBeenCalledWith('/campaigns/c1/live-bootstrap', { rqkExpectedAuthScope: 'user:first' });
    expect(apiClient.get).toHaveBeenCalledWith('/campaigns/c1/live-party', { rqkExpectedAuthScope: 'user:first' });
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
