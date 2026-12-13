import { combatantDefences, hasStatBlock, statBlockRecord } from './combatantReference';

describe('combat tracker reference helpers', () => {
  test('lists only the defences the record actually has', () => {
    expect(combatantDefences({
      damage_vulnerabilities: ['bludgeoning'],
      damage_resistances: [],
      damage_immunities: 'poison',
      condition_immunities: ['exhaustion', 'poisoned'],
    })).toEqual([
      { label: 'Vulnerable', value: 'bludgeoning' },
      { label: 'Immune', value: 'poison' },
      { label: 'Cannot be', value: 'exhaustion, poisoned' },
    ]);
    expect(combatantDefences({ damage_resistances: 'None' })).toEqual([]);
    expect(combatantDefences({})).toEqual([]);
  });

  test('offers a stat block only for creatures with recorded statistics', () => {
    expect(hasStatBlock({ type: 'enemy', actions: [{ name: 'Bite' }] })).toBe(true);
    expect(hasStatBlock({ type: 'enemy', stats: { strength: 10 } })).toBe(true);
    expect(hasStatBlock({ type: 'enemy', name: 'Bandit', hp: 11, ac: 12 })).toBe(false);
    expect(hasStatBlock({ type: 'player', actions: [{ name: 'Longsword' }] })).toBe(false);
  });

  test('restores the creature type and live HP for the stat block', () => {
    const record = statBlockRecord({ type: 'enemy', creature_type: 'undead', hp: 4, maxHp: 13, name: 'Skeleton' });
    expect(record).toEqual(expect.objectContaining({ type: 'undead', hp: 4, max_hp: 13, name: 'Skeleton' }));
    expect(statBlockRecord({ type: 'npc', name: 'Ally' }).type).toBe('');
  });

  test('hiding enemy HP removes every HP number from the stat block record', () => {
    const record = statBlockRecord(
      { type: 'enemy', name: 'Ogre', hp: 30, maxHp: 59, hit_points: 59, current_hp: 30, max_hit_points: 59 },
      { hideHp: true },
    );
    for (const key of ['hp', 'maxHp', 'max_hp', 'hit_points', 'current_hp', 'max_hit_points']) {
      expect(record[key]).toBeUndefined();
    }
    expect(record.name).toBe('Ogre');
  });
});
