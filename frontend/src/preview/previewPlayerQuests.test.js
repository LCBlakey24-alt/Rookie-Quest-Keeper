import { previewAdapter } from './previewTransport';

beforeEach(() => {
  localStorage.clear();
});

test('preview player quest feed exposes the shared quest without GM-only fields', async () => {
  const response = await previewAdapter({
    method: 'get',
    url: '/player/campaign/preview-campaign/quests',
  });

  expect(response.data).toHaveLength(1);
  expect(response.data[0]).toMatchObject({
    id: 'preview-shared-quest',
    title: 'Find the missing courier',
    status: 'active',
  });
  expect(response.data[0].objectives).toEqual(expect.arrayContaining([
    expect.objectContaining({ title: 'Follow the tracks beyond the bridge', optional: false }),
  ]));

  const serialized = JSON.stringify(response.data);
  expect(serialized).not.toContain('Secret preview GM note');
  expect(serialized).not.toContain('preview-secret-encounter');
  expect(serialized).not.toContain('preview-secret-reward');
  expect(serialized).not.toContain('GM-only clue timing');
  expect(serialized).not.toContain('linked_encounter_id');
  expect(serialized).not.toContain('gm_notes');
});

test('preview player world feed shows only known NPCs and places, without GM fields', async () => {
  const npcs = await previewAdapter({ method: 'get', url: '/player/campaign/preview-campaign/npcs' });
  const locations = await previewAdapter({ method: 'get', url: '/player/campaign/preview-campaign/locations' });

  expect(npcs.data).toEqual([{
    id: 'preview-known-npc',
    name: 'Innkeeper Marla Brightwell',
    portrait_url: '',
    player_summary: 'Runs the Lantern & Ladle. She saw the courier leave by the old forest road.',
  }]);
  expect(locations.data).toEqual([expect.objectContaining({ id: 'preview-known-location', location_type: 'wilderness' })]);

  const serialized = JSON.stringify([npcs.data, locations.data]);
  expect(serialized).not.toContain('Secret preview');
  expect(serialized).not.toContain('Grey Stranger');
  expect(serialized).not.toContain('Smuggler contact');
});
