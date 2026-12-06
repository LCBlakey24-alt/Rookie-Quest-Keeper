import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft, Backpack, BookOpen, Check, ChevronLeft, Crown, Dices, Shield, Sparkles, Swords, Wand2 } from 'lucide-react';

import apiClient from '@/lib/apiClient';
import DiceRollFlicker from '@/components/DiceRollFlicker';
import GuildChoiceWheel from '@/components/guild-motif/GuildChoiceWheel';
import CreatorHubWheel from '@/components/full-character-creator/CreatorHubWheel';
import { loadDiceDyeId } from '@/lib/diceDyePreference';
import { BACKGROUNDS, CLASSES, EDITIONS, RACES, getProficiencyBonus } from '@/data/characterRules5e';
import { SPELLCASTING_CLASSES, getSpellSlotsForCaster, getSpellsForClass } from '@/data/spellDatabase';
import { coreLevelOneSpellRequirements } from '@/data/levelOneSpellRequirements';
import {
  buildHomebrewPactMagicTracker,
  buildHomebrewSpellcastingState,
  getHomebrewLevelOneSpellRequirements,
  homebrewSpellcastingIsActive,
  normaliseHomebrewClassSpellcasting,
} from '@/data/homebrewClassSpellcasting';
import { offerableBackgrounds, offerableSpecies, offerableSubclasses, offerableSpellLists } from '@/data/licensing/builtInContentPolicy';
import { getFeatsForRuleset } from '@/data/rules/feats/featRegistry';
import { hitPointBonus } from '@/data/hitPointBonuses';
import { buildInitialClassResources } from '@/data/classResourceRules';
import { mergeToolProficiencies, normaliseBackgroundFeatureForSheet, normaliseClassFeatureForSheet, normaliseTraitForSheet } from '@/data/characterCreationPayload';
import { classSkillsForEdit } from '@/data/characterEditSkillHelpers';
import { buildFullBuilderLanguages, getBackgroundLanguageBudget, splitExistingLanguagesForBuilder } from '@/data/languageFullBuilderHelpers';
import { countChoiceLanguages, getFixedLanguages } from '@/data/languageChoiceUtils';
import { ALL_SKILLS, fixedRaceAsiAbilities, raceGrantedSkills, raceSkillChoiceCount } from '@/data/raceSkills';
import { speciesSpeed } from '@/data/speciesSpeed';
import {
  buildFullBuilderEquipmentState,
  defaultStartingEquipmentChoices,
  rollStartingGoldDice,
  startingEquipmentChoicesComplete,
} from '@/data/fullBuilderEquipment';
import { getStartingEquipmentGroups } from '@/data/startingEquipmentRules';
import { isStandardArray } from '@/data/abilityScoreMethods';
import AbilityScoreStep from '@/components/full-character-creator/AbilityScoreStep';
import {
  Choice,
  Chip,
  LanguagePicker,
  OptionCard,
  ReadinessPanel,
  ReviewItem,
  Title,
} from '@/components/full-character-creator/CreatorPresentation';
import './FullCharacterCreatorV2.css';
import './FullCharacterCreatorFlow.css';
import '@/styles/guildTokens.css';
import './FullCharacterCreatorGuild.css';

const ABILITIES = ['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'];
const LABELS = { strength: 'STR', dexterity: 'DEX', constitution: 'CON', intelligence: 'INT', wisdom: 'WIS', charisma: 'CHA' };
const STANDARD = { strength: 15, dexterity: 14, constitution: 13, intelligence: 12, wisdom: 10, charisma: 8 };
const LEVEL_ONE_SUBCLASS = new Set(['Cleric', 'Sorcerer', 'Warlock']);
const SUBCLASS_LEVEL_2014 = { Barbarian: 3, Bard: 3, Cleric: 1, Druid: 2, Fighter: 3, Monk: 3, Paladin: 3, Ranger: 3, Rogue: 3, Sorcerer: 1, Warlock: 1, Wizard: 2 };
const FIGHTER_FIGHTING_STYLES = ['Archery', 'Defense', 'Dueling', 'Great Weapon Fighting', 'Protection', 'Two-Weapon Fighting'];
const DRAFT_KEY = 'rqk.full_character_creator_v2.safe';

