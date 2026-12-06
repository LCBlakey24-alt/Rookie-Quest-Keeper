import {
  applyStartingLevelChoicesToPayload,
  buildStartingLevelChoicePlan,
  getSpellChoicePlan,
  normaliseSpellSelection,
  normaliseWarlockSelection,
  pruneStartingLevelDetailSelections,
} from './startingLevelChoiceEngine';

const basePayload = (overrides = {}) => ({
  name: 'Choice Test Hero',
  character_class: 'Fighter',
  level: 1,
  strength: 10,
  dexterity: 10,
  constitution: 10,
  intelligence: 10,
  wisdom: 10,
  charisma: 10,
  feats: [],
  ...overrides,
});

describe('starting level choice engine', () => {
  test('creates prepared spell plans from level and spellcasting ability', () => {
    const plan = getSpellChoicePlan({ className: 'Cleric', level: 5, abilities: { wisdom: 16 } });

    expect(plan.spellcastingType).toBe('prepared');
    expect(plan.spellcastingAbility).toBe('wisdom');
    expect(plan.preparedTarget).toBe(8);
    expect(plan.hasPreparedSpellPicker).toBe(true);
    expect(plan.spellOptions.length).toBeGreaterThan(0);
    expect(plan.maxSpellLevel).toBeGreaterThanOrEqual(3);
  });

  test('creates prepared spell plans from nested imported ability score shapes and aliases', () => {
    expect(getSpellChoicePlan({
      className: 'Cleric',
      level: 5,
      abilities: { abilities: { WIS: { score: 18, source: 'import' } } },
    }).preparedTarget).toBe(9);

    expect(getSpellChoicePlan({
      className: 'Druid',
      level: 4,
      abilities: { scores: { Wis: { score: 14 } } },
    }).preparedTarget).toBe(6);
  });

  test('2024 Paladin gets level-one slots and two prepared-spell choices', () => {
    const plan = getSpellChoicePlan({
      className: 'Paladin',
      level: 1,
      edition: '2024',
      abilities: { charisma: 16 },
    });

    expect(plan.maxSpellLevel).toBe(1);
    expect(plan.spellcastingType).toBe('prepared');
    expect(plan.preparedTarget).toBe(2);
    expect(plan.hasPreparedSpellPicker).toBe(true);
    expect(plan.spellOptions.length).toBeGreaterThan(0);
  });

  test('2024 Ranger is a level-one prepared caster rather than using the 2014 known-spell table', () => {
    const plan = buildStartingLevelChoicePlan({
      className: 'Ranger',
      startingLevel: 1,
      edition: '2024',
      abilities: { wisdom: 16 },
    });

    expect(plan.spellPlan.maxSpellLevel).toBe(1);
    expect(plan.spellPlan.spellcastingType).toBe('prepared');
    expect(plan.spellPlan.preparedTarget).toBe(2);
    expect(plan.spellPlan.knownTarget).toBe(0);
    expect(plan.spellPlan.hasPreparedSpellPicker).toBe(true);
  });

  test('2014 Paladin and Ranger still do not expose level-one spell pickers', () => {
    const paladin = getSpellChoicePlan({ className: 'Paladin', level: 1, edition: '2014', abilities: { charisma: 16 } });
    const ranger = getSpellChoicePlan({ className: 'Ranger', level: 1, edition: '2014', abilities: { wisdom: 16 } });

    expect(paladin.maxSpellLevel).toBe(0);
    expect(paladin.preparedTarget).toBe(0);
    expect(paladin.hasPreparedSpellPicker).toBe(false);
    expect(ranger.maxSpellLevel).toBe(0);
    expect(ranger.knownTarget).toBe(0);
    expect(ranger.hasKnownSpellPicker).toBe(false);
  });

  test('2024 half-caster prepared counts follow the class table at higher levels', () => {
    expect(getSpellChoicePlan({ className: 'Paladin', level: 5, edition: '2024', abilities: { charisma: 20 } }).preparedTarget).toBe(6);
    expect(getSpellChoicePlan({ className: 'Ranger', level: 9, edition: '2024', abilities: { wisdom: 20 } }).preparedTarget).toBe(9);
  });

  test('creates known spell and Warlock choice plans for higher-level Warlocks', () => {
    const plan = buildStartingLevelChoicePlan({ className: 'Warlock', startingLevel: 5, edition: '2014', abilities: { charisma: 16 } });

    expect(plan.spellPlan.hasKnownSpellPicker).toBe(true);
    expect(plan.spellPlan.knownTarget).toBeGreaterThan(0);
    expect(plan.warlockPlan.pactBoonRequired).toBe(true);
    expect(plan.warlockPlan.invocationCount).toBeGreaterThanOrEqual(3);
    expect(plan.hasChoices).toBe(true);
  });

  test('normalises spell and Warlock selections to their allowed limits', () => {
    const spellPlan = { cantripTarget: 1, knownTarget: 2, preparedTarget: 1 };
    const warlockPlan = { invocationCount: 2 };

    expect(normaliseSpellSelection({
      cantrips: ['A', 'B'],
      spells: ['C', 'D', 'E'],
      prepared: ['F', 'G'],
    }, spellPlan)).toMatchObject({
      cantrips: ['A'],
      spells: ['C', 'D'],
      prepared: ['F'],
    });

    expect(normaliseWarlockSelection({
      pactBoon: 'Pact of the Tome',
      invocations: ['Agonizing Blast', 'Devil’s Sight', 'Mask of Many Faces'],
    }, warlockPlan)).toEqual({
      pactBoon: 'Pact of the Tome',
      invocations: ['Agonizing Blast', 'Devil’s Sight'],
    });
  });

  test('prunes spell and Warlock detail selections when plan limits change', () => {
    const pruned = pruneStartingLevelDetailSelections({
      spells: {
        cantrips: ['Fire Bolt', 'Mage Hand'],
        spells: ['Hex', 'Armor of Agathys', 'Invisibility'],
        prepared: ['Shield', 'Magic Missile'],
        arcanum: { 6: 'Eyebite', 7: 'Forcecage' },
      },
      warlock: {
        pactBoon: 'Pact of the Tome',
        invocations: ['Agonizing Blast', 'Devil’s Sight', 'Mask of Many Faces'],
      },
      classSpecific: { metamagic: ['Quickened Spell'] },
    }, {
      spellPlan: {
        cantripTarget: 1,
        knownTarget: 2,
        preparedTarget: 1,
        arcanumLevels: [6],
      },
      warlockPlan: {
        pactBoonRequired: false,
        invocationCount: 1,
      },
    });

    expect(pruned.spells.cantrips).toEqual(['Fire Bolt']);
    expect(pruned.spells.spells).toEqual(['Hex', 'Armor of Agathys']);
    expect(pruned.spells.prepared).toEqual(['Shield']);
    expect(pruned.spells.arcanum).toEqual({ 6: 'Eyebite' });
    expect(pruned.warlock.pactBoon).toBe('');
    expect(pruned.warlock.invocations).toEqual(['Agonizing Blast']);
    expect(pruned.classSpecific).toEqual({ metamagic: ['Quickened Spell'] });
  });

  test('applies ASI choices, feats, prepared spells, Pact Boon, and invocations to payload', () => {
    const clericPlan = getSpellChoicePlan({ className: 'Cleric', level: 3, abilities: { wisdom: 16 } });
    const preparedSpell = clericPlan.spellOptions[0];
    const enhanced = applyStartingLevelChoicesToPayload(
      basePayload({ character_class: 'Cleric', wisdom: 16 }),
      {
        'asi-4': { mode: 'asi', abilityOne: 'wisdom', abilityTwo: 'constitution' },
        'asi-8': { mode: 'feat', featName: 'Test Feat' },
      },
      [{ name: 'Test Feat', description: 'A test feat.', source: 'test' }],
      {
        spellPlan: clericPlan,
        spells: { prepared: [preparedSpell.name] },
        warlockPlan: { pactBoonRequired: true, invocationCount: 2 },
        warlock: { pactBoon: 'Pact of the Tome', invocations: ['Agonizing Blast', 'Devil’s Sight'] },
      },
    );

    expect(enhanced.wisdom).toBe(17);
    expect(enhanced.constitution).toBe(11);
    expect(enhanced.feats.map((feat) => feat.name)).toContain('Test Feat');
    expect(enhanced.prepared_spells.map((spell) => spell.name)).toEqual([preparedSpell.name]);
    expect(enhanced.spells_prepared.map((spell) => spell.name)).toEqual([preparedSpell.name]);
    expect(enhanced.pact_boon).toBe('Pact of the Tome');
    expect(enhanced.eldritch_invocations).toEqual(['Agonizing Blast', 'Devil’s Sight']);
  });

  test('applies fixed homebrew feat ability increases and preserves the feat metadata', () => {
    const enhanced = applyStartingLevelChoicesToPayload(
      basePayload({ strength: 10, intelligence: 10 }),
      {
        'asi-4': { mode: 'feat', featName: 'Mighty Mind' },
      },
      [{
        name: 'Mighty Mind',
        description: 'A flexible homebrew feat.',
        source: 'Homebrew Workshop',
        ability_score_increase: { strength: 1, intelligence: 1 },
      }],
      { spellPlan: {}, spells: {}, warlockPlan: null, warlock: {} },
    );

    expect(enhanced.strength).toBe(11);
    expect(enhanced.intelligence).toBe(11);
    expect(enhanced.feats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        name: 'Mighty Mind',
        ability_score_increase: { strength: 1, intelligence: 1 },
      }),
    ]));
  });

  test('applies an explicit homebrew feat ability choice only to the selected ability', () => {
    const abilityIncrease = { choose: 1, from: ['strength', 'dexterity'], amount: 1 };
    const enhanced = applyStartingLevelChoicesToPayload(
      basePayload({ strength: 10, dexterity: 10 }),
      {
        'asi-4': {
          mode: 'feat',
          featName: 'Flexible Athlete',
          featAbilityChoices: ['dexterity'],
          featAbilityScoreIncrease: abilityIncrease,
        },
      },
      [{
        name: 'Flexible Athlete',
        description: 'Choose Strength or Dexterity.',
        source: 'Homebrew Workshop',
        ability_score_increase: abilityIncrease,
      }],
      { spellPlan: {}, spells: {}, warlockPlan: null, warlock: {} },
    );

    expect(enhanced.strength).toBe(10);
    expect(enhanced.dexterity).toBe(11);
    expect(enhanced.feats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        name: 'Flexible Athlete',
        ability_score_increase: abilityIncrease,
        ability_score_choices: ['dexterity'],
      }),
    ]));
  });

  test('does not partially apply an unresolved homebrew feat ability choice', () => {
    const abilityIncrease = { choose: 2, from: ['strength', 'dexterity', 'constitution'], amount: 1 };
    const enhanced = applyStartingLevelChoicesToPayload(
      basePayload({ strength: 10, dexterity: 10, constitution: 10 }),
      {
        'asi-4': {
          mode: 'feat',
          featName: 'Split Training',
          featAbilityChoices: ['strength'],
          featAbilityScoreIncrease: abilityIncrease,
        },
      },
      [{ name: 'Split Training', ability_score_increase: abilityIncrease }],
      { spellPlan: {}, spells: {}, warlockPlan: null, warlock: {} },
    );

    expect(enhanced.strength).toBe(10);
    expect(enhanced.dexterity).toBe(10);
    expect(enhanced.constitution).toBe(10);
    expect(enhanced.feats[0].ability_score_choices).toEqual(['strength']);
  });

  test('applies ASI choices to nested imported ability score shapes and aliases', () => {
    const enhanced = applyStartingLevelChoicesToPayload(
      {
        name: 'Nested Hero',
        character_class: 'Rogue',
        level: 4,
        abilityScores: { DEX: 15, CON: 12 },
        abilities: { Dex: { score: 15, label: 'DEX' }, Con: { score: 12, label: 'CON' } },
        feats: [],
      },
      { 'asi-4': { mode: 'asi', abilityOne: 'dexterity', abilityTwo: 'constitution' } },
      [],
      { spellPlan: {}, spells: {}, warlockPlan: null, warlock: {} },
    );

    expect(enhanced.abilityScores.DEX).toBe(16);
    expect(enhanced.abilityScores.CON).toBe(13);
    expect(enhanced.abilities.Dex).toEqual({ score: 16, label: 'DEX' });
    expect(enhanced.abilities.Con).toEqual({ score: 13, label: 'CON' });
    expect(enhanced.dexterity).toBeUndefined();
  });

  test('keeps top-level and nested ability scores in sync when both are present', () => {
    const enhanced = applyStartingLevelChoicesToPayload(
      basePayload({
        DEX: 15,
        abilityScores: { DEX: 15 },
        scores: { Dex: { score: 15, source: 'import' } },
      }),
      { 'asi-4': { mode: 'asi', abilityOne: 'dexterity', abilityTwo: 'dexterity' } },
      [],
      { spellPlan: {}, spells: {}, warlockPlan: null, warlock: {} },
    );

    expect(enhanced.DEX).toBe(17);
    expect(enhanced.abilityScores.DEX).toBe(17);
    expect(enhanced.scores.Dex).toEqual({ score: 17, source: 'import' });
  });

  test('does not save invalid stale Pact Boon or Mystic Arcanum choices', () => {
    const enhanced = applyStartingLevelChoicesToPayload(
      basePayload({
        character_class: 'Warlock',
        charisma: 16,
        pact_boon: 'Pact of the Blade',
        pactBoon: 'Pact of the Blade',
        mystic_arcanum: [{ name: 'Eyebite', level: 6 }],
      }),
      {},
      [],
      {
        spellPlan: { cantripTarget: 0, knownTarget: 0, preparedTarget: 0, arcanumLevels: [] },
        spells: { arcanum: { 6: 'Eyebite' } },
        warlockPlan: { pactBoonRequired: false, invocationCount: 1 },
        warlock: { pactBoon: 'Pact of the Tome', invocations: ['Agonizing Blast', 'Devil’s Sight'] },
      },
    );

    expect(enhanced.pact_boon).toBeUndefined();
    expect(enhanced.pactBoon).toBeUndefined();
    expect(enhanced.mystic_arcanum).toBeUndefined();
    expect(enhanced.eldritch_invocations).toEqual(['Agonizing Blast']);
  });

  test('clears stale saved spell fields when a build no longer supports them', () => {
    const enhanced = applyStartingLevelChoicesToPayload(
      basePayload({
        character_class: 'Fighter',
        cantrips_known: [{ name: 'Fire Bolt', level: 0 }],
        cantrips: [{ name: 'Fire Bolt', level: 0 }],
        spells_known: [{ name: 'Hex', level: 1 }],
        known_spells: [{ name: 'Hex', level: 1 }],
        prepared_spells: [{ name: 'Shield', level: 1 }],
        spells_prepared: [{ name: 'Shield', level: 1 }],
        preparedSpells: [{ name: 'Shield', level: 1 }],
      }),
      {},
      [],
      {
        spellPlan: { cantripTarget: 0, knownTarget: 0, preparedTarget: 0, arcanumLevels: [] },
        spells: {},
        warlockPlan: null,
        warlock: {},
      },
    );

    expect(enhanced.cantrips_known).toBeUndefined();
    expect(enhanced.cantrips).toBeUndefined();
    expect(enhanced.spells_known).toBeUndefined();
    expect(enhanced.known_spells).toBeUndefined();
    expect(enhanced.prepared_spells).toBeUndefined();
    expect(enhanced.spells_prepared).toBeUndefined();
    expect(enhanced.preparedSpells).toBeUndefined();
  });
});

describe('2024 level 1 casters who prepare spells', () => {
  test.each(['Bard', 'Sorcerer', 'Warlock'])('a level 1 %s keeps the spells chosen in the creator', (className) => {
    const plan = buildStartingLevelChoicePlan({ className, startingLevel: 1, edition: '2024', abilities: { charisma: 16 } });
    const payload = {
      ...basePayload({ character_class: className, rules_edition: '2024', charisma: 16 }),
      cantrips_known: [{ name: 'Minor Illusion', level: 0 }, { name: 'Light', level: 0 }],
      spells_known: [{ name: 'Charm Person', level: 1 }, { name: 'Sleep', level: 1 }],
    };
    const saved = applyStartingLevelChoicesToPayload(payload, {}, [], { spells: {}, spellPlan: plan.spellPlan });
    expect((saved.spells_prepared || []).map(spell => spell.name || spell)).toEqual(['Charm Person', 'Sleep']);
    expect(saved.cantrips_known).toHaveLength(2);
  });
});
