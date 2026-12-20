import { previewCalendarView } from './previewCalendar';
import { createPreviewApi } from './previewApi';
import { PREVIEW_CAMPAIGN_ID as campaignId } from './previewSeed';
import { PREVIEW_STORAGE_KEY, PREVIEW_USER } from './previewMode';

function memoryStorage() {
  const values = new Map();
  return { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value) };
}

test('opens with sample characters and filters GM data from the player campaign', () => {
  const api = createPreviewApi(memoryStorage());
  expect(api.request('get', '/characters')).toHaveLength(2);
  const campaign = api.request('get', `/player/campaign/${campaignId}`);
  expect(campaign.name).toBe('Preview campaign');
  expect(campaign.party).toHaveLength(2);
  expect(campaign.world_setting_notes).toBeUndefined();
  expect(campaign.party[0].spell_slots).toBeUndefined();
});

test('campaign join tools can find preview characters through the library endpoint', () => {
  const api = createPreviewApi(memoryStorage());
  expect(api.request('get', '/library/characters')).toEqual(api.request('get', '/characters'));
});

test('dashboard bootstrap returns the sample workspace in one request', () => {
  const api = createPreviewApi(memoryStorage());
  const dashboard = api.request('get', '/dashboard/bootstrap');

  expect(dashboard.campaigns).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: campaignId, name: 'Preview campaign' }),
  ]));
  expect(dashboard.characters).toHaveLength(2);
  expect(dashboard.is_admin).toBe(false);
  expect(dashboard.site_settings.campaign_creation_enabled).toBe(true);
});

test('character HP and spell slots survive a reload, including zero values', () => {
  const storage = memoryStorage();
  const api = createPreviewApi(storage);
  api.request('patch', '/characters/demo-wizard-1', { current_hit_points: 0, spell_slots_remaining: { 1: 0 } });
  const reloaded = createPreviewApi(storage).request('get', '/characters/demo-wizard-1');
  expect(reloaded.current_hit_points).toBe(0);
  expect(reloaded.spell_slots_remaining).toEqual({ 1: 0 });
  expect(reloaded.name).toBe('Demo Wizard');
});

test('a GM timeline event is visible to the player and can be deleted', () => {
  const api = createPreviewApi(memoryStorage());
  const event = api.request('post', `/campaigns/${campaignId}/timeline`, { title: 'New event', type: 'major', session_number: '', in_game_date: 'Day 2' });
  expect(api.request('get', '/player/timeline')).toEqual(expect.arrayContaining([expect.objectContaining({ id: event.id, in_game_date: 'Day 2', type: 'major' })]));
  api.request('delete', `/campaigns/${campaignId}/timeline/${event.id}`);
  expect(api.request('get', '/player/timeline').some(item => item.id === event.id)).toBe(false);
});

test('new handouts stay private until shared, then read and saved state persists', () => {
  const storage = memoryStorage();
  const api = createPreviewApi(storage);
  const handout = api.request('post', `/campaigns/${campaignId}/handouts`, { title: 'Shared clue', content: 'Sample clue' });
  expect(api.request('get', '/player/handouts').some(item => item.id === handout.id)).toBe(false);
  const path = `/campaigns/${campaignId}/handouts/${handout.id}/share`;
  expect(() => api.request('post', path, { recipients: ['other'] })).toThrow();
  const share = { recipients: [PREVIEW_USER], expected_updated_at: handout.updated_at };
  const receipt = api.request('post', path, share);
  expect(receipt).toMatchObject({ shared_count: 1, shared_with: [PREVIEW_USER], updated_at: expect.any(String) });
  expect(receipt.updated_at).not.toBe(handout.updated_at);
  expect(() => api.request('post', path, share)).toThrow();
  api.request('patch', `/player/handouts/${handout.id}/read`);
  api.request('patch', `/player/handouts/${handout.id}/saved`, { saved: true });
  expect(createPreviewApi(storage).request('get', '/player/handouts')).toEqual(expect.arrayContaining([expect.objectContaining({ title: 'Shared clue', read: true, saved: true })]));
});

test('reviewed handout revisions guard preview edits, deletion and read status', () => {
  const api = createPreviewApi(memoryStorage());
  const base = `/campaigns/${campaignId}/handouts`;
  const initial = api.request('post', base, { title: 'First' });
  const path = base + '/' + initial.id;
  const shared = api.request('post', path + '/share', { recipients: [PREVIEW_USER] });
  api.request('patch', '/player/handouts/' + initial.id + '/read');
  const version = { expected_updated_at: shared.updated_at };
  const updated = api.request('put', path, { title: 'Second', ...version });
  expect(updated).not.toHaveProperty('expected_updated_at');
  expect(updated.updated_at).not.toBe(shared.updated_at);
  expect(api.request('get', '/player/handouts').find(item => item.id === initial.id)).toMatchObject({ title: 'Second', read: false });
  expect(() => api.request('put', path, { ...version, title: 'Stale' })).toThrow();
  expect(() => api.request('delete', path, version)).toThrow();
  expect(api.request('get', path).title).toEqual('Second');
  api.request('delete', path, { expected_updated_at: updated.updated_at });
  expect(() => api.request('get', path)).toThrow();
});

