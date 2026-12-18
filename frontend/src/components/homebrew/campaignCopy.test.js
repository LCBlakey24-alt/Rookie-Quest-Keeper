import { campaignCopyRequest, monsterToCreature, npcToCampaignNpc, ruleToCampaignRule } from './campaignCopy';

describe('sending Workshop homebrew to a campaign', () => {
  test('a monster keeps its numbers and stat block as a custom creature', () => {
    const creature = monsterToCreature({
      name: 'Ashen Troll', challenge_rating: '5', hit_points: '84 (8d10+40)', armor_class: '15', creature_type: 'giant', size: 'Large', speed: '30 ft.',
      abilities: { str: 18, dex: 13, con: 20, int: 7, wis: 9, cha: 7 },
      traits: [{ name: 'Regeneration', description: 'Regains 10 hit points at the start of its turn.' }],
      actions: [{ name: 'Claw', description: '+7 to hit, 2d6+4 slashing.' }],
      reactions: [], description: 'Grey and smouldering.',
    });

    expect(creature).toMatchObject({ name: 'Ashen Troll', cr: '5', hp: 84, ac: 15, type: 'giant', size: 'Large', speed: '30 ft.', description: 'Grey and smouldering.' });
    expect(creature.abilities).toBe([
      'STR 18 · DEX 13 · CON 20 · INT 7 · WIS 9 · CHA 7',
      'Traits\nRegeneration. Regains 10 hit points at the start of its turn.',
      'Actions\nClaw. +7 to hit, 2d6+4 slashing.',
    ].join('\n\n'));
  });

  test('nothing is invented for blanks: empty fields are left out for the campaign defaults', () => {
    const creature = monsterToCreature({ name: 'Shade', hit_points: '', armor_class: 'tough', challenge_rating: '' });
    expect(creature).toEqual({ name: 'Shade' });
  });

  test('an NPC keeps its GM-only details in notes', () => {
    const npc = npcToCampaignNpc({
      name: 'Ilse', ancestry: 'Human', role: 'Harbourmaster', personality: 'Brisk', secret: 'Takes bribes', wants: 'A quiet dock',
      mannerisms: ['Taps her ledger'], quest_hooks: [], combat_role: 'noncombatant', image_url: 'https://example.test/ilse.png',
    });
    expect(npc).toMatchObject({ name: 'Ilse', race: 'Human', role: 'Harbourmaster', personality: 'Brisk', combat_ready: false, portrait_url: 'https://example.test/ilse.png' });
    expect(npc.notes).toBe('Mannerisms: Taps her ledger\nWants: A quiet dock\nSecret: Takes bribes');
  });

  test('a rule sent to players leaves out its GM notes', () => {
    const rule = ruleToCampaignRule({ name: 'Flanking', summary: 'Allies on opposite sides.', rule_text: 'Gain +2 to hit.', gm_notes: 'Only for the boss fight', examples: [] });
    expect(rule).toEqual({ name: 'Flanking', content: 'Allies on opposite sides.\n\nGain +2 to hit.', source_type: 'homebrew_workshop' });
    expect(JSON.stringify(rule)).not.toContain('boss fight');
  });

  test('requests go to the campaign routes, and need a campaign, a name and rule text', () => {
    expect(campaignCopyRequest('monster', { name: 'Troll' }, 'c1').url).toBe('/campaigns/c1/custom-creatures');
    expect(campaignCopyRequest('npc', { name: 'Ilse' }, 'c1').url).toBe('/campaigns/c1/npcs');
    expect(campaignCopyRequest('custom_rule', { name: 'Flanking', rule_text: 'x' }, 'c1').url).toBe('/campaigns/c1/custom-rules');
    expect(campaignCopyRequest('custom_rule', { name: 'Empty' }, 'c1')).toBeNull();
    expect(campaignCopyRequest('monster', { name: 'Troll' }, '')).toBeNull();
    expect(campaignCopyRequest('spell', { name: 'Bolt' }, 'c1')).toBeNull();
  });
});
