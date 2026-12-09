import apiClient from '@/lib/apiClient';
import { buildMentionIndex } from '@/lib/mentions';

/**
 * Read-only: this campaign's NPCs, places and quests as one name index (the
 * same shape @mentions use). A list that fails to load is just empty, so a
 * finder still works with whatever did load.
 */
export async function loadCampaignRecords(campaignId, client = apiClient) {
  const read = (path) => client.get(`/campaigns/${campaignId}/${path}`)
    .then((response) => (Array.isArray(response.data) ? response.data : []))
    .catch(() => []);
  const [npcs, locations, quests] = await Promise.all([read('npcs'), read('locations'), read('quests')]);
  return buildMentionIndex({ npcs, locations, quests });
}