const STARTING_GOLD_2014_BY_CLASS = {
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

const STARTING_GOLD_2024 = { formula: '50 gp', dice: 0, die: 0, multiplier: 1, average: 50, fixed: true };

const arr = (value) => Array.isArray(value) ? value.filter(Boolean) : [];
const mod = (score = 10) => Math.floor(((Number(score) || 10) - 10) / 2);
const fmt = (value) => value >= 0 ? `+${value}` : `${value}`;
const clamp = (value) => Math.max(3, Math.min(20, Number.parseInt(value, 10) || 10));
const displayName = (value) => typeof value === 'string' ? value : value?.name || value?.title || String(value || '');
const spellName = (spell) => typeof spell === 'string' ? spell : spell?.name || '';
const getStartingGoldRule = (characterClass, edition) => edition === '2024' ? STARTING_GOLD_2024 : STARTING_GOLD_2014_BY_CLASS[characterClass] || { formula: '4d4 × 10 gp', dice: 4, die: 4, multiplier: 10, average: 100 };
const getSubclassLevel = (characterClass, edition) => edition === '2024' ? 3 : SUBCLASS_LEVEL_2014[characterClass] || 3;
const normalizeEquipmentMode = (mode) => mode === 'gold' ? 'gold' : 'equipment';
const searchMatch = (spell, search) => {
  const needle = String(search || '').trim().toLowerCase();
  if (!needle) return true;
  if (typeof spell === 'string') return spell.toLowerCase().includes(needle);
  if (needle.includes('damage') && spell.damage) return true;
  if ((needle.includes('heal') || needle.includes('healing')) && spell.healing) return true;
  return [spell.name, spell.school, spell.description, spell.damage, spell.damageType, spell.healing].filter(Boolean).join(' ').toLowerCase().includes(needle);
};

function defaultDraft() {
  return {
    step: 0,
    name: '',
    edition: '2014',
    startingLevel: 1,
    race: 'Human',
    subrace: '',
    characterClass: 'Fighter',
    subclass: '',
    fighterFightingStyle: '',
    background: 'Soldier',
    alignment: 'Neutral',
    scores: STANDARD,
    abilityMethod: 'standard',
    rolledScores: [],
    floatingAsi: {},
    selectedSkills: [],
    raceChosenSkills: [],
    selectedCantrips: [],
    selectedSpells: [],
    raceChosenLanguages: [],
    backgroundChosenLanguages: [],
    preservedLanguages: [],
    extraFeat: 'None',
    equipmentMode: 'equipment',
    startingEquipmentChoices: defaultStartingEquipmentChoices('Fighter'),
    rolledStartingGold: 0,
    customEquipment: '',
    personalityTrait: '',
    ideal: '',
    bond: '',
    flaw: '',
    backstory: '',
  };
}

function loadDraft() {
  try {
    const stored = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
    if (!stored) return defaultDraft();
    const base = defaultDraft();
    const characterClass = stored.characterClass || base.characterClass;
    return {
      ...base,
      ...stored,
      characterClass,
      equipmentMode: normalizeEquipmentMode(stored.equipmentMode),
      startingEquipmentChoices: stored.startingEquipmentChoices || defaultStartingEquipmentChoices(characterClass),
      rolledStartingGold: Number(stored.rolledStartingGold || 0),
      startingLevel: 1,
      scores: { ...STANDARD, ...(stored.scores || {}) },
      // Drafts saved before the method picker existed: a standard-array
      // spread stays standard, anything else was typed in by hand.
      abilityMethod: stored.abilityMethod || (isStandardArray({ ...STANDARD, ...(stored.scores || {}) }) ? 'standard' : 'manual'),
      rolledScores: Array.isArray(stored.rolledScores) ? stored.rolledScores : [],
    };
  } catch {
    return defaultDraft();
  }
}

function classSkillOptions(classData) {
  if (!classData) return [];
  if (classData.skillChoices === 'any') return ['Acrobatics', 'Animal Handling', 'Arcana', 'Athletics', 'Deception', 'History', 'Insight', 'Intimidation', 'Investigation', 'Medicine', 'Nature', 'Perception', 'Performance', 'Persuasion', 'Religion', 'Sleight of Hand', 'Stealth', 'Survival'];
  return arr(classData.skillChoices);
}

function spellRequirements(characterClass, classData, scores, edition = '2014') {
  const core = coreLevelOneSpellRequirements(characterClass, edition, scores);
  if (core) return core;
  if (SPELLCASTING_CLASSES[characterClass]) return { cantrips: 0, spells: 0, type: 'none' };
  return getHomebrewLevelOneSpellRequirements(classData);
}

function toSpellEntry(spell, fallbackLevel) {
  const name = spellName(spell) || String(spell || '');
  return {
    ...(typeof spell === 'object' && spell ? spell : {}),
    name,
    level: Number(typeof spell === 'object' ? spell?.level ?? fallbackLevel : fallbackLevel),
    school: typeof spell === 'object' ? spell?.school || '' : '',
    description: typeof spell === 'object' ? spell?.description || '' : '',
  };
}

function abilityBonus({ edition, raceData, subrace, backgroundData, floatingAsi }) {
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

function bonusText(bonus) {
  const entries = Object.entries(bonus || {}).filter(([, value]) => Number(value) > 0);
  return entries.length ? entries.map(([ability, value]) => `${LABELS[ability]} +${value}`).join(', ') : 'No direct ability bonus here';
}

export default function FullCharacterCreatorV2({ editMode = false, beforeSteps = null, levelSummary = '', previewPayload = null }) {
  const navigate = useNavigate();
  const { characterId } = useParams();
  const [draft, setDraft] = useState(loadDraft);
  const [loading, setLoading] = useState(Boolean(editMode && characterId));
  const [saving, setSaving] = useState(false);
  const [spellSearch, setSpellSearch] = useState('');
  // The hub wheel: null shows the wheel; otherwise the id of the part being
  // filled in ('level' or a step id). hubPhase drives the completion spin.
  const [section, setSection] = useState(null);
  const [hubPhase, setHubPhase] = useState('idle');
  const hubTimers = useRef([]);
  useEffect(() => () => { hubTimers.current.forEach((timer) => window.clearTimeout(timer)); }, []);

  const raceData = RACES[draft.race] || {};
  const classData = CLASSES[draft.characterClass] || {};
  const backgroundData = BACKGROUNDS[draft.background] || {};
  const backgroundFeature = normaliseBackgroundFeatureForSheet(backgroundData, draft.background);
  const backgroundFeatures = backgroundFeature ? [backgroundFeature] : [];
  const equipmentMode = normalizeEquipmentMode(draft.equipmentMode);
  const speciesLabel = draft.edition === '2024' ? 'Species' : 'Race';
  const startingLevel = 1;
  const subclassLevel = getSubclassLevel(draft.characterClass, draft.edition);
  const subclassAllowed = draft.edition === '2014' && LEVEL_ONE_SUBCLASS.has(draft.characterClass);
  const classChoicesRequired = subclassAllowed && arr(classData.subclasses).length > 0;
  const subraces = Object.keys(raceData.subraces || {});
  const bonus = abilityBonus({ edition: draft.edition, raceData, subrace: draft.subrace, backgroundData, floatingAsi: draft.floatingAsi });
  // Racial bonuses cannot take a score above 20.
  const finalScores = Object.fromEntries(ABILITIES.map((ability) => [ability, Math.min(20, clamp(draft.scores[ability]) + (bonus[ability] || 0))]));
  const finalScoresKey = ABILITIES.map((ability) => finalScores[ability]).join('|');
  const proficiencyBonus = getProficiencyBonus(startingLevel);
  const equipmentGroups = getStartingEquipmentGroups(draft.characterClass);
  const selectedEquipmentState = buildFullBuilderEquipmentState({
    className: draft.characterClass,
    selections: draft.startingEquipmentChoices,
    fallbackClassEquipment: arr(classData.startingEquipment),
    backgroundEquipment: arr(backgroundData.equipment),
    abilities: finalScores,
    fightingStyle: draft.fighterFightingStyle,
    subclass: classChoicesRequired ? draft.subclass : '',
    edition: draft.edition,
  });
  const unarmedEquipmentState = buildFullBuilderEquipmentState({
    className: draft.characterClass,
    selections: {},
    fallbackClassEquipment: [],
    backgroundEquipment: [],
    abilities: finalScores,
    fightingStyle: draft.fighterFightingStyle,
    subclass: classChoicesRequired ? draft.subclass : '',
    edition: draft.edition,
  });
  const equipmentState = equipmentMode === 'equipment' ? selectedEquipmentState : unarmedEquipmentState;
  const equipmentList = equipmentState.labels;
  const ac = equipmentState.armorClass;
  const backgroundSkills = arr(backgroundData.skillProficiencies);
  // 2014 races: skills named in traits (Elf Perception) and the Half-Elf's two picks.
  const raceSkills = raceGrantedSkills(raceData, draft.subrace, draft.edition);
  const raceSkillChoices = raceSkillChoiceCount(raceData, draft.subrace, draft.edition);
  const raceChosenSkills = arr(draft.raceChosenSkills).slice(0, raceSkillChoices);
  const fixedSkills = [...backgroundSkills, ...raceSkills, ...raceChosenSkills];
  const skillOptions = classSkillOptions(classData).filter((skill) => !fixedSkills.includes(skill));
  const skillTarget = Number(classData.skillCount || 0);
  const allSkills = Array.from(new Set([...fixedSkills, ...draft.selectedSkills]));
  const floatingBudget = draft.edition === '2014' ? Number(raceData.asi2014?.choice || 0) : 0;
  const floatingSpent = Object.values(draft.floatingAsi || {}).reduce((sum, value) => sum + Number(value || 0), 0);
  // Half-Elf: the floating +1s go to two abilities other than the fixed Charisma bonus.
  const floatingBlocked = fixedRaceAsiAbilities(raceData, draft.subrace);
  const raceLanguageEntries = [...arr(raceData.languages), ...arr(raceData.subraces?.[draft.subrace]?.languages)];
  const baseLanguages = getFixedLanguages(raceLanguageEntries);
  const languageChoices = countChoiceLanguages(raceLanguageEntries);
  const backgroundLanguageBudget = getBackgroundLanguageBudget(backgroundData);
  const speciesLanguagesComplete = arr(draft.raceChosenLanguages).length === languageChoices;
  const backgroundLanguagesComplete = arr(draft.backgroundChosenLanguages).length === backgroundLanguageBudget;
  const finalLanguages = buildFullBuilderLanguages({
    raceLanguages: raceLanguageEntries,
    raceChosenLanguages: draft.raceChosenLanguages,
    backgroundChosenLanguages: draft.backgroundChosenLanguages,
    preservedLanguages: draft.preservedLanguages,
  });
  const racialTraits = [...arr(raceData.traits), ...arr(raceData.subraces?.[draft.subrace]?.traits)]
    .map(normaliseTraitForSheet)
    .filter(Boolean);
  let classFeatures = arr(classData.features?.[1])
    .map((feature) => normaliseClassFeatureForSheet(feature, draft.characterClass, 1))
    .filter(Boolean)
    .map((feature) => feature.name === 'Fighting Style' && draft.fighterFightingStyle
      ? { name: `Fighting Style: ${draft.fighterFightingStyle}`, description: `Fighter level 1 fighting style: ${draft.fighterFightingStyle}.` }
      : feature);
  if (draft.characterClass === 'Fighter' && draft.fighterFightingStyle && !classFeatures.some((feature) => feature.name.startsWith('Fighting Style'))) {
    classFeatures = [{ name: `Fighting Style: ${draft.fighterFightingStyle}`, description: `Fighter level 1 fighting style: ${draft.fighterFightingStyle}.` }, ...classFeatures];
  }
  const fighterStyleComplete = draft.characterClass !== 'Fighter' || Boolean(draft.fighterFightingStyle);
  const startingGoldRule = getStartingGoldRule(draft.characterClass, draft.edition);
  const startingGold = equipmentMode === 'gold'
    ? (startingGoldRule.fixed ? startingGoldRule.average : Number(draft.rolledStartingGold || 0))
    : Number(equipmentState.currency?.gold || 0);
  const startingCurrency = equipmentMode === 'equipment'
    ? equipmentState.currency
    : { copper: 0, silver: 0, electrum: 0, gold: startingGold, platinum: 0 };
  const spellReq = spellRequirements(draft.characterClass, classData, finalScores, draft.edition);
  // Only SRD spells are offered; anything already chosen stays visible.
  const spellLists = offerableSpellLists(getSpellsForClass(draft.characterClass) || {}, [...draft.selectedCantrips, ...draft.selectedSpells]);
  const cantripPool = arr(spellLists.cantrips || spellLists[0]);
  const levelOnePool = arr(spellLists[1]);
  const visibleCantrips = cantripPool.filter((spell) => searchMatch(spell, spellSearch));
  const visibleSpells = levelOnePool.filter((spell) => searchMatch(spell, spellSearch));
  const isHomebrewSpellcaster = !SPELLCASTING_CLASSES[draft.characterClass] && homebrewSpellcastingIsActive(classData, 1);
  const hasSpells = spellReq.cantrips > 0 || spellReq.spells > 0 || isHomebrewSpellcaster;
  const chosenFeat = draft.extraFeat !== 'None' ? draft.extraFeat : (draft.edition === '2024' ? backgroundData.originFeat2024 || '' : '');
  const featRequired = draft.edition === '2024';
  const hp = Math.max(1, (classData.hitDie || 8) + mod(finalScores.constitution)) + hitPointBonus({
    rules_edition: draft.edition, race: draft.race, subrace: draft.subrace, character_class: draft.characterClass,
    subclass: classChoicesRequired ? draft.subclass : '', feats: chosenFeat ? [chosenFeat] : [],
  }, 1);
  const classEquipmentComplete = startingEquipmentChoicesComplete(
    draft.characterClass,
    draft.startingEquipmentChoices,
    arr(classData.startingEquipment),
  ) || (!equipmentGroups.length && equipmentList.length > 0);
  const equipmentComplete = equipmentMode === 'equipment'
    ? classEquipmentComplete
    : (startingGoldRule.fixed || startingGold > 0);
  const spellsComplete = !hasSpells || (draft.selectedCantrips.length === spellReq.cantrips && draft.selectedSpells.length === spellReq.spells);
  const abilitiesComplete = ABILITIES.every((ability) => Number.isFinite(Number(finalScores[ability])) && finalScores[ability] >= 3 && finalScores[ability] <= 30) && (!floatingBudget || floatingSpent === floatingBudget);
  const completionByStep = {
    setup: Boolean(draft.name.trim() && draft.edition),
    species: Boolean(draft.race && (!subraces.length || draft.subrace) && speciesLanguagesComplete && raceChosenSkills.length === raceSkillChoices),
    class: Boolean(draft.characterClass && fighterStyleComplete && (!classChoicesRequired || draft.subclass) && draft.selectedSkills.length === skillTarget && spellsComplete),
    background: Boolean(draft.background && draft.alignment && backgroundLanguagesComplete && (!featRequired || chosenFeat)),
    abilities: abilitiesComplete,
    equipment: equipmentComplete,
    review: true,
  };
  const steps = [
    { id: 'setup', label: 'Setup', icon: Sparkles },
    { id: 'species', label: speciesLabel, icon: Shield },
    { id: 'class', label: 'Class', icon: Swords },
    { id: 'background', label: 'Background', icon: BookOpen },
    { id: 'abilities', label: 'Abilities', icon: Dices },
    { id: 'equipment', label: 'Equipment', icon: Backpack },
    { id: 'review', label: 'Review', icon: Check },
  ];
  const step = Math.min(Number(draft.step || 0), steps.length - 1);
  const stepId = steps[step]?.id || 'setup';
  // Steps the player has opened in this visit. A new character starts with
  // sensible defaults (background, scores, gear); those read "Default" until
  // the player has looked at them, rather than claiming they are "Done".
  const [visitedSteps, setVisitedSteps] = useState(() => new Set());
  const journeyPercent = steps.length > 1 ? Math.round((step / (steps.length - 1)) * 100) : 100;
  const firstIncompleteStepId = steps.find((item) => item.id !== 'review' && !completionByStep[item.id])?.id;

  useEffect(() => {
    // Must not throw: an error raised inside an effect tears down the component
    // tree, which would lose the whole in-progress character — exactly the data
    // this draft exists to protect. setItem can throw on QuotaExceededError or
    // when storage is disabled (e.g. Safari private browsing). loadDraft()
    // already guards the matching read.
    try {
      if (!editMode) {
        // finalScores (with racial and background bonuses) lets the starting-level
        // panel size prepared spells from the scores the character really has.
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, finalScores, equipmentMode, step, startingLevel: 1 }));
      }
    } catch {
      /* Draft autosave is best-effort; keep the builder usable without it. */
    }
  }, [draft, equipmentMode, step, editMode, finalScoresKey]);

  useEffect(() => {
    if (!editMode || !characterId) return;
    let cancelled = false;
    async function loadCharacter() {
      try {
        setLoading(true);
        const { data } = await apiClient.get(`/characters/${characterId}`);
        if (cancelled) return;
        const loadedGold = Number(data.gold || data.currency?.gold || 0);
        const loadedFightingStyle = arr(data.class_features).map((feature) => displayName(feature)).find((name) => name.startsWith('Fighting Style:'))?.replace('Fighting Style:', '').trim() || '';
        const loadedBackgroundName = data.background || 'Soldier';
        const loadedBackgroundSkills = arr(BACKGROUNDS[loadedBackgroundName]?.skillProficiencies);
        const loadedRaceName = data.race || 'Human';
        const loadedSubrace = data.subrace || '';
        const loadedRaceData = RACES[loadedRaceName] || {};
        const loadedRaceLanguageEntries = [...arr(loadedRaceData.languages), ...arr(loadedRaceData.subraces?.[loadedSubrace]?.languages)];
        const loadedLanguageState = splitExistingLanguagesForBuilder({
          savedLanguages: data.languages,
          raceLanguages: loadedRaceLanguageEntries,
          backgroundData: BACKGROUNDS[loadedBackgroundName] || {},
        });
        setDraft((prev) => ({
          ...prev,
          name: data.name || '',
          edition: data.edition || (String(data.ruleset_id || '').includes('2024') ? '2024' : '2014'),
          startingLevel: Number(data.level || 1),
          race: loadedRaceName,
          subrace: loadedSubrace,
          characterClass: data.character_class || 'Fighter',
          subclass: data.subclass || '',
          fighterFightingStyle: loadedFightingStyle,
          background: loadedBackgroundName,
          alignment: data.alignment || 'Neutral',
          scores: Object.fromEntries(ABILITIES.map((ability) => [ability, Number(data[ability] || 10)])),
          // An existing character's scores are kept exactly as they are.
          abilityMethod: 'manual',
          rolledScores: [],
          selectedSkills: classSkillsForEdit(data.skill_proficiencies, [...loadedBackgroundSkills, ...raceGrantedSkills(loadedRaceData, loadedSubrace, data.edition || (String(data.ruleset_id || '').includes('2024') ? '2024' : '2014'))]),
          selectedCantrips: arr(data.cantrips_known || data.cantrips).map((spell) => spell.name || spell),
          selectedSpells: [...arr(data.spells_known || data.known_spells), ...arr(data.spellbook), ...arr(data.spells_prepared || data.prepared_spells)].map((spell) => spell.name || spell),
          ...loadedLanguageState,
          customEquipment: '',
          equipmentMode: loadedGold > 0 && !arr(data.starting_equipment).length ? 'gold' : 'equipment',
          rolledStartingGold: loadedGold,
          personalityTrait: data.personality_trait || data.personality_traits || '',
          ideal: data.ideal || data.ideals || '',
          bond: data.bond || data.bonds || '',
          flaw: data.flaw || data.flaws || '',
          backstory: data.backstory || '',
        }));
      } catch (error) {
        toast.error(error?.response?.data?.detail || 'Could not load character for editing');
        navigate('/characters');
      } finally {
        setLoading(false);
      }
    }
    loadCharacter();
    return () => { cancelled = true; };
  }, [editMode, characterId, navigate]);

  const update = (patch) => setDraft((prev) => ({ ...prev, ...patch }));
  const applyStep = (nextStep) => update({ step: Math.max(0, Math.min(steps.length - 1, nextStep)) });
  const setScore = (ability, value) => update({ scores: { ...draft.scores, [ability]: clamp(value) } });

  function validate() {
    if (stepId === 'setup') {
      if (!draft.name.trim()) return 'Give your character a name.';
      if (!draft.edition) return 'Choose the rules edition.';
    }
    if (stepId === 'species') {
      if (!draft.race) return `Choose a ${speciesLabel.toLowerCase()}.`;
      if (subraces.length && !draft.subrace) return `Choose a ${speciesLabel.toLowerCase()} option.`;
      if (!speciesLanguagesComplete) return `Choose ${languageChoices} ${speciesLabel.toLowerCase()} language${languageChoices === 1 ? '' : 's'}.`;
      if (raceChosenSkills.length !== raceSkillChoices) return `Choose ${raceSkillChoices} Skill Versatility skills.`;
    }
    if (stepId === 'class') {
      if (!draft.characterClass) return 'Choose a class.';
      if (draft.characterClass === 'Fighter' && !draft.fighterFightingStyle) return 'Choose a Fighter fighting style.';
      if (classChoicesRequired && !draft.subclass) return 'Choose your level 1 subclass, patron, or domain.';
      if (draft.selectedSkills.length !== skillTarget) return `Choose ${skillTarget} class skill${skillTarget === 1 ? '' : 's'}.`;
      if (!spellsComplete) return `Choose ${spellReq.cantrips} cantrip${spellReq.cantrips === 1 ? '' : 's'} and ${spellReq.spells} level 1 spell${spellReq.spells === 1 ? '' : 's'}.`;
    }
    if (stepId === 'background') {
      if (!draft.background || !draft.alignment) return 'Choose a background and alignment.';
      if (!backgroundLanguagesComplete) return `Choose ${backgroundLanguageBudget} background language${backgroundLanguageBudget === 1 ? '' : 's'}.`;
      if (featRequired && !chosenFeat) return 'Choose or confirm your 2024 origin feat.';
    }
    if (stepId === 'abilities' && !abilitiesComplete) return floatingBudget && floatingSpent !== floatingBudget ? `Assign ${floatingBudget} floating ability bonus${floatingBudget === 1 ? '' : 'es'}.` : 'Check your ability scores.';
    if (stepId === 'equipment' && !equipmentComplete) return draft.edition === '2014' ? 'Roll starting gold or choose starting equipment.' : 'Choose starting equipment or starting gold.';
    return '';
  }

  const prefersReducedMotion = () => typeof window === 'undefined'
    || typeof window.matchMedia !== 'function'
    || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function openSection(id) {
    if (hubPhase !== 'idle') return;
    if (id !== 'level') {
      const index = steps.findIndex((item) => item.id === id);
      if (index < 0) return;
      applyStep(index);
    }
    setVisitedSteps((previous) => (previous.has(id) ? previous : new Set([...previous, id])));
    setSection(id);
    try { window.scrollTo({ top: 0 }); } catch { /* not available */ }
  }

  function backToHub() {
    setSection(null);
    try { window.scrollTo({ top: 0 }); } catch { /* not available */ }
  }

  // Done on a part's page (and Confirm on the race and class wheels): the
  // same checks Next used to run, then back to the wheel with the part lit.
  function finishSection() {
    if (section !== 'level') {
      const problem = validate();
      if (problem) {
        toast.error(problem);
        return;
      }
    }
    backToHub();
  }

  // Centre of a finished wheel: it unlocks (the notch ring clicks round and
  // the lock opens), the wedges slide open, then the character is saved and
  // the sheet opens. Reduced motion saves straight away.
  async function completeCharacter() {
    if (hubPhase !== 'idle' || saving) return;
    if (prefersReducedMotion()) {
      await saveCharacter();
      return;
    }
    const wait = (ms) => new Promise((resolve) => { hubTimers.current.push(window.setTimeout(resolve, ms)); });
    setHubPhase('unlocking');
    await wait(HUB_UNLOCK_MS);
    setHubPhase('opening');
    await wait(HUB_OPEN_MS);
    const saved = await saveCharacter();
    if (!saved) setHubPhase('idle');
  }

  function toggleList(field, value, max = Infinity) {
    const current = arr(draft[field]);
    update({ [field]: current.includes(value) ? current.filter((item) => item !== value) : current.length >= max ? current : [...current, value] });
  }

  function spellFields() {
    const coreClassInfo = SPELLCASTING_CLASSES[draft.characterClass];
    const homebrewClassInfo = coreClassInfo ? null : normaliseHomebrewClassSpellcasting(classData);
    const classInfo = coreClassInfo || homebrewClassInfo;
    if (!classInfo || !hasSpells) return {};

    const ability = classInfo.ability || '';
    const abilityMod = ability ? mod(finalScores[ability]) : 0;
    const spellState = coreClassInfo
      ? {
        spellcasting_ability: ability,
        spell_save_dc: 8 + proficiencyBonus + abilityMod,
        spell_attack_bonus: proficiencyBonus + abilityMod,
        spell_slots: getSpellSlotsForCaster(coreClassInfo, 1, draft.edition),
        spell_slots_remaining: getSpellSlotsForCaster(coreClassInfo, 1, draft.edition),
      }
      : buildHomebrewSpellcastingState(classData, {
        level: 1,
        edition: draft.edition,
        scores: finalScores,
        proficiencyBonus,
      });
    const cantrips = draft.selectedCantrips.map((name) => toSpellEntry(cantripPool.find((spell) => spellName(spell) === name) || { name }, 0));
    const spells = draft.selectedSpells.map((name) => toSpellEntry(levelOnePool.find((spell) => spellName(spell) === name) || { name }, 1));
    const preparedLimit = spellReq.prepared || Math.max(1, abilityMod + 1);
    return {
      ...spellState,
      cantrips_known: cantrips,
      ...(spellReq.type === 'spellbook'
        ? { spellbook: spells, spells_prepared: spells.slice(0, preparedLimit) }
        : spellReq.type === 'prepared'
          ? { spells_known: spells, spells_prepared: spells }
          : { spells_known: spells }),
    };
  }

  function readinessReport() {
    const priority = [];
    const later = [];
    const complete = [];

    if (!draft.name.trim()) priority.push('Name is missing. The sheet needs a character name before it can be saved.');
    else complete.push('Name is ready.');

    if (!draft.edition) priority.push('Rules edition is missing. Choose 2014 or 2024 before saving.');
    else complete.push('Rules edition is selected.');

    if (!draft.race || !draft.characterClass || !draft.background) priority.push(`${speciesLabel}, class, and background must all be selected.`);
    else complete.push(`${speciesLabel}, class, and background are selected.`);

    if (subraces.length && !draft.subrace) priority.push(`Choose a ${speciesLabel.toLowerCase()} option for this ${speciesLabel.toLowerCase()}.`);
    if (draft.characterClass === 'Fighter' && !draft.fighterFightingStyle) priority.push('Choose a Fighter fighting style before saving.');
    if (classChoicesRequired && !draft.subclass) priority.push('Choose the required level 1 subclass, patron, or domain.');

    if (!abilitiesComplete) priority.push('Ability scores need checking before the character can be saved.');
    else complete.push('Ability scores are ready.');

    if (draft.selectedSkills.length !== skillTarget) priority.push(`Choose ${skillTarget} class skill${skillTarget === 1 ? '' : 's'} before saving.`);
    else complete.push('Skill choices are ready.');

    if (!hp || hp <= 0) priority.push('Hit points could not be calculated.');
    else complete.push('HP is calculated.');

    if (!ac || ac <= 0) priority.push('Armour Class could not be calculated.');
    else complete.push('AC is calculated.');

    if (!arr(classData.savingThrows).length) later.push('Saving throw proficiencies are not listed for this class yet. Check the sheet after saving.');
    else complete.push('Saving throws are ready.');

    if (!speciesLanguagesComplete) priority.push(`Choose ${languageChoices} ${speciesLabel.toLowerCase()} language${languageChoices === 1 ? '' : 's'} before saving.`);
    if (raceChosenSkills.length !== raceSkillChoices) priority.push(`Choose ${raceSkillChoices} Skill Versatility skills before saving.`);
    if (!backgroundLanguagesComplete) priority.push(`Choose ${backgroundLanguageBudget} background language${backgroundLanguageBudget === 1 ? '' : 's'} before saving.`);
    if (speciesLanguagesComplete && backgroundLanguagesComplete) complete.push('Language choices are ready.');
    if (!racialTraits.length) later.push(`${speciesLabel} traits are missing from the rules data. You can still save, but the traits section may need review.`);
    if (!classFeatures.length) later.push('Class features are missing from the rules data. You can still save, but the features section may need review.');

    if (featRequired && !chosenFeat) priority.push('Choose or confirm your 2024 origin feat before saving.');
    if (!equipmentComplete) priority.push(draft.edition === '2014' ? 'Roll starting gold or choose starting equipment before saving.' : 'Choose starting equipment or starting gold before saving.');
    if (equipmentMode === 'equipment' && !equipmentList.length) priority.push('No starting equipment is listed. Choose starting gold instead.');
    if (equipmentMode === 'gold') later.push(startingGoldRule.fixed ? `Starting gold selected: ${startingGold} gp.` : `Starting gold rolled using ${startingGoldRule.formula}: ${startingGold} gp.`);

    if (hasSpells) {
      if (!spellsComplete) priority.push(`Spell choices are incomplete: ${draft.selectedCantrips.length}/${spellReq.cantrips} cantrips and ${draft.selectedSpells.length}/${spellReq.spells} level 1 spells.`);
      else complete.push('Spell choices are ready.');
    }

    if (!draft.personalityTrait.trim()) later.push('Personality trait is blank. This can be filled in later.');
    if (!draft.ideal.trim()) later.push('Ideal is blank. This can be filled in later.');
    if (!draft.bond.trim()) later.push('Bond is blank. This can be filled in later.');
    if (!draft.flaw.trim()) later.push('Flaw is blank. This can be filled in later.');

    return { priority, later, complete };
  }

  function buildPayload() {
    const spellData = spellFields();
    const equipment = equipmentState.items;
    const basePayload = {
      name: draft.name.trim(),
      creation_mode: 'full',
      race: draft.race,
      subrace: draft.subrace || '',
      character_class: draft.characterClass,
      subclass: classChoicesRequired ? draft.subclass || '' : '',
      background: draft.background,
      edition: draft.edition,
      rules_edition: draft.edition,
      ruleset_id: draft.edition === '2024' ? 'dnd5e_2024' : 'dnd5e_2014',
      alignment: draft.alignment,
      level: 1,
      strength: finalScores.strength,
      dexterity: finalScores.dexterity,
      constitution: finalScores.constitution,
      intelligence: finalScores.intelligence,
      wisdom: finalScores.wisdom,
      charisma: finalScores.charisma,
      max_hit_points: hp,
      current_hit_points: hp,
      temporary_hit_points: 0,
      temp_hp: 0,
      hit_dice: `1d${classData.hitDie || 8}`,
      hit_dice_remaining: 1,
      armor_class: ac,
      speed: speciesSpeed(draft.race, raceData, draft.subrace, draft.edition),
      proficiency_bonus: proficiencyBonus,
      skill_proficiencies: allSkills,
      saving_throw_proficiencies: arr(classData.savingThrows),
      armor_proficiencies: arr(classData.armorProficiencies),
      weapon_proficiencies: arr(classData.weaponProficiencies),
      tool_proficiencies: mergeToolProficiencies(classData.toolProficiencies, backgroundData.toolProficiencies),
      languages: finalLanguages,
      racial_traits: racialTraits,
      class_features: classFeatures,
      background_features: backgroundFeatures,
      feats: chosenFeat ? [{ name: chosenFeat, source: draft.edition === '2024' ? 'origin' : 'optional' }] : [],
      equipment_choice: equipmentMode === 'gold' ? (startingGoldRule.fixed ? 'starting_gold_fixed' : 'starting_gold_rolled') : 'starting_equipment',
      starting_gold_formula: equipmentMode === 'gold' ? startingGoldRule.formula : '',
      starting_equipment: equipmentList,
      equipment,
      inventory: equipment,
      equipped: equipmentState.equipped,
      currency: startingCurrency,
      gold: Number(startingCurrency.gold || 0),
      personality_trait: draft.personalityTrait,
      personality_traits: draft.personalityTrait,
      ideal: draft.ideal,
      ideals: draft.ideal,
      bond: draft.bond,
      bonds: draft.bond,
      flaw: draft.flaw,
      flaws: draft.flaw,
      backstory: draft.backstory,
      conditions: [],
      inspiration: false,
      has_inspiration: false,
      ...spellData,
    };
    const resources = buildInitialClassResources(basePayload);
    const pactMagic = !SPELLCASTING_CLASSES[draft.characterClass]
      ? buildHomebrewPactMagicTracker(classData, { level: 1, edition: draft.edition })
      : null;
    return {
      ...basePayload,
      resources: pactMagic ? { ...resources, pact_magic: pactMagic } : resources,
    };
  }

  async function saveCharacter() {
    const report = readinessReport();
    if (report.priority.length) {
      if (firstIncompleteStepId) openSection(firstIncompleteStepId);
      toast.error('Complete the required choices before saving.');
      return false;
    }
    const payload = buildPayload();

    try {
      setSaving(true);
      if (editMode && characterId) {
        await apiClient.patch(`/characters/${characterId}`, payload);
        toast.success('Character updated');
        navigate(`/characters/${characterId}`);
        return true;
      } else {
        const response = await apiClient.post('/characters', payload);
        // Clearing the draft is best-effort and must not be mistaken for a save
        // failure: the character already exists at this point, so letting a
        // storage error reach the catch below would show "failed to save" and
        // invite the user to submit again, creating a duplicate.
        try {
          localStorage.removeItem(DRAFT_KEY);
        } catch {
          /* ignore */
        }
        const id = response.data?.character_id || response.data?.character?.id || response.data?.id;
        toast.success(report.later.length ? 'Character created with reminders' : 'Character created and ready');
        navigate(id ? `/characters/${id}` : '/characters');
        return true;
      }
    } catch (error) {
      toast.error(error?.formattedDetail || error?.response?.data?.detail || 'Could not save character');
      return false;
    } finally {
      setSaving(false);
    }
  }

  const report = readinessReport();
  const canSave = stepId === 'review' && report.priority.length === 0;

  const bestAbility = ABILITIES.reduce((best, ability) => (finalScores[ability] > finalScores[best] ? ability : best), ABILITIES[0]);
  const hubItems = [
    { id: 'setup', label: 'Name', icon: Sparkles, complete: completionByStep.setup, summary: draft.name.trim() },
    ...(beforeSteps ? [{ id: 'level', label: 'Level', icon: Crown, complete: true, summary: levelSummary || 'Level 1' }] : []),
    { id: 'species', label: speciesLabel, icon: Shield, complete: completionByStep.species, summary: draft.subrace || draft.race },
    { id: 'class', label: 'Class', icon: Swords, complete: completionByStep.class, summary: draft.characterClass },
    { id: 'background', label: 'Background', icon: BookOpen, complete: completionByStep.background, summary: draft.background },
    { id: 'abilities', label: 'Abilities', icon: Dices, complete: completionByStep.abilities, summary: `${LABELS[bestAbility]} ${finalScores[bestAbility]}` },
    { id: 'equipment', label: 'Equipment', icon: Backpack, complete: completionByStep.equipment, summary: equipmentMode === 'gold' ? 'Starting gold' : 'Starting gear' },
  ].map(({ complete, ...item }) => ({
    ...item,
    // A part with sensible defaults is not "done" until the player has opened
    // it; editing a saved character starts with every part done.
    state: !complete ? 'todo' : editMode || visitedSteps.has(item.id) ? 'done' : 'default',
  }));
  const hubReady = hubItems.every((item) => item.state === 'done') && report.priority.length === 0;

  // Above level 1 the bridge adds the later levels when the character is
  // saved; run the same step here so the preview and Review show the HP, AC
  // and scores that will be saved, not the level 1 base.
  const shown = (() => {
    if (typeof previewPayload !== 'function') return null;
    try { return previewPayload(buildPayload()); } catch { return null; }
  })();
  const shownLevel = Number(shown?.level) || 1;
  const shownHp = Number(shown?.max_hit_points) || hp;
  const shownAc = Number(shown?.armor_class) || ac;
  const shownScores = Object.fromEntries(ABILITIES.map((ability) => [ability, Number(shown?.[ability]) || finalScores[ability]]));

  const previewAside = (
    <aside className="full-creator-preview">
      <p>Live sheet preview</p>
      <h2>{draft.name || 'Unnamed Character'}</h2>
      <span>{draft.edition} rules • {draft.race}{draft.subrace ? ` (${draft.subrace})` : ''} • {draft.characterClass} • Lv {shownLevel}</span>
      <div className="full-creator-mini-grid">{[['HP', shownHp], ['AC', shownAc], ['Init', fmt(mod(shownScores.dexterity))]].map(([label, value]) => <div key={label} data-testid={`creator-preview-${label.toLowerCase()}`}><span>{label}</span><strong>{value}</strong></div>)}</div>
      <div className="full-creator-score-grid">{ABILITIES.map((ability) => <div key={ability}><span>{LABELS[ability]}</span><strong>{shownScores[ability]}</strong><em>{fmt(mod(shownScores[ability]))}</em></div>)}</div>
      <small>Skills: {allSkills.length ? allSkills.join(', ') : 'choose skills'}</small>
      <small>Languages: {finalLanguages.length ? finalLanguages.join(', ') : 'none selected'}</small>
      {draft.characterClass === 'Fighter' && <small>Fighting Style: {draft.fighterFightingStyle || 'choose style'}</small>}
      {hasSpells && <small>Spells: {draft.selectedCantrips.length}/{spellReq.cantrips} cantrips, {draft.selectedSpells.length}/{spellReq.spells} spells</small>}
      <small>{equipmentMode === 'gold' ? `Gold: ${startingGold || 'not rolled'} gp` : 'Starting equipment selected'}</small>
      {canSave && <small>{report.later.length ? `${report.later.length} reminder${report.later.length === 1 ? '' : 's'} for later` : 'Ready to create'}</small>}
    </aside>
  );

  if (loading) return <main className="full-creator-page"><div className="full-creator-loading">Loading character…</div></main>;

  return (
    <main className={`full-creator-page ${section === null ? 'is-hub' : 'is-section'}`}>
      <header className="full-creator-header">
        <button type="button" onClick={() => navigate('/characters')}><ArrowLeft size={17} /> Characters</button>
        <div>
          <h1>{editMode ? 'Edit Character' : 'Create Character'}</h1>
          <small className="full-creator-draft-status">
            {editMode ? 'Changes are saved when you choose Save Changes.' : 'Draft saves automatically on this device.'}
          </small>
        </div>
      </header>

      {section === null ? (
        <section className="full-creator-hub-layout" aria-label="Character parts">
          <div className="full-creator-hub-stage">
            <CreatorHubWheel
              items={hubItems}
              onOpen={openSection}
              ready={hubReady}
              onComplete={completeCharacter}
              phase={hubPhase}
              name={draft.name}
              completeLabel={editMode ? 'Save changes' : 'Create character'}
            />
            <button type="button" className="full-creator-hub-review" onClick={() => openSection('review')}>
              <BookOpen size={16} aria-hidden="true" /> Review summary
            </button>
          </div>
            {previewAside}
        </section>
      ) : (
        <section className="full-creator-workspace">
          <section className="full-creator-layout">
            <article className="full-creator-panel">
              {section === 'level' && <>
                <Title icon={Crown} title="Level and campaign" text="Most characters start at level 1. Choose a higher level only if your GM asks." />
                {beforeSteps}
              </>}
              {section !== 'level' && <>
                {stepId === 'setup' && <Setup draft={draft} update={update} />}
                {stepId === 'species' && <Species onConfirm={finishSection} draft={draft} update={update} subraces={subraces} raceData={raceData} racialTraits={racialTraits} baseLanguages={baseLanguages} languageChoices={languageChoices} bonus={bonus} speciesLabel={speciesLabel} selectedLanguages={draft.raceChosenLanguages} unavailableLanguages={[...baseLanguages, ...arr(draft.backgroundChosenLanguages), ...arr(draft.preservedLanguages)]} toggleLanguage={(language) => toggleList('raceChosenLanguages', language, languageChoices)} raceSkills={raceSkills} raceSkillChoices={raceSkillChoices} raceChosenSkills={raceChosenSkills} unavailableSkills={[...backgroundSkills, ...raceSkills]} toggleRaceSkill={(skill) => toggleList('raceChosenSkills', skill, raceSkillChoices)} />}
                {stepId === 'class' && <ClassStep onConfirm={finishSection} draft={draft} update={update} classData={classData} classFeatures={classFeatures} classChoicesRequired={classChoicesRequired} subclassLevel={subclassLevel} backgroundSkills={backgroundSkills} skillOptions={skillOptions} selectedSkills={draft.selectedSkills} skillTarget={skillTarget} toggleSkill={(skill) => toggleList('selectedSkills', skill, skillTarget)} hasSpells={hasSpells} spellSearch={spellSearch} setSpellSearch={setSpellSearch} spellReq={spellReq} visibleCantrips={visibleCantrips} visibleSpells={visibleSpells} selectedCantrips={draft.selectedCantrips} selectedSpells={draft.selectedSpells} toggleCantrip={(name) => toggleList('selectedCantrips', name, spellReq.cantrips)} toggleSpell={(name) => toggleList('selectedSpells', name, spellReq.spells)} />}
                {stepId === 'background' && <Background draft={draft} update={update} featRequired={featRequired} originFeat={backgroundData.originFeat2024} backgroundFeature={backgroundFeature} backgroundLanguageBudget={backgroundLanguageBudget} unavailableLanguages={[...baseLanguages, ...arr(draft.raceChosenLanguages), ...arr(draft.preservedLanguages)]} toggleLanguage={(language) => toggleList('backgroundChosenLanguages', language, backgroundLanguageBudget)} />}
                {stepId === 'abilities' && <Abilities draft={draft} update={update} setScore={setScore} finalScores={finalScores} bonus={bonus} floatingBudget={floatingBudget} floatingSpent={floatingSpent} floatingBlocked={floatingBlocked} toggleFloating={(ability) => {
                  const next = { ...draft.floatingAsi };
                  if (next[ability]) delete next[ability];
                  else if (floatingSpent < floatingBudget && !floatingBlocked.includes(ability)) next[ability] = 1;
                  update({ floatingAsi: next });
                }} />}
                {stepId === 'equipment' && <Equipment draft={draft} update={update} equipment={equipmentList} equipmentGroups={equipmentGroups} equipmentCurrency={equipmentState.currency} startingGoldRule={startingGoldRule} startingGold={startingGold} />}
                {stepId === 'review' && <Review draft={draft} update={update} hp={shownHp} ac={shownAc} skills={allSkills} feat={chosenFeat} spellCount={draft.selectedCantrips.length + draft.selectedSpells.length} hasSpells={hasSpells} report={report} journeyPercent={journeyPercent} />}
              </>}
            </article>
            {previewAside}
          </section>
        </section>
      )}

      {section !== null && (
        <footer className="full-creator-footer">
          <button type="button" onClick={backToHub}><ChevronLeft size={16} /> Wheel</button>
          {section === 'review'
            ? <button type="button" className="full-creator-primary" onClick={saveCharacter} disabled={saving || !canSave}><Check size={16} /> {saving ? 'Saving…' : canSave ? editMode ? 'Save Changes' : 'Create Character' : 'Complete choices'}</button>
            : <button type="button" className="full-creator-primary" onClick={finishSection}><Check size={16} /> Done</button>}
        </footer>
      )}
    </main>
  );
}

