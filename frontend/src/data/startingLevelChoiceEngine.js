import { getAsiLevels, getChoicesForStartingLevel } from './classLevelRules';
import { CANTRIPS_KNOWN, SPELLCASTING_CLASSES, getSpellsForClass } from './spellDatabase';
import { classHasEditionSpellcasting, getEditionMaxSpellLevel } from './editionSpellSlotRules';
import {
  getKnownSpellTarget,
  getPreparedSpellCapacity,
  getPreparedSpellChangeRule,
  getSpellSelectionMode,
  getWizardSpellbookTarget,
} from './spellPreparationRules';
import { getWarlockBuilderOptions } from './warlockBuilderOptions';
import { getWarlockMysticArcanumLevels } from './warlockProgression';
import { offerableSpellLists } from './licensing/builtInContentPolicy';

export const ABILITY_OPTIONS = [
  ['strength', 'STR'],
  ['dexterity', 'DEX'],
  ['constitution', 'CON'],
  ['intelligence', 'INT'],
  ['wisdom', 'WIS'],
  ['charisma', 'CHA'],
];

export const SKILL_OPTIONS = [
  'Acrobatics', 'Animal Handling', 'Arcana', 'Athletics', 'Deception', 'History',
  'Insight', 'Intimidation', 'Investigation', 'Medicine', 'Nature', 'Perception',
  'Performance', 'Persuasion', 'Religion', 'Sleight of Hand', 'Stealth', 'Survival',
];

export const FIGHTING_STYLE_OPTIONS = [
  'Archery', 'Blind Fighting', 'Defense', 'Dueling', 'Great Weapon Fighting',
  'Interception', 'Protection', 'Thrown Weapon Fighting', 'Two-Weapon Fighting', 'Unarmed Fighting',
];

export const METAMAGIC_OPTIONS = [
  'Careful Spell', 'Distant Spell', 'Empowered Spell', 'Extended Spell', 'Heightened Spell',
  'Quickened Spell', 'Subtle Spell', 'Twinned Spell', 'Seeking Spell', 'Transmuted Spell',
];

export const MANEUVER_OPTIONS = [
  'Commander’s Strike', 'Disarming Attack', 'Distracting Strike', 'Evasive Footwork',
  'Feinting Attack', 'Goading Attack', 'Lunging Attack', 'Maneuvering Attack',
  'Menacing Attack', 'Parry', 'Precision Attack', 'Pushing Attack', 'Rally',
  'Riposte', 'Sweeping Attack', 'Trip Attack',
];

export const WARLOCK_INVOCATION_OPTIONS = [
  'Agonizing Blast',
  'Armor of Shadows',
  'Beast Speech',
  'Beguiling Influence',
  'Devil’s Sight',
  'Eldritch Mind',
  'Eldritch Sight',
  'Eldritch Spear',
  'Eyes of the Rune Keeper',
  'Fiendish Vigor',
  'Mask of Many Faces',
  'Misty Visions',
  'Repelling Blast',
  'Thief of Five Fates',
  'Book of Ancient Secrets',
  'Eldritch Smite',
  'Improved Pact Weapon',
  'Investment of the Chain Master',
  'One with Shadows',
  'Tomb of Levistus',
  'Ascendant Step',
  'Lifedrinker',
  'Shroud of Shadow',
  'Visions of Distant Realms',
  'Witch Sight',
];

const arr = (value) => Array.isArray(value) ? value.filter(Boolean) : [];
const displayName = (value) => typeof value === 'string' ? value : value?.name || value?.title || String(value || '');
const clampScore = (value) => Math.max(3, Math.min(20, Number(value || 10)));
const ABILITY_CONTAINER_KEYS = ['abilityScores', 'abilities', 'scores'];
const ABILITY_ALIASES = {
  strength: ['str', 'STR', 'Strength'],
  dexterity: ['dex', 'DEX', 'Dexterity'],
  constitution: ['con', 'CON', 'Constitution'],
  intelligence: ['int', 'INT', 'Intelligence'],
  wisdom: ['wis', 'WIS', 'Wisdom'],
  charisma: ['cha', 'CHA', 'Charisma'],
};

