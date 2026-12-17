import { ALL_KINDS, loadCampaignList, recentRecords } from './campaignRecords';

describe('recently edited campaign records', () => {
  test('newest first, at most the limit, skipping records with no edit time', () => {
    const rows = [
      { kind: 'npc', name: 'Old', updated: '2026-01-01T00:00:00Z' },
      { kind: 'quest', name: 'Newest', updated: '2026-12-15T10:00:00Z' },
      { kind: 'location', name: 'Undated', updated: '' },
      { kind: 'handout', name: 'Bad date', updated: 'not a date' },
      { kind: 'encounter', name: 'Middle', updated: '2026-06-01T00:00:00Z' },
    ];
    expect(recentRecords(rows, 2).map((row) => row.name)).toEqual(['Newest', 'Middle']);
    expect(recentRecords(null)).toEqual([]);
  });

  test('the record index keeps when each record was edited (or created)', async () => {
    const data = {
      npcs: [{ id: 'n1', name: 'Mara', updated_at: '2026-12-01T00:00:00Z' }],
      locations: [{ id: 'l1', name: 'Balderin', created_at: '2026-11-01T00:00:00Z' }],
      quests: [], 'combat-scenarios': [], handouts: [{ id: 'h1', title: 'Map scrap', updated_at: '2026-12-10T00:00:00Z' }],
    };
    const client = { get: (url) => Promise.resolve({ data: data[url.split('/').pop()] || [] }) };
    const lists = await Promise.all(ALL_KINDS.map(kind => loadCampaignList('c1', kind, client)));
    const index = lists.flatMap(list => list.rows);
    expect(recentRecords(index).map((row) => row.name)).toEqual(['Map scrap', 'Mara', 'Balderin']);
  });
});

test('a mis-scoped response fails the source instead of showing foreign data or an empty list', async () => {
  const client = { get: async () => ({ data: [{ id: 'other', campaign_id: 'c2', content: 'Other lighthouse' }] }) };
  await expect(loadCampaignList('c1', 'note', client)).rejects.toThrow('Campaign list mismatch');
});