function Setup({ draft, update }) {
  return <>
    <Title icon={Sparkles} title="Character setup" text="Every choice can be changed later." />
    <div className="full-creator-form-grid">
      <label><span>Character name</span><input value={draft.name} onChange={(event) => update({ name: event.target.value })} placeholder="Pip, Javen, Thorne, Mira…" autoFocus /></label>
      <label><span>Rules edition</span><select value={draft.edition} onChange={(event) => update({ edition: event.target.value, floatingAsi: {}, extraFeat: 'None', rolledStartingGold: 0 })}>{Object.entries(EDITIONS).map(([id, item]) => <option key={id} value={id}>{item.name}</option>)}</select></label>
    </div>
    <div className="full-creator-auto-box"><strong>{EDITIONS[draft.edition]?.name || 'Edition selected'}</strong><span>{EDITIONS[draft.edition]?.description || 'The builder will use this ruleset for wording and choices.'}</span></div>
  </>;
}

// The completion animation: unlock, then the wedges slide open.
const HUB_UNLOCK_MS = 480;
const HUB_OPEN_MS = 600;
const CHOICE_VIEW_KEY = 'rqk.creator.choiceView';
function loadChoiceView() {
  try { return window.localStorage.getItem(CHOICE_VIEW_KEY) === 'list' ? 'list' : 'wheel'; } catch { return 'wheel'; }
}

