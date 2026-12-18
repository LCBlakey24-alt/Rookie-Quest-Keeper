// Read-only reference helpers for monster and NPC cards in the combat tracker.
// Everything comes from the combatant's own record: nothing is looked up or
// invented, so a creature with no recorded defences simply shows none.

function listText(value) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(listText).filter(Boolean).join(', ');
  if (typeof value === 'object') return value.name ? String(value.name) : '';
  const text = String(value).trim();
  return /^(none|—|-)$/i.test(text) ? '' : text;
}

const DEFENCES = [
  ['Vulnerable', ['damage_vulnerabilities', 'vulnerabilities']],
  ['Resists', ['damage_resistances', 'resistances']],
  ['Immune', ['damage_immunities', 'immunities']],
  ['Cannot be', ['condition_immunities']],
];

/** Damage and condition defences worth seeing before applying damage. */
export function combatantDefences(combatant = {}) {
  return DEFENCES.map(([label, keys]) => {
    const value = keys.map(key => listText(combatant[key])).find(Boolean) || '';
    return value ? { label, value } : null;
  }).filter(Boolean);
}

const STAT_FIELDS = [
  'stats', 'ability_scores', 'actions', 'attacks', 'special_abilities', 'bonus_actions',
  'reactions', 'legendary_actions', 'spells', 'speed', 'saving_throws', 'senses',
];

function present(value) {
  if (value === null || value === undefined || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return true;
}

/** True when the record carries enough to be worth a stat block. */
export function hasStatBlock(combatant = {}) {
  if (combatant.type === 'player') return false;
  return STAT_FIELDS.some(key => present(combatant[key]));
}

/**
 * Shape a combatant for NpcCompactStatBlock. The tracker uses `type` for its
 * side (enemy/npc), so the creature type is restored from `creature_type`,
 * and HP shows the live value from the fight.
 */
export function statBlockRecord(combatant = {}, { hideHp = false } = {}) {
  const {
    type: side, creature_type: creatureType,
    hp, maxHp, max_hp: maxHpField, hit_points: hitPoints, current_hp: currentHp, max_hit_points: maxHitPoints,
    ...rest
  } = combatant;
  const record = {
    ...rest,
    type: creatureType || '',
    role: rest.role || (side === 'npc' ? 'NPC' : ''),
  };
  // "Hide enemy HP" keeps exact numbers off the screen: the block then shows
  // no HP at all rather than leaking it.
  if (!hideHp) {
    record.hp = hp;
    record.max_hp = maxHp ?? maxHpField;
  }
  return record;
}
