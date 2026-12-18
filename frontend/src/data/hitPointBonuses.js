/**
 * Extra maximum hit points that scale with level.
 *
 * - Dwarven Toughness (2014 Hill Dwarf, every 2024 Dwarf): +1 per level.
 * - Draconic Resilience (Draconic Bloodline / Draconic Sorcery): +1 per
 *   sorcerer level once the subclass is chosen.
 * - Tough feat: +2 per level.
 */
const lower = (value) => String(value || '').trim().toLowerCase();
const featName = (feat) => lower(typeof feat === 'string' ? feat : feat?.name);

export function hitPointBonusPerLevel(payload = {}) {
  const edition = String(payload.rules_edition || payload.edition || '2014');
  const race = lower(payload.race);
  const subrace = lower(payload.subrace);
  const className = lower(payload.character_class || payload.characterClass);
  const subclass = lower(payload.subclass);
  const feats = Array.isArray(payload.feats) ? payload.feats : [];

  let bonus = 0;
  if (subrace === 'hill dwarf' || (edition === '2024' && race === 'dwarf')) bonus += 1;
  if (className === 'sorcerer' && subclass.startsWith('draconic')) bonus += 1;
  if (feats.some((feat) => featName(feat) === 'tough')) bonus += 2;
  return bonus;
}

export function hitPointBonus(payload = {}, level = 1) {
  return hitPointBonusPerLevel(payload) * Math.max(1, Number(level) || 1);
}