/**
 * Race and class are chosen on a wheel by default. Its centre hexagon
 * confirms the choice and moves on: the same as Next, so the same checks
 * run. "Show as list" swaps in the cards for anyone who prefers them; the
 * preference is remembered on this device. Both views call `onChoose`.
 */
function ChoicePicker({ label, caption, options, value, onChoose, onConfirm, children }) {
  const [view, setView] = useState(loadChoiceView);
  const switchTo = (next) => {
    setView(next);
    try { window.localStorage.setItem(CHOICE_VIEW_KEY, next); } catch { /* storage unavailable */ }
  };
  return (
    <div className="full-creator-choice-picker" data-view={view}>
      {view === 'wheel'
        ? <GuildChoiceWheel label={label} caption={caption} options={options} value={value} onChange={onChoose} onConfirm={onConfirm} />
        : children}
      <button type="button" className="full-creator-choice-view" onClick={() => switchTo(view === 'wheel' ? 'list' : 'wheel')} data-testid={`choice-view-${label.toLowerCase()}`}>
        {view === 'wheel' ? 'Show as list' : 'Show as wheel'}
      </button>
    </div>
  );
}

function Species({ onConfirm, draft, update, subraces, raceData, racialTraits, baseLanguages, languageChoices, bonus, speciesLabel, selectedLanguages, unavailableLanguages, toggleLanguage, raceSkills = [], raceSkillChoices = 0, raceChosenSkills = [], unavailableSkills = [], toggleRaceSkill }) {
  const speed = speciesSpeed(draft.race, raceData, draft.subrace, draft.edition);
  const chooseRace = (name) => update({ race: name, subrace: '', floatingAsi: {}, raceChosenLanguages: [], backgroundChosenLanguages: [], raceChosenSkills: [] });
  return <>
    <Title icon={Shield} title={`Choose ${speciesLabel.toLowerCase()}`} text={`Pick your character's ${speciesLabel.toLowerCase()} and review what it gives them.`} />
    <ChoicePicker label={speciesLabel} caption={speciesLabel.toUpperCase()} options={offerableSpecies(Object.keys(RACES), draft.edition, draft.race).map((name) => ({ id: name, label: name }))} value={draft.race} onChoose={chooseRace} onConfirm={onConfirm}>
      <div className="full-creator-option-grid" role="group" aria-label={`${speciesLabel} options`}>
        {offerableSpecies(Object.keys(RACES), draft.edition, draft.race).map((name) => {
          const option = RACES[name] || {};
          const summary = option.description || `${option.size || 'Medium'} · ${option.speed || 30} ft speed`;
          return (
            <OptionCard
              key={name}
              title={name}
              summary={summary}
              active={draft.race === name}
              onClick={() => chooseRace(name)}
            />
          );
        })}
      </div>
    </ChoicePicker>
    {subraces.length > 0 && (
      <div className="full-creator-form-grid">
        <label><span>{speciesLabel} option</span><select value={draft.subrace} onChange={(event) => update({ subrace: event.target.value, raceChosenLanguages: [], backgroundChosenLanguages: [] })}><option value="">Choose…</option>{subraces.map((name) => <option key={name}>{name}</option>)}</select></label>
      </div>
    )}
    <section className="full-creator-auto-box">
      <strong>{draft.race}{draft.subrace ? ` — ${draft.subrace}` : ''}</strong>
      <span>{raceData.description || `Review the ${speciesLabel.toLowerCase()} traits before moving on.`}</span>
    </section>
    <div className="full-creator-review-grid">
      <ReviewItem label="Speed" value={`${speed} ft`} />
      <ReviewItem label="Size" value={raceData.size || 'Medium'} />
      <ReviewItem label="Ability bonus" value={draft.edition === '2024' ? 'From background' : bonusText(bonus)} />
      <ReviewItem label="Languages" value={[...baseLanguages, ...selectedLanguages].join(', ') || (languageChoices ? `${languageChoices} to choose` : 'None listed')} />
    </div>
    <LanguagePicker title={`${speciesLabel} languages`} count={languageChoices} selected={selectedLanguages} unavailable={unavailableLanguages} onToggle={toggleLanguage} />
    {raceSkills.length > 0 && <Choice title={`${speciesLabel} skills`}><span className="full-creator-note">Proficient in {raceSkills.join(', ')}.</span></Choice>}
    {raceSkillChoices > 0 && (
      <Choice title={`Skill Versatility ${raceChosenSkills.length}/${raceSkillChoices}`} interactive>
        {ALL_SKILLS.filter((skill) => !unavailableSkills.includes(skill)).map((skill) => (
          <Chip key={skill} active={raceChosenSkills.includes(skill)} onClick={() => toggleRaceSkill(skill)}>{skill}</Chip>
        ))}
      </Choice>
    )}
    <Choice title="Traits preview">
      {racialTraits.length ? racialTraits.slice(0, 8).map((trait) => <span className="full-creator-note" key={trait.description}>{trait.description}</span>) : <span className="full-creator-note">No traits listed yet.</span>}
    </Choice>
  </>;
}