test('notes can be created, edited and deleted after reloading the workspace', () => {
  const storage = memoryStorage();
  const api = createPreviewApi(storage);
  const note = api.request('post', '/player/notes', { title: 'My note', content: 'First draft', campaign_id: campaignId });
  api.request('put', `/player/notes/${note.id}`, { content: 'Edited draft' });
  const reloaded = createPreviewApi(storage);
  expect(reloaded.request('get', '/player/notes')).toEqual(expect.arrayContaining([expect.objectContaining({ id: note.id, content: 'Edited draft', campaign_id: campaignId })]));
  reloaded.request('delete', `/player/notes/${note.id}`);
  expect(reloaded.request('get', '/player/notes').some(item => item.id === note.id)).toBe(false);
});

test('unknown online actions fail rather than claiming a save', () => {
  const storage = memoryStorage();
  const api = createPreviewApi(storage);
  expect(() => api.request('post', '/rook/chat', { message: 'Hi' })).toThrow('not connected');
  expect(storage.getItem(PREVIEW_STORAGE_KEY)).toBeNull();
});

test('failed browser storage rolls back the edit', () => {
  const api = createPreviewApi({ getItem: () => null, setItem: () => { throw new Error('quota'); } });
  expect(() => api.request('patch', '/characters/demo-fighter-1', { current_hit_points: 0 })).toThrow('could not save');
  expect(api.request('get', '/characters/demo-fighter-1').current_hit_points).toBe(12);
});

test('deleting a campaign unlinks characters without deleting their sheets', () => {
  const api = createPreviewApi(memoryStorage());
  api.request('delete', `/campaigns/${campaignId}`);
  expect(api.request('get', '/campaigns')).toEqual([]);
  expect(api.request('get', '/characters')).toHaveLength(2);
  expect(api.request('get', '/characters/demo-fighter-1').campaign_id).toBeNull();
});

test('a newly created character can join using the preview campaign code', () => {
  const api = createPreviewApi(memoryStorage());
  const character = api.request('post', '/characters', { name: 'New preview hero' });
  const { join_code } = api.request('get', `/campaign-invites/${campaignId}`);
  expect(join_code).toHaveLength(6);
  api.request('post', '/campaign-invites/join', { character_id: character.id, join_code });
  expect(api.request('get', `/characters/${character.id}`).campaign_id).toBe(campaignId);
});

test('public demo mode serves sample data but rejects every write without persisting it', () => {
  const storage = memoryStorage();
  const api = createPreviewApi(storage, { readOnly: true });

  expect(api.request('get', '/characters/demo-fighter-1').current_hit_points).toBe(12);
  expect(() => api.request('patch', '/characters/demo-fighter-1', { current_hit_points: 0 }))
    .toThrow('Demo mode is read-only');
  expect(() => api.request('post', `/campaigns/${campaignId}/timeline`, { title: 'Should not save' }))
    .toThrow('Demo mode is read-only');
  expect(api.request('get', '/characters/demo-fighter-1').current_hit_points).toBe(12);
  expect(storage.getItem(PREVIEW_STORAGE_KEY)).toBeNull();
});

test('local calendar advances, expires daily overrides and preserves manual weather', () => {
  const api = createPreviewApi(memoryStorage());
  const campaign = api.request('post', '/campaigns', { name: 'Local weather' });
  const path = '/campaigns/' + campaign.id;
  expect(api.request('get', path + '/calendar').weather_patterns).toContain('rainy');
  api.request('put', path + '/environment', { weather: 'fog' });
  api.request('put', path + '/calendar', {
    current_year: 8, custom_months: [
      { name: 'Longrain', season: 'Floodtide', days: 2, weather_pattern: 'rainy' }, { name: 'Hearth', days: 1 },
    ],
  });
  const normal = api.request('get', path + '/environment');
  expect(normal.forecast.overridden).toBe(false);
  api.request('put', path + '/environment', { weather: 'ash', weather_action: 'override', forecast_date: '8/1/1' });
  expect(api.request('get', '/player/campaign/' + campaign.id).environment).toEqual({ weather: 'ash', season: 'Floodtide' });
  const resumed = api.request('put', path + '/environment', { weather_action: 'resume', forecast_date: '8/1/1' });
  expect(resumed).toEqual(normal);
  api.request('put', path + '/environment', { weather: 'ash', weather_action: 'override', forecast_date: '8/1/1' });
  api.request('post', path + '/calendar/advance?days=1');
  expect(api.request('get', path + '/environment').forecast).toMatchObject({ overridden: false, date: '8/1/2' });
  expect(() => api.request('put', path + '/environment', { weather_action: 'resume', forecast_date: '8/1/1' })).toThrow(/changed/);
  api.request('post', path + '/calendar/advance?days=1');
  expect(api.request('get', path + '/environment')).toEqual({ weather: 'fog' });
});

test('a hosted and local table use the same daily roll', () => {
  expect(previewCalendarView({
    campaign_id: 'test-world', current_year: 8, current_month: 1, current_day: 1,
    custom_months: [{ name: 'Longrain', season: 'Floodtide', days: 2, weather_pattern: 'rainy' }],
  }).seasonal_forecast.weather).toBe('storm');
});

test('the preview supports the same campaign tables endpoint without exposing it to the read-only demo', () => {
  const storage = memoryStorage();
  const api = createPreviewApi(storage);
  const path = `/campaigns/${campaignId}/tables`;
  const row = api.request('post', path, { name: 'Tides', entries: [{ range: '1', text: 'Low' }] });
  expect(row.campaign_id).toBe(campaignId);
  expect(createPreviewApi(storage).request('get', path)).toEqual([row]);
  const demo = createPreviewApi(memoryStorage(), { readOnly: true });
  expect(demo.request('get', path)).toEqual([]);
  expect(() => demo.request('post', path, { name: 'Tides' })).toThrow(/read-only/i);
});