function targetFromTable(table = {}, level = 1) {
  const numericLevel = Math.max(1, Number(level || 1));
  return Object.entries(table)
    .map(([entryLevel, count]) => [Number(entryLevel), Number(count)])
    .filter(([entryLevel]) => entryLevel <= numericLevel)
    .sort((a, b) => b[0] - a[0])?.[0]?.[1] || 0;
}

function spellEntry(spell, fallbackLevel = 1) {
  if (spell && typeof spell === 'object') {
    return {
      ...spell,
      name: spell.name || spell.title || '',
      level: Number(spell.level ?? fallbackLevel),
      description: spell.description || '',
    };
  }
  return { name: String(spell || ''), level: fallbackLevel, description: '' };
}

function hasOwn(source = {}, key) {
  return Object.prototype.hasOwnProperty.call(source || {}, key);
}

function abilityAliases(ability) {
  const key = String(ability || '').toLowerCase();
  const canonical = Object.entries(ABILITY_ALIASES)
    .find(([name, aliases]) => name === key || aliases.map((alias) => String(alias).toLowerCase()).includes(key))?.[0] || key;
  return [canonical, ...(ABILITY_ALIASES[canonical] || [])];
}

function findAbilityKey(source = {}, ability) {
  const aliases = abilityAliases(ability);
  const exact = aliases.find((alias) => hasOwn(source, alias));
  if (exact) return exact;
  const aliasKeys = new Set(aliases.map((alias) => String(alias).toLowerCase()));
  return Object.keys(source || {}).find((key) => aliasKeys.has(String(key).toLowerCase())) || '';
}

function matchingAbilityKeys(source = {}, ability) {
  const aliasKeys = new Set(abilityAliases(ability).map((alias) => String(alias).toLowerCase()));
  return Object.keys(source || {}).filter((key) => aliasKeys.has(String(key).toLowerCase()));
}

function rawScoreValue(value) {
  return value && typeof value === 'object' ? value.score : value;
}

function scoreFromValue(value) {
  const numeric = Number(rawScoreValue(value));
  return Number.isFinite(numeric) && numeric > 0 ? numeric : 10;
}

function readAbilityScore(source = {}, ability) {
  // Imported sheets often carry a legacy scalar alongside a richer structured
  // ability container. Prefer the structured source so stale defaults cannot
  // override the imported score.
  const containerKey = ABILITY_CONTAINER_KEYS.find((key) => source?.[key] && findAbilityKey(source[key], ability));
  if (containerKey) {
    const abilityKey = findAbilityKey(source[containerKey], ability);
    if (abilityKey) return scoreFromValue(source[containerKey][abilityKey]);
  }
  const directKey = findAbilityKey(source, ability);
  return directKey ? scoreFromValue(source[directKey]) : 10;
}

function fightingStyleTarget(className, level) {
  if (className === 'Fighter' && level >= 1) return 1;
  if (['Paladin', 'Ranger'].includes(className) && level >= 2) return 1;
  return 0;
}

function expertiseTarget(className, level) {
  if (className === 'Rogue') return level >= 6 ? 4 : level >= 1 ? 2 : 0;
  if (className === 'Bard') return level >= 10 ? 4 : level >= 3 ? 2 : 0;
  return 0;
}

function metamagicTarget(className, level) {
  if (className !== 'Sorcerer' || level < 3) return 0;
  if (level >= 17) return 4;
  if (level >= 10) return 3;
  return 2;
}

function maneuverTarget(className, level) {
  if (className !== 'Fighter' || level < 3) return 0;
  if (level >= 15) return 9;
  if (level >= 10) return 7;
  if (level >= 7) return 5;
  return 3;
}

function clearFields(target, fields = []) {
  fields.forEach((field) => {
    delete target[field];
  });
}

function readPayloadAbilityScore(target = {}, ability) {
  return readAbilityScore(target, ability);
}

