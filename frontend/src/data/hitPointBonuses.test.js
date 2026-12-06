import { hitPointBonus, hitPointBonusPerLevel } from './hitPointBonuses';

describe('hitPointBonuses', () => {
  test('Hill Dwarf adds 1 per level, Mountain Dwarf adds nothing', () => {
    expect(hitPointBonus({ race: 'Dwarf', subrace: 'Hill Dwarf' }, 5)).toBe(5);
    expect(hitPointBonus({ race: 'Dwarf', subrace: 'Mountain Dwarf' }, 5)).toBe(0);
  });

  test('every 2024 Dwarf has Dwarven Toughness', () => {
    expect(hitPointBonusPerLevel({ rules_edition: '2024', race: 'Dwarf' })).toBe(1);
  });

  test('Draconic Sorcerer adds 1 per level', () => {
    expect(hitPointBonus({ character_class: 'Sorcerer', subclass: 'Draconic Bloodline' }, 3)).toBe(3);
    expect(hitPointBonus({ character_class: 'Sorcerer', subclass: 'Wild Magic' }, 3)).toBe(0);
  });

  test('Tough adds 2 per level, as a string or a feat object', () => {
    expect(hitPointBonus({ feats: ['Tough'] }, 4)).toBe(8);
    expect(hitPointBonus({ feats: [{ name: 'Tough', source: 'origin' }] }, 1)).toBe(2);
  });

  test('bonuses stack', () => {
    expect(hitPointBonusPerLevel({ race: 'Dwarf', subrace: 'Hill Dwarf', feats: ['Tough'] })).toBe(3);
  });
});
