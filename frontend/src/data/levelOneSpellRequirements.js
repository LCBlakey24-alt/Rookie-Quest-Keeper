import { CANTRIPS_KNOWN, SPELLS_KNOWN } from './spellDatabase';
import { PREPARED_SPELLS_2024, getPreparedSpellCapacity } from './spellPreparationRules';

const mod = (score = 10) => Math.floor(((Number(score) || 10) - 10) / 2);
const CORE_2014 = new Set(['Bard', 'Cleric', 'Druid', 'Sorcerer', 'Warlock', 'Wizard']);

/**
 * How many cantrips and level 1 spells a core class picks at level 1.
 *
 * 2014: Clerics and Druids prepare WIS mod + 1; Bards, Sorcerers and
 * Warlocks learn a fixed number; Wizards write six spells in their book.
 * 2024: every caster prepares a fixed number from the class table (Cleric,
 * Druid, Bard and Wizard 4; Sorcerer, Warlock, Paladin and Ranger 2), and a
 * Wizard still writes six spells in the book. Returns null for classes this
 * does not cover (homebrew), so the caller can use its own rules.
 *
 * @returns {{ cantrips: number, spells: number, type: 'prepared'|'known'|'spellbook'|'none', prepared?: number } | null}
 */
export function coreLevelOneSpellRequirements(className = '', edition = '2014', scores = {}) {
  const cantrips = Number(CANTRIPS_KNOWN[className]?.[1] || 0);
  if (String(edition) === '2024' && PREPARED_SPELLS_2024[className]) {
    const prepared = getPreparedSpellCapacity({ className, level: 1, edition: '2024' });
    if (className === 'Wizard') return { cantrips, spells: 6, type: 'spellbook', prepared };
    return { cantrips, spells: prepared, type: 'prepared', prepared };
  }
  if (!CORE_2014.has(className)) return null;
  if (className === 'Wizard') return { cantrips: 3, spells: 6, type: 'spellbook', prepared: Math.max(1, mod(scores.intelligence) + 1) };
  if (className === 'Cleric') return { cantrips: 3, spells: Math.max(1, mod(scores.wisdom) + 1), type: 'prepared' };
  if (className === 'Druid') return { cantrips: 2, spells: Math.max(1, mod(scores.wisdom) + 1), type: 'prepared' };
  return { cantrips, spells: Number(SPELLS_KNOWN[className]?.[1] || 0), type: 'known' };
}