function writePayloadAbilityScore(target = {}, ability, score) {
  let wrote = false;

  // Keep every direct alias already present on an imported payload in sync.
  // Preserve metadata if a direct representation is object-shaped.
  matchingAbilityKeys(target, ability).forEach((directKey) => {
    const current = target[directKey];
    target[directKey] = current && typeof current === 'object' ? { ...current, score } : score;
    wrote = true;
  });

  ABILITY_CONTAINER_KEYS.forEach((containerKey) => {
    const container = target?.[containerKey];
    if (!container) return;
    const abilityKeys = matchingAbilityKeys(container, ability);
    if (!abilityKeys.length) return;
    const nextContainer = { ...container };
    abilityKeys.forEach((abilityKey) => {
      const current = container[abilityKey];
      nextContainer[abilityKey] = current && typeof current === 'object' ? { ...current, score } : score;
    });
    target[containerKey] = nextContainer;
    wrote = true;
  });

  if (!wrote) target[ability] = score;
}

function increasePayloadAbilityScore(target = {}, ability, amount = 1) {
  const nextScore = clampScore(readPayloadAbilityScore(target, ability) + amount);
  writePayloadAbilityScore(target, ability, nextScore);
}

function canonicalAbilityName(value) {
  const key = String(value || '').trim().toLowerCase();
  if (!key) return '';
  return ABILITY_OPTIONS.find(([ability]) => abilityAliases(ability).some((alias) => String(alias).toLowerCase() === key))?.[0] || '';
}

function positiveAmount(value, fallback = 1) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return fallback;
  return Math.max(1, Math.floor(numeric));
}

export function normaliseFeatAbilityScoreIncrease(featOrIncrease = {}) {
  const raw = featOrIncrease?.ability_score_increase
    ?? featOrIncrease?.abilityScoreIncrease
    ?? featOrIncrease;

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { raw: {}, fixed: [], choice: null };
  }

  const fixed = [];
  ABILITY_OPTIONS.forEach(([ability]) => {
    const key = findAbilityKey(raw, ability);
    if (!key) return;
    const amount = Number(raw[key]);
    if (!Number.isFinite(amount) || amount === 0) return;
    fixed.push({ ability, amount: Math.trunc(amount) });
  });

  const from = arr(raw.from ?? raw.options ?? raw.abilities)
    .map(canonicalAbilityName)
    .filter(Boolean)
    .filter((ability, index, values) => values.indexOf(ability) === index);
  const choose = Math.max(0, Math.floor(Number(raw.choose ?? raw.count ?? raw.limit ?? 0) || 0));
  const amount = positiveAmount(raw.amount ?? raw.value, 1);

  const directAbility = canonicalAbilityName(raw.ability ?? raw.stat);
  if (!from.length && !choose && directAbility && !fixed.some((entry) => entry.ability === directAbility)) {
    fixed.push({ ability: directAbility, amount });
  }

  return {
    raw: { ...raw },
    fixed,
    choice: choose > 0 && from.length
      ? { choose: Math.min(choose, from.length), from, amount }
      : null,
  };
}

export function resolveFeatAbilityChoices(featOrIncrease = {}, selected = []) {
  const increase = normaliseFeatAbilityScoreIncrease(featOrIncrease);
  if (!increase.choice) return [];
  const allowed = new Set(increase.choice.from);
  return arr(selected)
    .map(canonicalAbilityName)
    .filter((ability) => ability && allowed.has(ability))
    .filter((ability, index, values) => values.indexOf(ability) === index)
    .slice(0, increase.choice.choose);
}

export function getClassSpecificChoicePlan({ className, level = 1 } = {}) {
  const numericLevel = Math.max(1, Number(level || 1));
  const fightingStyleCount = fightingStyleTarget(className, numericLevel);
  const expertiseCount = expertiseTarget(className, numericLevel);
  const metamagicCount = metamagicTarget(className, numericLevel);
  const maneuverCount = maneuverTarget(className, numericLevel);

  return {
    className,
    level: numericLevel,
    fightingStyleCount,
    expertiseCount,
    metamagicCount,
    maneuverCount,
    fightingStyleOptions: FIGHTING_STYLE_OPTIONS,
    expertiseOptions: SKILL_OPTIONS,
    metamagicOptions: METAMAGIC_OPTIONS,
    maneuverOptions: MANEUVER_OPTIONS,
    hasChoices: fightingStyleCount > 0 || expertiseCount > 0 || metamagicCount > 0 || maneuverCount > 0,
  };
}

