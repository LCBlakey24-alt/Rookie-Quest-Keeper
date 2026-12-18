import { coreLevelOneSpellRequirements } from './levelOneSpellRequirements';

test('2014 level 1 picks follow the 2014 formulas', () => {
  expect(coreLevelOneSpellRequirements('Cleric', '2014', { wisdom: 16 })).toMatchObject({ cantrips: 3, spells: 4, type: 'prepared' });
  expect(coreLevelOneSpellRequirements('Bard', '2014')).toMatchObject({ cantrips: 2, spells: 4, type: 'known' });
  expect(coreLevelOneSpellRequirements('Wizard', '2014', { intelligence: 16 })).toMatchObject({ cantrips: 3, spells: 6, type: 'spellbook', prepared: 4 });
  expect(coreLevelOneSpellRequirements('Paladin', '2014')).toBeNull();
});

test('2024 level 1 casters prepare the fixed number from the class table', () => {
  expect(coreLevelOneSpellRequirements('Cleric', '2024', { wisdom: 18 })).toMatchObject({ spells: 4, type: 'prepared' });
  expect(coreLevelOneSpellRequirements('Sorcerer', '2024')).toMatchObject({ spells: 2, type: 'prepared' });
  expect(coreLevelOneSpellRequirements('Paladin', '2024')).toMatchObject({ cantrips: 0, spells: 2, type: 'prepared' });
  expect(coreLevelOneSpellRequirements('Ranger', '2024')).toMatchObject({ cantrips: 0, spells: 2, type: 'prepared' });
  expect(coreLevelOneSpellRequirements('Wizard', '2024')).toMatchObject({ spells: 6, type: 'spellbook', prepared: 4 });
});
