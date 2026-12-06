import { calculateArmorAc, findArmorRule } from './armorRules5e';
import { findWeaponRule } from './equipmentRules5e';
import { itemsFromStartingEquipmentLabels } from './startingEquipmentItems';
import { getStartingEquipmentGroups } from './startingEquipmentRules';
import { rollDie } from './diceRoller';

const asArray = (value) => Array.isArray(value) ? value.filter(Boolean) : [];
const abilityMod = (score = 10) => Math.floor((Number(score || 10) - 10) / 2);
const EMPTY_CURRENCY = { copper: 0, silver: 0, electrum: 0, gold: 0, platinum: 0 };
const CURRENCY_FIELD = { cp: 'copper', sp: 'silver', ep: 'electrum', gp: 'gold', pp: 'platinum' };

export function rollStartingGoldRule(rule = {}, rng = Math.random) {
  if (rule.fixed) return Math.max(0, Number(rule.average || 0));
  const dice = Math.max(0, Number(rule.dice || 0));
  const die = Math.max(1, Number(rule.die || 1));
  const multiplier = Math.max(0, Number(rule.multiplier || 1));
  let total = 0;
  for (let index = 0; index < dice; index += 1) total += rollDie(die, rng);
  return total * multiplier;
}

/**
 * Starting gold with the individual dice kept, so the creator can throw them
 * in the 3D tray. `total` matches what rollStartingGoldRule would save.
 */
export function rollStartingGoldDice(rule = {}, rng = Math.random) {
  if (rule.fixed) return { dice: [], total: Math.max(0, Number(rule.average || 0)), multiplier: 1 };
  const count = Math.max(0, Number(rule.dice || 0));
  const sides = Math.max(1, Number(rule.die || 1));
  const multiplier = Math.max(0, Number(rule.multiplier || 1));
  const dice = Array.from({ length: count }, () => ({ sides, result: rollDie(sides, rng) }));
  return { dice, multiplier, total: dice.reduce((sum, die) => sum + die.result, 0) * multiplier };
}

export function splitStartingCurrency(labels = []) {
  const currency = { ...EMPTY_CURRENCY };
  const equipmentLabels = [];

  asArray(labels).forEach(label => {
    const match = String(label).trim().match(/^(\d+)\s*(cp|sp|ep|gp|pp)$/i);
    if (!match) {
      equipmentLabels.push(label);
      return;
    }
    const field = CURRENCY_FIELD[match[2].toLowerCase()];
    currency[field] += Number(match[1]) || 0;
  });

  return { equipmentLabels, currency };
}

export function defaultStartingEquipmentChoices(className = '') {
  return Object.fromEntries(
    getStartingEquipmentGroups(className)
      .filter(group => Array.isArray(group.options) && group.options.length > 0)
      .map(group => [group.id, group.options[0]]),
  );
}

export function startingEquipmentChoicesComplete(className = '', selections = {}, fallbackClassEquipment = []) {
  const groups = getStartingEquipmentGroups(className);
  if (!groups.length) return asArray(fallbackClassEquipment).length > 0;

  return groups.every(group => {
    const selected = selections?.[group.id];
    return Boolean(selected && group.options?.includes(selected));
  });
}

export function selectedStartingEquipmentLabels({
  className = '',
  selections = {},
  fallbackClassEquipment = [],
  backgroundEquipment = [],
} = {}) {
  const groups = getStartingEquipmentGroups(className);
  const classLabels = groups.length
    ? groups.flatMap(group => {
      const selected = selections?.[group.id];
      return selected && group.options?.includes(selected) ? [selected] : [];
    })
    : asArray(fallbackClassEquipment);

  return Array.from(new Set([...classLabels, ...asArray(backgroundEquipment)]));
}

function itemName(item = {}) {
  return String(item?.name || item?.item_name || item?.label || item?.title || '');
}

function equipmentIndexes(items = []) {
  let armorIndex = -1;
  let shieldIndex = -1;
  const weaponIndexes = [];

  items.forEach((item, index) => {
    const armorRule = findArmorRule(item);
    if (armorRule?.category === 'shield' && shieldIndex < 0) {
      shieldIndex = index;
      return;
    }
    if (armorRule && armorIndex < 0) {
      armorIndex = index;
      return;
    }
    if (findWeaponRule(item)) weaponIndexes.push(index);
  });

  return { armorIndex, shieldIndex, weaponIndexes };
}