export function getFeatName(feat) {
  return displayName(feat);
}

export function getFeatOptions({ edition = '2014', level = 1, registryFeats = [], uploadedFeats = [] } = {}) {
  const category = String(edition) === '2024' && Number(level) >= 19 ? 'epic' : 'general';
  const all = [...arr(registryFeats), ...arr(uploadedFeats)];
  const seen = new Set();
  return all
    .filter((feat) => {
      const name = getFeatName(feat);
      if (!name || seen.has(name.toLowerCase())) return false;
      const rulesets = arr(feat.rulesets || feat.editions);
      const matchesEdition = !rulesets.length || rulesets.includes(String(edition));
      const matchesCategory = !feat.category || feat.category === category || (category === 'general' && feat.category === 'origin');
      if (!matchesEdition || !matchesCategory) return false;
      seen.add(name.toLowerCase());
      return true;
    })
    .sort((a, b) => getFeatName(a).localeCompare(getFeatName(b)));
}

export function getSpellChoicePlan({ className, level = 1, edition = '2014', abilities = {} } = {}) {
  const numericLevel = Math.max(1, Number(level || 1));
  const rulesCharacter = {
    character_class: className,
    class_levels: { [className]: numericLevel },
    level: numericLevel,
    rules_edition: String(edition),
  };
  const hasSpellcasting = classHasEditionSpellcasting(rulesCharacter, className, numericLevel);
  const maxSpellLevel = hasSpellcasting
    ? getEditionMaxSpellLevel(rulesCharacter, className, numericLevel)
    : 0;
  const spellLists = offerableSpellLists(getSpellsForClass(className) || {});
  const classInfo = SPELLCASTING_CLASSES[className] || null;
  const selectionMode = hasSpellcasting ? getSpellSelectionMode({ className, edition }) : 'none';
  const cantripTarget = hasSpellcasting ? targetFromTable(CANTRIPS_KNOWN[className] || {}, numericLevel) : 0;
  const knownTarget = hasSpellcasting ? getKnownSpellTarget({ className, level: numericLevel, edition }) : 0;
  const spellbookTarget = hasSpellcasting && selectionMode === 'spellbook' ? getWizardSpellbookTarget(numericLevel) : 0;
  const preparedTarget = hasSpellcasting ? getPreparedSpellCapacity({
    className,
    level: numericLevel,
    edition,
    abilityScore: classInfo?.ability ? readAbilityScore(abilities, classInfo.ability) : 10,
  }) : 0;
  const leveledSpells = [];

  for (let spellLevel = 1; spellLevel <= maxSpellLevel; spellLevel += 1) {
    arr(spellLists[spellLevel]).forEach((spell) => leveledSpells.push(spellEntry(spell, spellLevel)));
  }

  return {
    className,
    level: numericLevel,
    edition: String(edition).includes('2024') ? '2024' : '2014',
    maxSpellLevel,
    spellcastingType: selectionMode,
    spellSelectionMode: selectionMode,
    spellcastingAbility: classInfo?.ability || null,
    cantripTarget,
    knownTarget,
    spellbookTarget,
    preparedTarget,
    preparedSpellChange: getPreparedSpellChangeRule({ className, edition }),
    hasKnownSpellPicker: knownTarget > 0,
    hasSpellbookPicker: spellbookTarget > 0,
    hasPreparedSpellPicker: preparedTarget > 0,
    cantripOptions: arr(spellLists.cantrips).map((spell) => spellEntry(spell, 0)),
    spellOptions: leveledSpells,
    arcanumLevels: className === 'Warlock' && hasSpellcasting ? getWarlockMysticArcanumLevels(numericLevel) : [],
    classChoicePlan: getClassSpecificChoicePlan({ className, level: numericLevel }),
  };
}

export function getWarlockChoicePlan({ level = 1, edition = '2014' } = {}) {
  const options = getWarlockBuilderOptions({ level, edition });
  return {
    ...options,
    invocationOptions: WARLOCK_INVOCATION_OPTIONS,
  };
}

