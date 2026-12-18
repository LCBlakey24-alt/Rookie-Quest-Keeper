import { ALL_SKILLS } from './raceSkills';
import {
  abilityBonus, bonusText, classSkillOptions, getStartingGoldRule, getSubclassLevel,
  normalizeEquipmentMode, searchMatch, toSpellEntry,
} from './fullCreatorRules';

describe('ability bonuses in the creator', () => {
  test('2014: race, subrace and floating bonuses add up', () => {
    const raceData = { asi2014: { charisma: 2, choice: 2 }, subraces: { Hill: { asi2014: { wisdom: 1 } } } };
    const bonus = abilityBonus({ edition: '2014', raceData, subrace: 'Hill', floatingAsi: { strength: 1, dexterity: 1 } });
    expect(bonus).toMatchObject({ charisma: 2, wisdom: 1, strength: 1, dexterity: 1, constitution: 0, intelligence: 0 });
  });

  test('2014 Human: +1 to every score', () => {
    const bonus = abilityBonus({ edition: '2014', raceData: { asi2014: { all: 1 } } });
    expect(Object.values(bonus)).toEqual([1, 1, 1, 1, 1, 1]);
  });

  test('2024: the background gives the bonus and the species gives none', () => {
    const bonus = abilityBonus({ edition: '2024', raceData: { asi2014: { all: 1 } }, backgroundData: { asi2024: { intelligence: 2, wisdom: 1 } } });
    expect(bonus).toMatchObject({ intelligence: 2, wisdom: 1, strength: 0 });
  });

  test('bonus text lists only the raised scores', () => {
    expect(bonusText({ strength: 2, dexterity: 0, wisdom: 1 })).toBe('STR +2, WIS +1');
    expect(bonusText({})).toBe('No direct ability bonus here');
  });
});

describe('class and equipment rules in the creator', () => {
  test('starting gold: 2014 by class, 2024 a fixed 50 gp', () => {
    expect(getStartingGoldRule('Monk', '2014').formula).toBe('5d4 gp');
    expect(getStartingGoldRule('Unknown', '2014').average).toBe(100);
    expect(getStartingGoldRule('Monk', '2024')).toMatchObject({ average: 50, fixed: true });
  });

  test('subclass level: 2014 by class, 2024 always level 3', () => {
    expect(getSubclassLevel('Cleric', '2014')).toBe(1);
    expect(getSubclassLevel('Wizard', '2014')).toBe(2);
    expect(getSubclassLevel('Cleric', '2024')).toBe(3);
  });

  test('class skill options: a list, or every skill for "any"', () => {
    expect(classSkillOptions({ skillChoices: ['Athletics', '', 'Survival'] })).toEqual(['Athletics', 'Survival']);
    expect(classSkillOptions({ skillChoices: 'any' })).toEqual(ALL_SKILLS);
    expect(classSkillOptions(null)).toEqual([]);
  });

  test('equipment mode is gold or equipment', () => {
    expect(normalizeEquipmentMode('gold')).toBe('gold');
    expect(normalizeEquipmentMode('anything')).toBe('equipment');
  });
});

describe('spells in the creator', () => {
  test('search matches names, schools and damage or healing words', () => {
    expect(searchMatch('Fire Bolt', 'fire')).toBe(true);
    expect(searchMatch({ name: 'Shield', school: 'Abjuration' }, 'abjur')).toBe(true);
    expect(searchMatch({ name: 'Cure Wounds', healing: '1d8' }, 'healing')).toBe(true);
    expect(searchMatch({ name: 'Shield' }, 'fire')).toBe(false);
    expect(searchMatch({ name: 'Shield' }, '  ')).toBe(true);
  });

  test('spell entries keep their own level or take the fallback', () => {
    expect(toSpellEntry('Light', 0)).toEqual({ name: 'Light', level: 0, school: '', description: '' });
    expect(toSpellEntry({ name: 'Sleep', level: 1, school: 'Enchantment' }, 0)).toMatchObject({ name: 'Sleep', level: 1, school: 'Enchantment' });
  });
});
