import apiClient from '@/lib/apiClient';
import { buildMentionIndex, editedAt } from '@/lib/mentions';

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

const clean = (value) => String(value ?? '').trim();

function extraRows(kind, records, nameOf) {
  return (Array.isArray(records) ? records : [])
    .map((record) => ({ kind, id: record?.id, name: clean(nameOf(record)), updated: editedAt(record) }))
    .filter((row) => row.name && row.name.length <= 120);
}

/**
 * Read-only: this campaign's NPCs, places, quests, encounters and handouts as
 * one name index. A list that fails to load is just empty, so a finder still
 * works with whatever did load.
 */
export async function loadCampaignRecords(campaignId, client = apiClient) {
  const read = (path) => client.get(`/campaigns/${campaignId}/${path}`)
    .then((response) => (Array.isArray(response.data) ? response.data : []))
    .catch(() => []);
  const [npcs, locations, quests, encounters, handouts] = await Promise.all([
    read('npcs'), read('locations'), read('quests'), read('combat-scenarios'), read('handouts'),
  ]);
  return [
    ...buildMentionIndex({ npcs, locations, quests }),
    ...extraRows('encounter', encounters.filter((encounter) => !encounter?.legacy), (encounter) => encounter?.name),
    ...extraRows('handout', handouts, (handout) => handout?.title || handout?.name),
  ];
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