export function buildStartingLevelChoicePlan({ className, startingLevel = 1, edition = '2014', abilities = {} } = {}) {
  const level = Math.max(1, Math.min(20, Number(startingLevel || 1)));
  const baseChoices = getChoicesForStartingLevel({ className, startingLevel: level, edition });
  const asiLevels = getAsiLevels(className).filter((asiLevel) => asiLevel <= level);
  const spellPlan = getSpellChoicePlan({ className, level, edition, abilities });
  const warlockPlan = className === 'Warlock' ? getWarlockChoicePlan({ level, edition }) : null;
  const manualHooks = [];

  return {
    level,
    baseChoices,
    asiChoices: asiLevels.map((asiLevel) => ({ id: `asi-${asiLevel}`, level: asiLevel, type: 'asi_or_feat', label: `Level ${asiLevel} ASI / feat` })),
    spellChoices: baseChoices.filter((choice) => choice.type === 'spellcasting_start'),
    subclassChoices: baseChoices.filter((choice) => choice.type === 'subclass'),
    spellPlan,
    warlockPlan,
    manualHooks,
    hasChoices: baseChoices.length > 0
      || manualHooks.length > 0
      || spellPlan.hasKnownSpellPicker
      || spellPlan.hasSpellbookPicker
      || spellPlan.hasPreparedSpellPicker
      || spellPlan.classChoicePlan.hasChoices
      || Boolean(warlockPlan?.invocationsRequired),
  };
}

export function defaultAsiSelection(existing) {
  return {
    mode: existing?.mode || 'asi',
    abilityOne: existing?.abilityOne || 'strength',
    abilityTwo: existing?.abilityTwo || 'strength',
    featName: existing?.featName || '',
    featAbilityChoices: arr(existing?.featAbilityChoices || existing?.feat_ability_choices),
    featAbilityScoreIncrease: existing?.featAbilityScoreIncrease
      || existing?.feat_ability_score_increase
      || null,
  };
}

export function normaliseClassSpecificSelection(selection = {}, classPlan = {}) {
  return {
    fightingStyles: arr(selection.fightingStyles || selection.fighting_styles).slice(0, classPlan.fightingStyleCount || 0),
    expertise: arr(selection.expertise).slice(0, classPlan.expertiseCount || 0),
    metamagic: arr(selection.metamagic || selection.metamagic_options).slice(0, classPlan.metamagicCount || 0),
    maneuvers: arr(selection.maneuvers || selection.battle_master_maneuvers).slice(0, classPlan.maneuverCount || 0),
  };
}

export function normaliseSpellSelection(selection = {}, spellPlan = {}) {
  const permanentTarget = spellPlan.spellSelectionMode === 'spellbook'
    ? Number(spellPlan.spellbookTarget || 0)
    : Number(spellPlan.knownTarget || 0);
  return {
    cantrips: arr(selection.cantrips).slice(0, spellPlan.cantripTarget || 0),
    spells: arr(selection.spells).slice(0, permanentTarget),
    prepared: arr(selection.prepared).slice(0, spellPlan.preparedTarget || 0),
    classChoices: normaliseClassSpecificSelection(selection.classChoices, spellPlan.classChoicePlan),
    arcanum: selection.arcanum || {},
  };
}

export function normaliseWarlockSelection(selection = {}, warlockPlan = {}) {
  return {
    pactBoon: selection.pactBoon || '',
    invocations: arr(selection.invocations).slice(0, warlockPlan.invocationCount || 0),
  };
}

export function pruneStartingLevelDetailSelections(detailSelections = {}, { spellPlan = {}, warlockPlan = null } = {}) {
  const spellSelection = normaliseSpellSelection(detailSelections.spells, spellPlan);
  const arcanumLevels = new Set(arr(spellPlan.arcanumLevels).map(String));
  const arcanum = Object.fromEntries(
    Object.entries(spellSelection.arcanum || {}).filter(([spellLevel, name]) => name && arcanumLevels.has(String(spellLevel))),
  );
  const warlockSelection = normaliseWarlockSelection(detailSelections.warlock, warlockPlan || {});

  return {
    ...detailSelections,
    spells: { ...spellSelection, arcanum },
    warlock: {
      ...warlockSelection,
      pactBoon: warlockPlan?.pactBoonRequired ? warlockSelection.pactBoon : '',
    },
  };
}