function ClassStep({ onConfirm, draft, update, classData, classFeatures, classChoicesRequired, subclassLevel, backgroundSkills, skillOptions, selectedSkills, skillTarget, toggleSkill, hasSpells, spellSearch, setSpellSearch, spellReq, visibleCantrips, visibleSpells, selectedCantrips, selectedSpells, toggleCantrip, toggleSpell }) {
  const armor = arr(classData.armorProficiencies);
  const weapons = arr(classData.weaponProficiencies);
  const saves = arr(classData.savingThrows);
  const chooseClass = (name) => update({
    characterClass: name,
    subclass: '',
    fighterFightingStyle: '',
    selectedSkills: [],
    selectedCantrips: [],
    selectedSpells: [],
    startingEquipmentChoices: defaultStartingEquipmentChoices(name),
    rolledStartingGold: 0,
  });
  return <>
    <Title icon={Swords} title="Choose class" text="Class handles class, subclass timing, class skills, spells, features, and proficiencies." />
    <ChoicePicker label="Class" caption="CLASS" options={Object.keys(CLASSES).map((name) => ({ id: name, label: name }))} value={draft.characterClass} onChoose={chooseClass} onConfirm={onConfirm}>
      <div className="full-creator-option-grid" role="group" aria-label="Class options">
        {Object.keys(CLASSES).map((name) => {
          const option = CLASSES[name] || {};
          const summary = option.description || `Hit die d${option.hitDie || 8} · ${String(option.primaryAbility || 'varies').toUpperCase()} primary`;
          return (
            <OptionCard
              key={name}
              title={name}
              summary={summary}
              active={draft.characterClass === name}
              onClick={() => chooseClass(name)}
            />
          );
        })}
      </div>
    </ChoicePicker>
    {CLASSES[draft.characterClass]?.description && <p className="full-creator-choice-summary" data-testid="class-summary">{CLASSES[draft.characterClass].description}</p>}
    {classChoicesRequired && (
      <div className="full-creator-form-grid">
        <label><span>Level 1 subclass</span><select value={draft.subclass} onChange={(event) => update({ subclass: event.target.value })}><option value="">Choose…</option>{offerableSubclasses(arr(classData.subclasses), draft.subclass).map((option) => <option key={displayName(option)} value={displayName(option)}>{displayName(option)}</option>)}</select></label>
      </div>
    )}
    {!classChoicesRequired && <div className="full-creator-auto-box"><strong>Subclass timing</strong><span>{draft.edition === '2024' ? 'This class chooses its subclass at level 3 in the 2024 flow.' : `This class chooses its subclass at level ${subclassLevel}. It will be handled through level-up later.`}</span></div>}
    {draft.characterClass === 'Fighter' && <Choice title={`Fighting Style ${draft.fighterFightingStyle ? 'selected' : 'required'}`} interactive>{FIGHTER_FIGHTING_STYLES.map((style) => <Chip key={style} active={draft.fighterFightingStyle === style} onClick={() => update({ fighterFightingStyle: draft.fighterFightingStyle === style ? '' : style })}>{style}</Chip>)}</Choice>}
    <div className="full-creator-review-grid">
      <ReviewItem label="Hit die" value={`d${classData.hitDie || 8}`} />
      <ReviewItem label="Primary" value={String(classData.primaryAbility || 'varies').toUpperCase()} />
      <ReviewItem label="Class skills" value={`${selectedSkills.length}/${skillTarget}`} />
      <ReviewItem label="Saves" value={saves.length ? saves.join(', ') : 'None listed'} />
    </div>
    <Choice title="Level 1 class features">
      {classFeatures.length ? classFeatures.map((feature) => <span className="full-creator-note" key={feature.name}>{feature.name}</span>) : <span className="full-creator-note">No level 1 class features listed yet.</span>}
    </Choice>
    <div className="full-creator-review-grid">
      <ReviewItem label="Armour" value={armor.length ? armor.join(', ') : 'None'} />
      <ReviewItem label="Weapons" value={weapons.length ? weapons.join(', ') : 'None'} />
    </div>
    <Skills backgroundSkills={backgroundSkills} skillOptions={skillOptions} selected={selectedSkills} target={skillTarget} toggle={toggleSkill} />
    {hasSpells ? <Spells spellSearch={spellSearch} setSpellSearch={setSpellSearch} spellReq={spellReq} visibleCantrips={visibleCantrips} visibleSpells={visibleSpells} selectedCantrips={selectedCantrips} selectedSpells={selectedSpells} toggleCantrip={toggleCantrip} toggleSpell={toggleSpell} /> : <div className="full-creator-auto-box"><strong>Spellcasting</strong><span>This class has no level 1 spell choices in the current builder.</span></div>}
  </>;
}

