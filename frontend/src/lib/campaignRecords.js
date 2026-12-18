import apiClient from '@/lib/apiClient';
import { editedAt, mentionMatches } from '@/lib/mentions';

/**
 * What the campaign finders can find, where each kind opens in Creation Mode
 * (tab) and in Live Play (liveTool). NPCs, places and quests match
 * lib/mentions.js; encounters and handouts are finder-only.
 */
export const FINDER_KINDS = {
  npc: { label: 'NPC', plural: 'NPCs', tab: 'npcs', liveTool: 'npcs' },
  location: { label: 'Place', plural: 'Places', tab: 'maps', liveTool: 'maps' },
  quest: { label: 'Quest', plural: 'Quests', tab: 'story-arcs', liveTool: 'story' },
  encounter: { label: 'Encounter', plural: 'Encounters', tab: 'combat', liveTool: 'combat' },
  handout: { label: 'Handout', plural: 'Handouts', tab: 'handouts', liveTool: 'handouts' },
  item: { label: 'Party item', plural: 'Party items', preview: true },
  customItem: { label: 'Custom item', plural: 'Custom items', preview: true },
  map: { label: 'Battle map', plural: 'Battle maps', preview: true },
  note: { label: 'GM note', plural: 'GM notes', preview: true },
};

const paths = { npc: 'npcs', location: 'locations', quest: 'quests', encounter: 'combat-scenarios', handout: 'handouts',
  item: 'inventory', customItem: 'custom-items', map: 'maps', note: 'ingame-notes' };
export const ALL_KINDS = Object.keys(paths);

// Don't fetch private notes or full battle maps just to open the command palette.
export const RECENT_KINDS = ALL_KINDS.filter(kind => !FINDER_KINDS[kind].preview);

export function finderMatches(records, query, limit) {
  const needle = query.trim().toLowerCase();
  const ranked = mentionMatches(records, query, limit);
  // Notes have no title. Also match text beyond their short first line.
  for (const row of records) {
    if (ranked.length >= limit) break;
    if (row.kind === 'note' && !ranked.includes(row) && row.preview.content.toLowerCase().includes(needle)) {
      ranked.push(row);
    }
  }
  return ranked;
}

// Unlike @mentions, the finder can distinguish
// records with the same name by ID. A failed list must stay distinguishable
// from a successful search with no results.
export async function loadCampaignList(campaignId, kind, client = apiClient) {
  const response = await client.get(`/campaigns/${campaignId}/${paths[kind]}`);
  if (!Array.isArray(response.data)) throw new Error('Invalid campaign list');
  if (response.data.some(item => item?.campaign_id && item.campaign_id !== campaignId)) {
    throw new Error('Campaign list mismatch');
  }
  const rows = response.data
    .filter(item => item && !(kind === 'encounter' && item.legacy))
    .map(item => {
      const title = kind === 'quest' || kind === 'handout' ? item.title : '';
      const firstLine = kind === 'note' && typeof item.content === 'string' ? item.content.trim().split(/\r?\n/, 1)[0] : '';
      const name = kind === 'note' ? firstLine.slice(0, 72) + (firstLine.length > 72 ? '…' : '') : String(title || item.name || '').trim();
      const row = { kind, id: item.id, name, updated: editedAt(item) };
      return FINDER_KINDS[kind].preview ? { ...row, preview: item } : row;
    })
    .filter(row => row.name);
  return { rows, offline: Boolean(response.rqkOffline || response.headers?.['x-rqk-offline-cache'] === '1') };
}

/**
 * The records edited most recently, newest first. Records with no edit time
 * are left out rather than guessed at.
 */
export function recentRecords(records, limit = 5) {
  return (Array.isArray(records) ? records : [])
    .filter((row) => !row?.preview && row?.updated && !Number.isNaN(Date.parse(row.updated)))
    .sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated))
    .slice(0, limit);
}
