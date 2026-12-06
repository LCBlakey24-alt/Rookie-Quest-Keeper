import { TextDecoder, TextEncoder } from 'util';

import apiClient from '@/lib/apiClient';
import {
  EXPORT_SECTIONS,
  buildCampaignExportFiles,
  buildZip,
  crc32,
  fetchCampaignExportPayloads,
  recordToMarkdown,
  sectionToMarkdown,
  slugify,
  stripSecrets,
} from './campaignExport';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn() } }));

if (!global.TextEncoder) global.TextEncoder = TextEncoder;
if (!global.TextDecoder) global.TextDecoder = TextDecoder;

describe('campaign export content', () => {
  test('join codes, TV codes, tokens and passwords never reach the export', () => {
    const clean = stripSecrets({ name: 'Tia-Karta', invite_code: 'ABC', tv_code: 'XYZ', nested: { access_token: 't', note: 'keep' }, list: [{ password: 'p', title: 'ok' }] });
    expect(clean).toEqual({ name: 'Tia-Karta', nested: { note: 'keep' }, list: [{ title: 'ok' }] });
  });

  test('a record reads as a heading, short facts as a list and long text as its own block', () => {
    const markdown = recordToMarkdown({
      id: 'n1',
      campaign_id: 'c1',
      location_id: 'l1',
      name: 'Mara Quill',
      role: 'Innkeeper',
      tags: ['ally', 'Balderin'],
      friendly: true,
      description: 'Runs the Lantern Inn.\nKnows every smuggler on the docks.',
    });
    expect(markdown).toContain('## Mara Quill');
    expect(markdown).toContain('- **Role:** Innkeeper');
    expect(markdown).toContain('- **Tags:** ally, Balderin');
    expect(markdown).toContain('- **Friendly:** Yes');
    expect(markdown).toContain('### Description\n\nRuns the Lantern Inn.\nKnows every smuggler on the docks.');
    expect(markdown).not.toMatch(/n1|c1|l1/);
  });

  test('a list section lists each record; an empty section is left out', () => {
    expect(sectionToMarkdown('Quests', [{ title: 'Find the bell' }, { title: 'Escort the envoy' }]))
      .toMatch(/^# Quests\n\n## Find the bell[\s\S]*## Escort the envoy/);
    expect(sectionToMarkdown('Quests', { quests: [{ title: 'Wrapped' }] })).toContain('## Wrapped');
    expect(sectionToMarkdown('Quests', [])).toBe('');
    expect(sectionToMarkdown('Setting', null)).toBe('');
    expect(sectionToMarkdown('Setting', { overview: 'A drowned coast.' })).toContain('# Setting');
  });

  test('file names are safe and readable', () => {
    expect(slugify('Tia-Karta: The Drowned Coast!')).toBe('tia-karta-the-drowned-coast');
    expect(slugify('Élan')).toBe('elan');
    expect(slugify('???')).toBe('campaign');
  });

  test('the export has a README, one numbered file per filled section and a full JSON copy', () => {
    const { folder, files } = buildCampaignExportFiles({
      campaign: { name: 'Synthetic Campaign', invite_code: 'SECRET' },
      quests: [{ title: 'Find the bell' }],
      npcs: [],
      notes: [{ title: 'Session 1', content: 'They met at the inn.' }],
    }, { exportedAt: new Date('2026-12-06T12:00:00Z'), skipped: ['Maps'] });
    expect(folder).toBe('synthetic-campaign');
    expect(files.map((file) => file.name)).toEqual([
      'synthetic-campaign/README.md',
      'synthetic-campaign/01-campaign.md',
      'synthetic-campaign/02-quests.md',
      'synthetic-campaign/03-notes.md',
      'synthetic-campaign/campaign.json',
    ]);
    const readme = files[0].text;
    expect(readme).toContain('Exported from Rookie Quest Keeper on 2026-12-06.');
    expect(readme).toContain('- [Quests](02-quests.md)');
    expect(readme).toContain('Could not be read this time: Maps.');
    const json = JSON.parse(files[files.length - 1].text);
    expect(json.format).toBe('rookie-quest-keeper-campaign-export');
    expect(JSON.stringify(json)).not.toContain('SECRET');
  });
});

describe('zip writer', () => {
  test('crc32 matches the standard value', () => {
    expect(crc32(new TextEncoder().encode('hello'))).toBe(0x3610a686);
  });

  test('builds a zip with local headers, a central directory and an end record', () => {
    const bytes = buildZip([{ name: 'a/README.md', text: 'hi' }, { name: 'a/b.md', text: 'Ünïcode' }], new Date(2026, 11, 6, 12, 0, 0));
    const view = new DataView(bytes.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    const end = bytes.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    const centralOffset = view.getUint32(end + 16, true);
    expect(view.getUint32(centralOffset, true)).toBe(0x02014b50);
    expect(new TextDecoder().decode(bytes.slice(30, 30 + 'a/README.md'.length))).toBe('a/README.md');
  });
});

describe('reading the campaign', () => {
  beforeEach(() => apiClient.get.mockReset());

  test('reads every library section, skips missing ones and reports unreadable ones', async () => {
    apiClient.get.mockImplementation(async (url) => {
      if (url === '/campaigns/c1') return { data: { name: 'Synthetic' } };
      if (url.endsWith('/maps')) throw Object.assign(new Error('boom'), { response: { status: 500 } });
      if (url.endsWith('/gods')) throw Object.assign(new Error('missing'), { response: { status: 404 } });
      return { data: [] };
    });
    const { payloads, skipped } = await fetchCampaignExportPayloads('c1');
    expect(apiClient.get).toHaveBeenCalledTimes(EXPORT_SECTIONS.length);
    expect(payloads.campaign).toEqual({ name: 'Synthetic' });
    expect(skipped).toEqual(['Maps']);
    expect(apiClient.get.mock.calls.map(([url]) => url)).not.toEqual(expect.arrayContaining([expect.stringMatching(/initiative|live-state|display-state|players|members|roll-events/)]));
  });

  test('a signed-out or forbidden read stops the export', async () => {
    apiClient.get.mockImplementation(async (url) => {
      if (url === '/campaigns/c1') return { data: { name: 'Synthetic' } };
      throw Object.assign(new Error('no'), { response: { status: 403 } });
    });
    await expect(fetchCampaignExportPayloads('c1')).rejects.toThrow('no');
  });

  test('an older offline copy is not exported as if it were current', async () => {
    apiClient.get.mockImplementation(async (url) => (url === '/campaigns/c1' ? { data: { name: 'Synthetic' } } : { data: [], rqkOffline: true }));
    const { skipped } = await fetchCampaignExportPayloads('c1');
    expect(skipped).toHaveLength(EXPORT_SECTIONS.length - 1);
  });
});