function Background({ draft, update, featRequired, originFeat, backgroundFeature, backgroundLanguageBudget, unavailableLanguages, toggleLanguage }) {
  const backgroundData = BACKGROUNDS[draft.background] || {};
  return <>
    <Title icon={BookOpen} title="Choose background" text="Pick where your character came from. Origin feat lives here for 2024 characters." />
    <div className="full-creator-option-grid" role="group" aria-label="Background options">
      {offerableBackgrounds(Object.keys(BACKGROUNDS), draft.edition, draft.background).map((name) => {
        const option = BACKGROUNDS[name] || {};
        const skills = arr(option.skillProficiencies).slice(0, 2).join(', ');
        const summary = option.description || (skills ? `Skills: ${skills}` : 'Review this background\'s skills, equipment, and feature.');
        return (
          <OptionCard
            key={name}
            title={name}
            summary={summary}
            active={draft.background === name}
            onClick={() => update({ background: name, extraFeat: 'None', backgroundChosenLanguages: [] })}
          />
        );
      })}
    </div>
    <div className="full-creator-form-grid">
      <label><span>Alignment</span><select value={draft.alignment} onChange={(event) => update({ alignment: event.target.value })}>{['Lawful Good', 'Neutral Good', 'Chaotic Good', 'Lawful Neutral', 'Neutral', 'Chaotic Neutral', 'Lawful Evil', 'Neutral Evil', 'Chaotic Evil'].map((name) => <option key={name}>{name}</option>)}</select></label>
      {featRequired && <label><span>Origin feat</span><select value={draft.extraFeat} onChange={(event) => update({ extraFeat: event.target.value })}>{['None', ...getFeatsForRuleset({ edition: draft.edition, category: 'origin' }).map(feat => feat.name)].map((name) => <option key={name}>{name}</option>)}</select></label>}
    </div>
    {featRequired && <div className="full-creator-auto-box"><strong>Suggested origin feat</strong><span>{originFeat || 'Choose one above'}</span></div>}
    <div className="full-creator-review-grid">
      <ReviewItem label="Skills" value={arr(backgroundData.skillProficiencies).join(', ') || 'None listed'} />
      <ReviewItem label="Tools" value={arr(backgroundData.toolProficiencies).join(', ') || 'None listed'} />
      <ReviewItem label="Equipment" value={arr(backgroundData.equipment).slice(0, 2).join(', ') || 'None listed'} />
      <ReviewItem label="Languages" value={backgroundLanguageBudget ? `${arr(draft.backgroundChosenLanguages).length}/${backgroundLanguageBudget} chosen` : 'None listed'} />
      <ReviewItem label="Feature" value={backgroundFeature?.name || 'None listed'} />
    </div>
    {backgroundFeature && <Choice title="Background feature"><span className="full-creator-note"><strong>{backgroundFeature.name}</strong>{backgroundFeature.description ? ` — ${backgroundFeature.description}` : ''}</span></Choice>}
    <LanguagePicker title="Background languages" count={backgroundLanguageBudget} selected={arr(draft.backgroundChosenLanguages)} unavailable={unavailableLanguages} onToggle={toggleLanguage} />
  </>;
}

