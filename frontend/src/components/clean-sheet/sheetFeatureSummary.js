import { getCharacterClassFeatures } from '@/data/characterFeatureSelectors';
import { featureTypeLabel, toArray } from './cleanSheetUtils';

/*
 * What the Features tab needs, worked out from the character alone, so the
 * classic sheet and the hexagon sheet show exactly the same list.
 */

export function rulesEditionOf(character) {
  return String(character?.rules_edition || character?.edition || character?.ruleset_id || '').includes('2024') ? '2024' : '2014';
}

/** Class-table features for the character's level plus those saved on the sheet, de-duplicated and in level order. */
export function buildClassFeatureSummary(character, rulesEdition = rulesEditionOf(character)) {
  // Each class at its own class level (a Fighter 1 / Wizard 10 is not a
  // Fighter 11). Class-table features only; subclass features come from
  // the sheet's own subclass section.
  const tableFeatures = getCharacterClassFeatures(character, rulesEdition).filter((feature) => feature.source !== 'subclass');
  const characterFeatures = toArray(character?.features || character?.class_features).map((feature, index) => (
    typeof feature === 'string'
      ? { name: feature, description: 'Saved on this character sheet.', type: 'passive', level: null, source: 'sheet' }
      : { ...feature, name: feature?.name || `Feature ${index + 1}`, source: 'sheet' }
  ));
  return dedupeFeatures([...tableFeatures, ...characterFeatures]);
}

/**
 * One entry per feature and level, in level order. A feature saved without a
 * level (an imported or older sheet stores just "Second Wind") is the same
 * feature as the class-table entry of that name, so it is dropped rather than
 * listed a second time. Features at several levels (Ability Score Improvement
 * at 4 and 8) stay separate.
 */
export function dedupeFeatures(features = []) {
  const nameOf = (feature) => String(feature.name).trim().toLowerCase();
  const usable = features.filter((feature) => feature?.name && !feature.isChoice);
  const levelled = new Set(usable.filter((feature) => feature.level).map(nameOf));
  const seen = new Set();
  return usable
    .filter((feature) => {
      if (!feature.level && levelled.has(nameOf(feature))) return false;
      const key = `${nameOf(feature)}-${feature.level || ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => Number(a.level || 999) - Number(b.level || 999));
}

export function groupByActionEconomy(features) {
  const groups = { Action: [], 'Bonus action': [], Reaction: [], Passive: [] };
  features.forEach((feature) => {
    const label = featureTypeLabel(feature.type);
    if (label === 'Action' || label === 'Special') groups.Action.push(feature);
    else if (label === 'Bonus action') groups['Bonus action'].push(feature);
    else if (label === 'Reaction') groups.Reaction.push(feature);
    else groups.Passive.push(feature);
  });
  return groups;
}

export function buildProficiencySummary(character) {
  return [
    ['Armor', toArray(character?.armor_proficiencies || character?.proficiencies?.armor)],
    ['Weapons', toArray(character?.weapon_proficiencies || character?.proficiencies?.weapons)],
    ['Tools', toArray(character?.tool_proficiencies || character?.proficiencies?.tools)],
    ['Languages', toArray(character?.languages || character?.proficiencies?.languages)],
  ];
}
