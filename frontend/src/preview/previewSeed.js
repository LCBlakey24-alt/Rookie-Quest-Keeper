import { DEMO_CHARACTER_FIXTURES } from '@/data/demoCharacterFixtures';

export const PREVIEW_CAMPAIGN_ID = 'preview-campaign';

export function createPreviewSeed({ user = 'Preview player' } = {}) {
  const now = new Date().toISOString();
  return {
    version: 1,
    campaigns: [{
      id: PREVIEW_CAMPAIGN_ID, name: 'Preview campaign', dm_user_id: user, join_code: 'PREV01',
      description: 'A sample table for trying the GM and player tools. Edit this campaign, open a character sheet, or share a handout with the player view.',
      system: 'D&D 5e', rules_edition: '2014', edition: '2014',
      world_name: 'Sample setting', world_setting_notes: 'A private sample GM note.',
      max_character_level: 20, environment: {}, created_at: now, updated_at: now,
    }],
    characters: DEMO_CHARACTER_FIXTURES.slice(0, 2).map(({ character }) => ({
      ...JSON.parse(JSON.stringify(character)), user_id: user,
      campaign_id: PREVIEW_CAMPAIGN_ID, campaign_name: 'Preview campaign',
      campaign_join_status: 'active', created_at: now, updated_at: now,
    })),
    collections: {
      [PREVIEW_CAMPAIGN_ID]: {
        timeline: [{ id: 'preview-event', campaign_id: PREVIEW_CAMPAIGN_ID, type: 'session', event_type: 'session', title: 'Try the campaign timeline', description: 'Add an event in the GM view, then open the player view to see it here.', session_number: 1, in_game_date: '', timestamp: now, created_at: now }],
        handouts: [{ id: 'preview-handout', campaign_id: PREVIEW_CAMPAIGN_ID, title: 'Welcome to the preview', category: 'letter', content: 'You can read this sample handout. Signed-in accounts can save their own handout state.', shared_with: [user], allow_player_sharing: true, created_at: now }],
        quests: [{
          id: 'preview-shared-quest', campaign_id: PREVIEW_CAMPAIGN_ID, title: 'Find the missing courier',
          summary: 'A courier carrying an important message never reached the next village.',
          hook: 'The innkeeper last saw them taking the old forest road.', status: 'active', is_pinned: true,
          shared_with_players: true, gm_notes: 'Secret preview GM note that must never reach the player quest feed.',
          linked_encounter_ids: ['preview-secret-encounter'], linked_reward_ids: ['preview-secret-reward'],
          objectives: [
            { id: 'preview-objective-1', title: 'Search the old forest road', status: 'completed', optional: false, notes: 'GM-only clue timing.' },
            { id: 'preview-objective-2', title: 'Follow the tracks beyond the bridge', status: 'upcoming', optional: false, linked_encounter_id: 'preview-secret-encounter' },
            { id: 'preview-objective-3', title: 'Ask the charcoal burners what they saw', status: 'upcoming', optional: true },
          ],
          created_at: now, updated_at: now,
        }],
        npcs: [
          { id: 'preview-known-npc', campaign_id: PREVIEW_CAMPAIGN_ID, name: 'Innkeeper Marla Brightwell', role: 'Smuggler contact', player_discovery_status: 'known', player_summary: 'Runs the Lantern & Ladle. She saw the courier leave by the old forest road.', notes: 'Secret preview NPC note: Marla hid the courier\'s satchel.', description: 'Secret preview NPC description.', created_at: now },
          { id: 'preview-hidden-npc', campaign_id: PREVIEW_CAMPAIGN_ID, name: 'The Grey Stranger', player_discovery_status: 'unknown', player_summary: '', notes: 'Secret preview villain.', created_at: now },
        ],
        locations: [
          { id: 'preview-known-location', campaign_id: PREVIEW_CAMPAIGN_ID, name: 'Old forest road', location_type: 'wilderness', player_discovery_status: 'known', player_summary: 'A rutted track through the woods. Few travellers use it since the bridge washed out.', notes: 'Secret preview location note: bandit camp past the bridge.', created_at: now },
        ],
        'ingame-notes': [{ id: 'preview-gm-note', campaign_id: PREVIEW_CAMPAIGN_ID, content: 'A sample GM note. Edit it or create another to try session preparation.', created_at: now }],
      },
    },
    notes: [{ id: 'preview-note', campaign_id: PREVIEW_CAMPAIGN_ID, campaign_name: 'Preview campaign', title: 'My first note', content: 'Try editing this note. Your preview changes are saved in this browser.', created_at: now, updated_at: now }],
    recaps: [], receipts: {}, objects: {}, homebrew: [],
  };
}