function Abilities({ draft, update, setScore, finalScores, bonus, floatingBudget, floatingSpent, floatingBlocked = [], toggleFloating }) {
  return <>
    <Title icon={Dices} title="Ability scores" text="Choose how to set them: the standard array, point buy, rolling 4d6, or typing them in." />
    <AbilityScoreStep draft={draft} update={update} setScore={setScore} finalScores={finalScores} bonus={bonus} />
    {floatingBudget > 0 && <Choice title={`Floating species bonus ${floatingSpent}/${floatingBudget}`} interactive>{ABILITIES.filter((ability) => !floatingBlocked.includes(ability)).map((ability) => <Chip key={ability} active={Boolean(draft.floatingAsi[ability])} onClick={() => toggleFloating(ability)}>{LABELS[ability]} +1</Chip>)}</Choice>}
  </>;
}

function Skills({ backgroundSkills, skillOptions, selected, target, toggle }) {
  return <>
    <div className="full-creator-auto-box"><strong>Background skills</strong><span>{backgroundSkills.length ? backgroundSkills.join(', ') : 'None listed'}</span></div>
    <Choice title={`Class skills ${selected.length}/${target}`} interactive>{skillOptions.map((skill) => <Chip key={skill} active={selected.includes(skill)} onClick={() => toggle(skill)}>{skill}</Chip>)}</Choice>
  </>;
}