/** Draconic Bloodline (2014) or Draconic Sorcery (2024) sorcerers. */
export function isDraconicSorcerer(className = '', subclass = '') {
  return className === 'Sorcerer' && /draconic/i.test(String(subclass || ''));
}

function unarmoredAcForClass(className, abilities, hasShield, { subclass = '', edition = '2014' } = {}) {
  const dexMod = abilityMod(abilities?.dexterity);
  // Draconic Resilience: 13 + DEX (2014) or 10 + DEX + CHA (2024) without armour.
  if (isDraconicSorcerer(className, subclass)) {
    return String(edition) === '2024' ? 10 + dexMod + abilityMod(abilities?.charisma) : 13 + dexMod;
  }
  if (className === 'Monk' && !hasShield) {
    return 10 + dexMod + abilityMod(abilities?.wisdom);
  }
  if (className === 'Barbarian') {
    return 10 + dexMod + abilityMod(abilities?.constitution);
  }
  return 10 + dexMod;
}

export function buildFullBuilderEquipmentState({
  className = '',
  selections = {},
  fallbackClassEquipment = [],
  backgroundEquipment = [],
  abilities = {},
  fightingStyle = '',
  subclass = '',
  edition = '2014',
} = {}) {
  const sourceLabels = selectedStartingEquipmentLabels({
    className,
    selections,
    fallbackClassEquipment,
    backgroundEquipment,
  });
  const { equipmentLabels: labels, currency } = splitStartingCurrency(sourceLabels);
  const rawItems = itemsFromStartingEquipmentLabels(labels);
  const { armorIndex, shieldIndex, weaponIndexes } = equipmentIndexes(rawItems);
  const equippedIndexes = new Set(
    [armorIndex, shieldIndex, weaponIndexes[0]].filter(index => index >= 0),
  );

  const items = rawItems.map((item, index) => ({
    ...item,
    equipped: equippedIndexes.has(index),
    is_equipped: equippedIndexes.has(index),
  }));

  const armor = armorIndex >= 0 ? items[armorIndex] : null;
  const shield = shieldIndex >= 0 ? items[shieldIndex] : null;
  const mainHand = weaponIndexes.length ? items[weaponIndexes[0]] : null;
  const offHand = shield || (weaponIndexes.length > 1 ? items[weaponIndexes[1]] : null);
  const dexMod = abilityMod(abilities?.dexterity);
  const unarmoredAc = unarmoredAcForClass(className, abilities, Boolean(shield), { subclass, edition });

  let armorClass = calculateArmorAc({
    armor,
    shield,
    dexMod,
    unarmoredAc,
  });

  if (armor && String(fightingStyle || '').trim().toLowerCase() === 'defense') {
    armorClass += 1;
  }

  return {
    labels,
    sourceLabels,
    currency,
    items,
    armorClass,
    equipped: {
      armor,
      shield,
      mainHand,
      offHand,
    },
    summary: {
      armor: itemName(armor),
      shield: itemName(shield),
      mainHand: itemName(mainHand),
      offHand: itemName(offHand),
    },
  };
}

/**
 * Armour Class for a finished creator payload, from its equipped armour and
 * shield and its final ability scores. Used after level choices (ASIs, a
 * subclass) change the scores the creator first worked from.
 */
export function armorClassForPayload(payload = {}) {
  const equipped = payload?.equipped || {};
  const armor = equipped.armor || null;
  const shield = equipped.shield || null;
  const abilities = {
    dexterity: payload.dexterity,
    wisdom: payload.wisdom,
    constitution: payload.constitution,
    charisma: payload.charisma,
  };
  const edition = payload.rules_edition || payload.edition || '2014';
  const unarmoredAc = unarmoredAcForClass(payload.character_class, abilities, Boolean(shield), { subclass: payload.subclass, edition });
  let armorClass = calculateArmorAc({ armor, shield, dexMod: abilityMod(abilities.dexterity), unarmoredAc });
  const defense = (payload.class_features || []).some((feature) => /fighting style:\s*defen[cs]e/i.test(String(feature?.name || feature || '')));
  if (armor && defense) armorClass += 1;
  return armorClass;
}
