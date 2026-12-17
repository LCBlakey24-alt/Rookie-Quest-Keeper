import apiClient from '@/lib/apiClient';
import { editedAt } from '@/lib/mentions';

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
};

const paths = { npc: 'npcs', location: 'locations', quest: 'quests', encounter: 'combat-scenarios', handout: 'handouts' };
export const ALL_KINDS = Object.keys(paths);

// Keep only small references. Unlike @mentions, the finder can distinguish
// records with the same name by ID. A failed list must stay distinguishable
// from a successful search with no results.
export async function loadCampaignList(campaignId, kind, client = apiClient) {
  const response = await client.get(`/campaigns/${campaignId}/${paths[kind]}`);
  if (!Array.isArray(response.data)) throw new Error('Invalid campaign list');
  const rows = response.data
    .filter(item => item && !(kind === 'encounter' && item.legacy))
    .map(item => {
      const title = kind === 'quest' || kind === 'handout' ? item.title : '';
      return { kind, id: item.id, name: String(title || item.name || '').trim(), updated: editedAt(item) };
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
    .filter((row) => row?.updated && !Number.isNaN(Date.parse(row.updated)))
    .sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated))
    .slice(0, limit);
}