export function applyStartingLevelChoicesToPayload(payload, selections = {}, featOptions = [], detailSelections = {}) {
  if (!payload || typeof payload !== 'object') return payload;
  const next = { ...payload };
  const feats = [...arr(payload.feats)];

  Object.entries(selections || {}).forEach(([choiceId, rawSelection]) => {
    if (!choiceId.startsWith('asi-')) return;
    const selection = defaultAsiSelection(rawSelection);
    if (selection.mode === 'feat') {
      const featName = selection.featName;
      if (!featName || feats.some((feat) => getFeatName(feat) === featName)) return;
      const feat = featOptions.find((item) => getFeatName(item) === featName) || { name: featName };
      const featAbilityIncrease = normaliseFeatAbilityScoreIncrease(
        feat?.ability_score_increase || feat?.abilityScoreIncrease || selection.featAbilityScoreIncrease || {},
      );
      const featAbilityChoices = resolveFeatAbilityChoices(featAbilityIncrease.raw, selection.featAbilityChoices);

      featAbilityIncrease.fixed.forEach(({ ability, amount }) => {
        increasePayloadAbilityScore(next, ability, amount);
      });

      if (featAbilityIncrease.choice && featAbilityChoices.length >= featAbilityIncrease.choice.choose) {
        featAbilityChoices.forEach((ability) => {
          increasePayloadAbilityScore(next, ability, featAbilityIncrease.choice.amount);
        });
      }

      feats.push({
        name: featName,
        description: feat.description || '',
        source: feat.source || feat.source_label || 'level-up',
        level_choice: Number(choiceId.replace('asi-', '')) || undefined,
        ...(Object.keys(featAbilityIncrease.raw).length
          ? { ability_score_increase: featAbilityIncrease.raw }
          : {}),
        ...(featAbilityIncrease.choice
          ? { ability_score_choices: featAbilityChoices }
          : {}),
      });
      return;
    }

    [selection.abilityOne, selection.abilityTwo].filter(Boolean).forEach((ability) => {
      increasePayloadAbilityScore(next, ability, 1);
    });
  });

  const spellPlan = detailSelections.spellPlan || {};
  const warlockPlan = detailSelections.warlockPlan || null;
  const prunedDetailSelections = pruneStartingLevelDetailSelections(detailSelections, { spellPlan, warlockPlan });
  const spellSelection = prunedDetailSelections.spells;
  const selectionMode = spellPlan.spellSelectionMode || spellPlan.spellcastingType || 'none';
  const permanentTarget = selectionMode === 'spellbook'
    ? Number(spellPlan.spellbookTarget || 0)
    : Number(spellPlan.knownTarget || 0);

  if (!spellPlan.cantripTarget && !spellSelection.cantrips.length) {
    clearFields(next, ['cantrips_known', 'cantrips']);
  }
  if (selectionMode === 'spellbook') {
    clearFields(next, ['spells_known', 'known_spells']);
    if (!(permanentTarget || spellSelection.spells.length)) clearFields(next, ['spellbook']);
  } else if (!(permanentTarget || spellSelection.spells.length)) {
    // 2024 Bards, Sorcerers and Warlocks prepare spells. The creator saves its
    // level 1 picks as spells_known, so carry them over rather than drop them
    // when the starting-level panel made no prepared selection of its own.
    if (selectionMode === 'prepared' && !spellSelection.prepared.length
      && !arr(next.spells_prepared || next.prepared_spells).length) {
      const carried = arr(next.spells_known || next.known_spells);
      if (carried.length) {
        next.prepared_spells = carried;
        next.spells_prepared = carried;
        next.preparedSpells = carried;
      }
    }
    clearFields(next, ['spells_known', 'known_spells']);
  }
  const hasPreparedSpells = arr(next.spells_prepared || next.prepared_spells).length > 0;
  if (!(spellPlan.preparedTarget || spellSelection.prepared.length || (selectionMode === 'prepared' && hasPreparedSpells))) {
    clearFields(next, ['prepared_spells', 'spells_prepared', 'preparedSpells']);
  }
  if (!arr(spellPlan.arcanumLevels).length || !Object.keys(spellSelection.arcanum || {}).length) {
    clearFields(next, ['mystic_arcanum']);
  }

  if (spellSelection.cantrips.length) {
    const existing = arr(next.cantrips_known || next.cantrips).map((spell) => spellEntry(spell, 0));
    const names = new Set(existing.map((spell) => spell.name));
    spellSelection.cantrips.forEach((name) => {
      if (!name || names.has(name)) return;
      names.add(name);
      const spell = spellPlan.cantripOptions?.find((item) => item.name === name) || { name, level: 0 };
      existing.push(spellEntry(spell, 0));
    });
    next.cantrips_known = existing;
    next.cantrips = existing;
  }

  if (spellSelection.spells.length) {
    const isSpellbook = selectionMode === 'spellbook';
    const existing = arr(isSpellbook ? next.spellbook : next.spells_known || next.known_spells)
      .map((spell) => spellEntry(spell, spell.level || 1));
    const names = new Set(existing.map((spell) => spell.name));
    spellSelection.spells.forEach((name) => {
      if (!name || names.has(name)) return;
      names.add(name);
      const spell = spellPlan.spellOptions?.find((item) => item.name === name) || { name, level: 1 };
      existing.push(spellEntry(spell, spell.level || 1));
    });
    if (isSpellbook) {
      next.spellbook = existing;
      clearFields(next, ['spells_known', 'known_spells']);
    } else {
      next.spells_known = existing;
      next.known_spells = existing;
    }
  }

  if (spellSelection.prepared.length) {
    const allowedPreparedNames = selectionMode === 'spellbook'
      ? new Set(spellSelection.spells.map((name) => String(name)))
      : null;
    const prepared = spellSelection.prepared
      .filter((name) => !allowedPreparedNames || allowedPreparedNames.has(String(name)))
      .map((name) => {
        const spell = spellPlan.spellOptions?.find((item) => item.name === name) || { name, level: 1 };
        return spellEntry(spell, spell.level || 1);
      });
    next.prepared_spells = prepared;
    next.spells_prepared = prepared;
    next.preparedSpells = prepared;
  }

  const classChoices = spellSelection.classChoices;
  if (classChoices.fightingStyles.length) {
    next.fighting_styles = classChoices.fightingStyles;
    next.fighting_style = classChoices.fightingStyles[0];
  }
  if (classChoices.expertise.length) {
    next.expertise = classChoices.expertise;
    next.expertise_skills = classChoices.expertise;
  }
  if (classChoices.metamagic.length) {
    next.metamagic_options = classChoices.metamagic;
    next.metamagic = classChoices.metamagic;
  }
  if (classChoices.maneuvers.length) {
    next.battle_master_maneuvers = classChoices.maneuvers;
    next.maneuvers = classChoices.maneuvers;
  }

  const arcanumEntries = Object.entries(spellSelection.arcanum || {}).filter(([, name]) => name);
  if (arcanumEntries.length) {
    next.mystic_arcanum = arcanumEntries.map(([spellLevel, name]) => {
      const spell = spellPlan.spellOptions?.find((item) => item.name === name) || { name, level: Number(spellLevel) };
      return spellEntry(spell, Number(spellLevel));
    });
  }

  const warlockSelection = prunedDetailSelections.warlock;
  if (!warlockSelection.pactBoon) {
    clearFields(next, ['pact_boon', 'pactBoon']);
  }
  if (!warlockSelection.invocations.length) {
    clearFields(next, ['eldritch_invocations', 'invocations']);
  }
  if (warlockSelection.pactBoon) {
    next.pact_boon = warlockSelection.pactBoon;
    next.pactBoon = warlockSelection.pactBoon;
  }
  if (warlockSelection.invocations.length) {
    next.eldritch_invocations = warlockSelection.invocations;
    next.invocations = warlockSelection.invocations;
  }

  next.feats = feats;
  return next;
}