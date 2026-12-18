// Small rules helpers for the character creator (FullCharacterCreatorV2):
// ability bonuses, starting gold, subclass levels, class skill lists and
// spell search. Kept free of React so they can be tested on their own.
import { ALL_SKILLS } from './raceSkills';

const arr = (value) => Array.isArray(value) ? value.filter(Boolean) : [];

export const ABILITIES = ['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'];
export const LABELS = { strength: 'STR', dexterity: 'DEX', constitution: 'CON', intelligence: 'INT', wisdom: 'WIS', charisma: 'CHA' };
export const SUBCLASS_LEVEL_2014 = { Barbarian: 3, Bard: 3, Cleric: 1, Druid: 2, Fighter: 3, Monk: 3, Paladin: 3, Ranger: 3, Rogue: 3, Sorcerer: 1, Warlock: 1, Wizard: 2 };
export const STARTING_GOLD_2014_BY_CLASS = {
  Barbarian: { formula: '2d4 × 10 gp', dice: 2, die: 4, multiplier: 10, average: 50 },
  Bard: { formula: '5d4 × 10 gp', dice: 5, die: 4, multiplier: 10, average: 125 },
  Cleric: { formula: '5d4 × 10 gp', dice: 5, die: 4, multiplier: 10, average: 125 },
  Druid: { formula: '2d4 × 10 gp', dice: 2, die: 4, multiplier: 10, average: 50 },
  Fighter: { formula: '5d4 × 10 gp', dice: 5, die: 4, multiplier: 10, average: 125 },
  Monk: { formula: '5d4 gp', dice: 5, die: 4, multiplier: 1, average: 13 },
  Paladin: { formula: '5d4 × 10 gp', dice: 5, die: 4, multiplier: 10, average: 125 },
  Ranger: { formula: '5d4 × 10 gp', dice: 5, die: 4, multiplier: 10, average: 125 },
  Rogue: { formula: '4d4 × 10 gp', dice: 4, die: 4, multiplier: 10, average: 100 },
  Sorcerer: { formula: '3d4 × 10 gp', dice: 3, die: 4, multiplier: 10, average: 75 },
  Warlock: { formula: '4d4 × 10 gp', dice: 4, die: 4, multiplier: 10, average: 100 },
  Wizard: { formula: '4d4 × 10 gp', dice: 4, die: 4, multiplier: 10, average: 100 },
};
export const STARTING_GOLD_2024 = { formula: '50 gp', dice: 0, die: 0, multiplier: 1, average: 50, fixed: true };
export const spellName = (spell) => typeof spell === 'string' ? spell : spell?.name || '';
export const getStartingGoldRule = (characterClass, edition) => edition === '2024' ? STARTING_GOLD_2024 : STARTING_GOLD_2014_BY_CLASS[characterClass] || { formula: '4d4 × 10 gp', dice: 4, die: 4, multiplier: 10, average: 100 };
export const getSubclassLevel = (characterClass, edition) => edition === '2024' ? 3 : SUBCLASS_LEVEL_2014[characterClass] || 3;
export const normalizeEquipmentMode = (mode) => mode === 'gold' ? 'gold' : 'equipment';
export const searchMatch = (spell, search) => {
  const needle = String(search || '').trim().toLowerCase();
  if (!needle) return true;
  if (typeof spell === 'string') return spell.toLowerCase().includes(needle);
  if (needle.includes('damage') && spell.damage) return true;
  if ((needle.includes('heal') || needle.includes('healing')) && spell.healing) return true;
  return [spell.name, spell.school, spell.description, spell.damage, spell.damageType, spell.healing].filter(Boolean).join(' ').toLowerCase().includes(needle);
};
export function classSkillOptions(classData) {
  if (!classData) return [];
  if (classData.skillChoices === 'any') return [...ALL_SKILLS];
  return arr(classData.skillChoices);
}
export function toSpellEntry(spell, fallbackLevel) {
  const name = spellName(spell) || String(spell || '');
  return {
    ...(typeof spell === 'object' && spell ? spell : {}),
    name,
    level: Number(typeof spell === 'object' ? spell?.level ?? fallbackLevel : fallbackLevel),
    school: typeof spell === 'object' ? spell?.school || '' : '',
    description: typeof spell === 'object' ? spell?.description || '' : '',
  };
}
export function abilityBonus({ edition, raceData, subrace, backgroundData, floatingAsi }) {
  const bonus = Object.fromEntries(ABILITIES.map((ability) => [ability, 0]));
  if (edition === '2024') {
    Object.entries(backgroundData?.asi2024 || {}).forEach(([ability, value]) => {
      if (bonus[ability] !== undefined) bonus[ability] += Number(value) || 0;
    });
    return bonus;
  }
  const asi = raceData?.asi2014 || {};
  if (asi.all) ABILITIES.forEach((ability) => { bonus[ability] += Number(asi.all) || 0; });
  Object.entries(asi).forEach(([ability, value]) => {
    if (ability !== 'choice' && bonus[ability] !== undefined) bonus[ability] += Number(value) || 0;
  });
  Object.entries(raceData?.subraces?.[subrace]?.asi2014 || {}).forEach(([ability, value]) => {
    if (bonus[ability] !== undefined) bonus[ability] += Number(value) || 0;
  });
  Object.entries(floatingAsi || {}).forEach(([ability, value]) => {
    if (bonus[ability] !== undefined) bonus[ability] += Number(value) || 0;
  });
  return bonus;
}
export function bonusText(bonus) {
  const entries = Object.entries(bonus || {}).filter(([, value]) => Number(value) > 0);
  return entries.length ? entries.map(([ability, value]) => `${LABELS[ability]} +${value}`).join(', ') : 'No direct ability bonus here';
}