function Spells({ spellSearch, setSpellSearch, spellReq, visibleCantrips, visibleSpells, selectedCantrips, selectedSpells, toggleCantrip, toggleSpell }) {
  if (spellReq.cantrips === 0 && spellReq.spells === 0) {
    return <div className="full-creator-auto-box"><strong>Spellcasting</strong><span>This homebrew class uses spellcasting, but no level 1 spell choices are configured yet.</span></div>;
  }
  return <>
    <Choice title={`Cantrips ${selectedCantrips.length}/${spellReq.cantrips}`} interactive>
      <input className="full-creator-search" value={spellSearch} onChange={(event) => setSpellSearch(event.target.value)} placeholder="Search spells, damage, healing…" />
      {spellReq.cantrips > 0 && (visibleCantrips.length ? visibleCantrips.map((spell) => <SpellChip key={spellName(spell)} spell={spell} active={selectedCantrips.includes(spellName(spell))} onClick={() => toggleCantrip(spellName(spell))} />) : <p className="full-creator-note">No cantrips match this search.</p>)}
    </Choice>
    {spellReq.spells > 0 && <Choice title={`Level 1 spells ${selectedSpells.length}/${spellReq.spells}`} interactive>{visibleSpells.length ? visibleSpells.map((spell) => <SpellChip key={spellName(spell)} spell={spell} active={selectedSpells.includes(spellName(spell))} onClick={() => toggleSpell(spellName(spell))} />) : <p className="full-creator-note">No spells match this search.</p>}</Choice>}
  </>;
}

function SpellChip({ spell, active, onClick }) {
  const entry = toSpellEntry(spell, spell?.level || 0);
  return <button type="button" className={`full-creator-spell-chip ${active ? 'active' : ''}`} aria-pressed={Boolean(active)} onClick={onClick}><strong>{entry.name}</strong><span>{entry.school || 'Spell'}</span><em>{entry.description || ''}</em></button>;
}

function Equipment({ draft, update, equipment, equipmentGroups, equipmentCurrency, startingGoldRule, startingGold }) {
  const equipmentMode = normalizeEquipmentMode(draft.equipmentMode);
  const is2024 = draft.edition === '2024';
  const [goldBurst, setGoldBurst] = useState(null);
  const rollGold = () => {
    const roll = rollStartingGoldDice(startingGoldRule);
    update({ rolledStartingGold: roll.total });
    // The dice are thrown in the 3D tray; the multiplier is applied in "Saved gold".
    if (roll.dice.length) {
      setGoldBurst({
        rollId: `starting-gold-${Date.now()}`,
        label: `Starting gold · ${startingGoldRule.formula}`,
        rolls: roll.dice,
        total: roll.dice.reduce((sum, die) => sum + die.result, 0),
      });
    }
  };
  const equipmentCoin = [
    ['platinum', 'pp'],
    ['gold', 'gp'],
    ['electrum', 'ep'],
    ['silver', 'sp'],
    ['copper', 'cp'],
  ].filter(([key]) => Number(equipmentCurrency?.[key] || 0) > 0)
    .map(([key, suffix]) => `${Number(equipmentCurrency[key])} ${suffix}`)
    .join(', ');
  return <>
    <Title icon={Backpack} title="Equipment" text={is2024 ? 'Choose starting equipment or the fixed 2024 starting gold option.' : 'Choose starting equipment or roll starting gold by class.'} />
    <div className="full-creator-equipment-modes">
      <button type="button" className={equipmentMode === 'equipment' ? 'active' : ''} aria-pressed={equipmentMode === 'equipment'} onClick={() => update({ equipmentMode: 'equipment', customEquipment: '', rolledStartingGold: 0 })}>Starting equipment</button>
      <button type="button" className={equipmentMode === 'gold' ? 'active' : ''} aria-pressed={equipmentMode === 'gold'} onClick={() => update({ equipmentMode: 'gold', customEquipment: '', rolledStartingGold: is2024 ? STARTING_GOLD_2024.average : 0 })}>{is2024 ? 'Starting gold' : 'Roll starting gold'}</button>
    </div>
    {equipmentMode === 'gold' ? (
      <>
        {!startingGoldRule.fixed && <button type="button" className="full-creator-roll-gold" onClick={rollGold} data-testid="creator-roll-gold"><Dices size={16} aria-hidden="true" /> Roll {startingGoldRule.formula}</button>}
        {goldBurst && (
          <DiceRollFlicker
            key={goldBurst.rollId}
            rollId={goldBurst.rollId}
            isOpen
            onClose={() => setGoldBurst(null)}
            label={goldBurst.label}
            rolls={goldBurst.rolls}
            total={goldBurst.total}
            modifier={0}
            dyeId={loadDiceDyeId()}
            theme="builder"
          />
        )}
        <div className="full-creator-review-grid">
          <ReviewItem label={startingGoldRule.fixed ? 'Gold option' : 'Gold roll'} value={startingGoldRule.formula} />
          <ReviewItem label="Saved gold" value={startingGold ? `${startingGold} gp` : 'Not rolled yet'} />
        </div>
      </>
    ) : (
      <>
        {equipmentGroups.length > 0 && equipmentGroups.map((group) => (
          <Choice key={group.id} title={group.label} interactive>
            {arr(group.options).map((option) => (
              <Chip
                key={option}
                active={draft.startingEquipmentChoices?.[group.id] === option}
                onClick={() => update({
                  startingEquipmentChoices: {
                    ...(draft.startingEquipmentChoices || {}),
                    [group.id]: option,
                  },
                })}
              >
                {option}
              </Chip>
            ))}
          </Choice>
        ))}
        <div className="full-creator-equipment-list">{equipment.map((item, index) => <span key={`${item}-${index}`}>{item}</span>)}</div>
        {equipmentCoin && <div className="full-creator-review-grid"><ReviewItem label="Starting coin" value={equipmentCoin} /></div>}
      </>
    )}
  </>;
}

function Review({ draft, update, hp, ac, skills, feat, spellCount, hasSpells, report, journeyPercent }) {
  return <>
    <Title icon={BookOpen} title="Review and save" text={journeyPercent === 100 ? 'Check the saved sheet details, add optional story notes, then save.' : 'Move through the previous sections before saving.'} />
    <ReadinessPanel report={report} />
    <div className="full-creator-form-grid">
      <label><span>Personality trait</span><input value={draft.personalityTrait} onChange={(event) => update({ personalityTrait: event.target.value })} /></label>
      <label><span>Ideal</span><input value={draft.ideal} onChange={(event) => update({ ideal: event.target.value })} /></label>
      <label><span>Bond</span><input value={draft.bond} onChange={(event) => update({ bond: event.target.value })} /></label>
      <label><span>Flaw</span><input value={draft.flaw} onChange={(event) => update({ flaw: event.target.value })} /></label>
    </div>
    <label className="full-creator-wide-label"><span>Backstory notes</span><textarea value={draft.backstory} onChange={(event) => update({ backstory: event.target.value })} /></label>
    <div className="full-creator-review-grid"><ReviewItem label="HP" value={hp} /><ReviewItem label="AC" value={ac} /><ReviewItem label="Skills" value={skills.length} /><ReviewItem label="Feat" value={feat || 'None'} /><ReviewItem label="Equipment" value={normalizeEquipmentMode(draft.equipmentMode) === 'gold' ? 'starting gold' : 'starting equipment'} /><ReviewItem label="Spells" value={hasSpells ? spellCount : 'None'} /></div>
  </>;
}

