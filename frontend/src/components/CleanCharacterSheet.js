import RouteLoadingScreen from '@/components/RouteLoadingScreen';
import { getSaveProficiencies } from '@/data/saveProficiencies';
import { passiveScore } from '@/data/skillModifiers';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { hitDicePools, spendHitDie as spendPooledHitDie } from '@/data/hitDicePools';
import { applyDamage, damageOutcomeMessage, damageUpdatesForCharacter } from '@/data/damageTransitions';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';

import apiClient from '@/lib/apiClient';
import { useDeviceLayout } from '@/layouts/deviceLayout';
import CleanCombatTab from '@/components/clean-sheet/CleanCombatTab';
import CleanInventoryTab from '@/components/clean-sheet/CleanInventoryTab';
import CleanNotesTab from '@/components/clean-sheet/CleanNotesTab';
import CleanSheetCharacterTab from '@/components/clean-sheet/CleanSheetCharacterTab';
import CleanSheetCompactStatus from '@/components/clean-sheet/CleanSheetCompactStatus';
import CompactCommandOverview from '@/components/clean-sheet/CompactCommandOverview';
import CleanSheetFeatsTab from '@/components/clean-sheet/CleanSheetFeatsTab';
import CleanSheetFeaturesTab from '@/components/clean-sheet/CleanSheetFeaturesTab';
import CleanSheetHeader from '@/components/clean-sheet/CleanSheetHeader';
import HexPdfExport from '@/components/hex-sheet/HexPdfExport';
import CleanSheetOverviewTab from '@/components/clean-sheet/CleanSheetOverviewTab';
import CleanSheetPlayTools from '@/components/clean-sheet/CleanSheetPlayTools';
import CleanSheetResourceRail from '@/components/clean-sheet/CleanSheetResourceRail';
import CleanSheetSpeciesTab from '@/components/clean-sheet/CleanSheetSpeciesTab';
import CleanSheetTabs from '@/components/clean-sheet/CleanSheetTabs';
import CleanSpellsTab from '@/components/clean-sheet/CleanSpellsTab';
import { spellDiceEntry } from '@/components/clean-sheet/SpellRollRow';
import DiceRollFlicker from '@/components/DiceRollFlicker';
import LevelUpReveal from '@/components/level-up-grant/LevelUpReveal';
import LevelUpWizard from '@/components/LevelUpWizard';
import RookPlayerHelperTab, { hasUrgentRookTips } from '@/components/clean-sheet/RookPlayerHelperTab';
import { deriveArmorClass, deriveWalkingSpeed } from '@/data/characterCombatDerivations';
import { getInitiativeModifier } from '@/data/initiativeRules';
import {
  getConcentrationName,
  getConcentrationSaveDc,
  getConcentrationSaveModifier,
  needsConcentrationReplacement,
} from '@/data/characterConcentrationRules';
import { buildClassFeatureSummary, buildProficiencySummary, groupByActionEconomy } from '@/components/clean-sheet/sheetFeatureSummary';
import { formatClassProgression } from '@/data/levelUpProgressionRules';
import { buildLongRestUpdates, buildShortRestUpdates } from '@/data/characterRestRules';
import { createCharacterSaveQueue } from '@/data/characterSaveQueue';
import {
  PASSIVE_SKILLS,
  SHEET_TABS,
  calculateHpHealing,
  clampDeathCount,
  getCurrentHp,
  getMaxHp,
  getTempHp,
  mod,
  parseHitDie,
  rollD20,
  rollHitDie,
  toArray,
} from '@/components/clean-sheet/cleanSheetUtils';
import '@/components/clean-sheet/CleanCharacterSheetPolish.css';
import '@/components/clean-sheet/CleanSheetListPolish.css';
import '@/components/clean-sheet/CleanSheetMobileBoxGrid.css';

const hasObjectItems = (value = {}) => Object.keys(value || {}).length > 0;
const hasAnyText = (...values) => values.some(value => String(value || '').trim().length > 0);

export default function CleanCharacterSheet() {
  const { characterId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const isPhone = useDeviceLayout() === 'mobile';
  const [character, setCharacter] = useState(null);
  const saveControllerRef = useRef(null);
  if (!saveControllerRef.current) {
    saveControllerRef.current = createCharacterSaveQueue({
      publish: setCharacter,
      patchRequest: (id, updates) => apiClient.patch(`/characters/${id}`, updates),
      onSuccess: (message) => toast.success(message),
      onError: (error, options) => toast.error(
        error?.formattedDetail || error?.response?.data?.detail || options.error || 'Could not save character update'
      ),
      onConflict: () => toast.error(
        'This character was changed on another device or by your GM. Showing the latest version - your last change was not saved.'
      ),
    });
  }
  const [loading, setLoading] = useState(true);
  // How many HP / temp HP saves are still on their way to the server. These
  // only drive a "Saving…" hint: the buttons stay live, because the save
  // queue already shows each change at once and sends them in order.
  const [savingHp, setSavingHp] = useState(0);
  const [savingTempHp, setSavingTempHp] = useState(0);
  const [savingQuickState, setSavingQuickState] = useState(false);
  const [hpAmount, setHpAmount] = useState(1);
  const [tempHpAmount, setTempHpAmount] = useState(1);
  const [activeTab, setActiveTab] = useState('stats');
  const [rollBurst, setRollBurst] = useState(null);
  const rollPresentationCounterRef = useRef(0);
  const presentRollBurst = (entry) => {
    // A second 12 on a d20 is a new throw, even if all numerical fields match.
    // The per-sheet counter also avoids collisions from Date.now() in fast taps.
    rollPresentationCounterRef.current += 1;
    setRollBurst({
      ...entry,
      rollId: `${characterId || 'character'}-roll-${rollPresentationCounterRef.current}`,
    });
  };
  const [showLevelUpWizard, setShowLevelUpWizard] = useState(false);
  const [showLevelReveal, setShowLevelReveal] = useState(false);
  const [showPdfExport, setShowPdfExport] = useState(false);
  // A level up the GM granted and the player has not taken yet.
  const levelUpReady = Number(character?.level_up_grant?.to_level || 0) > Number(character?.level || 1);
  // A granted level starts with the D20 reveal; levelling without a grant
  // goes straight to the choices.
  const startLevelUp = () => (levelUpReady ? setShowLevelReveal(true) : setShowLevelUpWizard(true));

  // Arriving from a GM-granted "Level up now" (?levelup=1) opens the reveal
  // (or the wizard) once the sheet has loaded, then drops the flag.
  const wantsLevelUp = new URLSearchParams(location.search).get('levelup') === '1';
  useEffect(() => {
    if (!wantsLevelUp || !character) return;
    if (Number(character?.level_up_grant?.to_level || 0) > Number(character?.level || 1)) setShowLevelReveal(true);
    else setShowLevelUpWizard(true);
    navigate(location.pathname, { replace: true });
  }, [wantsLevelUp, character, navigate, location.pathname]);
  const [rollHistory, setRollHistory] = useState([]);
  const [showRollHistory, setShowRollHistory] = useState(false);
  const [showConditionPicker, setShowConditionPicker] = useState(false);
  const [rollMode, setRollMode] = useState('normal');
  const [rollBonus, setRollBonus] = useState(0);
  const [concentrationInput, setConcentrationInput] = useState('');

  useEffect(() => {
    if (!isPhone && activeTab === 'full-stats') setActiveTab('stats');
  }, [isPhone, activeTab]);
  const [showConcentrationInput, setShowConcentrationInput] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // New routes must not receive a late save response from the old sheet.
    saveControllerRef.current.reset(characterId, null);
    async function loadCharacter() {
      try {
        setLoading(true);
        // A previous sheet instance may still be saving this character.
        // Never render a stale GET or calculate new changes from old HP.
        await saveControllerRef.current.whenIdle(characterId);
        if (cancelled) return;
        const response = await apiClient.get(`/characters/${characterId}`);
        if (!cancelled) saveControllerRef.current.reset(characterId, response.data);
      } catch (error) {
        if (!cancelled) {
          toast.error(error?.formattedDetail || error?.response?.data?.detail || 'Failed to load character');
          saveControllerRef.current.reset(characterId, null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadCharacter();
    return () => {
      cancelled = true;
      // The route may unmount entirely, not just switch to another character.
      saveControllerRef.current.invalidate();
    };
  }, [characterId]);

  const maxHp = getMaxHp(character);
  const currentHp = Math.min(getCurrentHp(character), maxHp);
  const tempHp = getTempHp(character);
  const conMod = mod(character?.constitution);
  const proficiencyBonus = Number(character?.proficiency_bonus) || 2 + Math.floor(((Number(character?.level) || 1) - 1) / 4);
  const concentrationSaveModifier = getConcentrationSaveModifier(character, proficiencyBonus);
  const ac = deriveArmorClass(character);
  const speed = deriveWalkingSpeed(character);
  const initiative = getInitiativeModifier(character);
  const skillProficiencies = character?.skill_proficiencies || [];
  const saveProficiencies = getSaveProficiencies(character);
  const activeConditions = character?.conditions || [];
  const exhaustionLevel = Number(character?.exhaustion_level || 0);
  const deathSaveSuccesses = clampDeathCount(character?.death_saves_successes);
  const deathSaveFailures = clampDeathCount(character?.death_saves_failures);
  const hasInspiration = Boolean(character?.inspiration || character?.has_inspiration);
  const concentratingOn = character?.concentrating_on || character?.concentration || null;
  const concentratingName = getConcentrationName(concentratingOn) || null;
  const hitDice = character?.hit_dice || `${character?.level || 1}d8`;
  const hitDieInfo = parseHitDie(hitDice);
  // Summed over the per-size pools, so it always matches what can be spent.
  const hitDiceRemaining = hitDicePools(character || {}).reduce((sum, pool) => sum + pool.remaining, 0);
  const showDeathSaves = currentHp <= 0 || deathSaveSuccesses > 0 || deathSaveFailures > 0;

  const passiveScores = useMemo(() => {
    // Expertise and Jack of All Trades count, as they do for the skill itself.
    return PASSIVE_SKILLS.map(([skill, ability]) => [skill, passiveScore(character, skill, ability, proficiencyBonus)]);
  }, [character, proficiencyBonus]);

  const rulesEdition = String(character?.rules_edition || character?.edition || character?.ruleset_id || '').includes('2024') ? '2024' : '2014';
  const personalityMissing = !hasAnyText(
    character?.personality_trait,
    character?.personality_traits,
    character?.ideal,
    character?.ideals,
    character?.bond,
    character?.bonds,
    character?.flaw,
    character?.flaws,
  );
  const speciesTraitsMissing = !toArray(character?.racial_traits || character?.species_traits || character?.traits).length;
  const languagesMissing = !toArray(character?.languages).length;
  const featsMissing = rulesEdition === '2024' && !toArray(character?.feats).length;
  const hasSpellcasting = Boolean(
    character?.spellcasting_ability ||
    hasObjectItems(character?.spell_slots) ||
    hasObjectItems(character?.spell_slots_remaining)
  );
  const spellChoicesMissing = hasSpellcasting && (
    !toArray(character?.cantrips_known || character?.cantrips).length ||
    ![
      ...toArray(character?.spells_known || character?.known_spells),
      ...toArray(character?.spells_prepared || character?.prepared_spells),
      ...toArray(character?.spellbook),
    ].length
  );
  const equipmentMissing = !toArray(character?.starting_equipment || character?.startingEquipment).length && !toArray(character?.equipment).length && !toArray(character?.inventory).length;
  const shoppingByGold = toArray(character?.starting_equipment || character?.startingEquipment).some(item => /starting gold|shopping/i.test(String(item)));
  const classMissing = !toArray(character?.class_features || character?.features).length;
  const tabAttention = {
    character: personalityMissing || !character?.backstory || (!character?.appearance && !character?.portrait_url),
    inventory: equipmentMissing || shoppingByGold,
    spells: spellChoicesMissing,
    class: classMissing,
    species: speciesTraitsMissing || languagesMissing,
    feats: featsMissing,
    // Rook flags itself when it has state-dependent advice to offer (low HP or
    // an active condition), so the player notices there is something worth
    // reading without having to go looking for it.
    rook: hasUrgentRookTips(character),
  };
  const sheetTabs = useMemo(() => SHEET_TABS.map(tab => ({
    ...tab,
    label: tab.id === 'species' ? (rulesEdition === '2024' ? 'Species' : 'Race') : tab.label,
    needsAttention: Boolean(tabAttention[tab.id]),
  })), [rulesEdition, tabAttention.character, tabAttention.inventory, tabAttention.spells, tabAttention.class, tabAttention.species, tabAttention.feats, tabAttention.rook]);

  const classFeatureSummary = useMemo(() => buildClassFeatureSummary(character, rulesEdition), [character, rulesEdition]);
  const actionEconomyGroups = useMemo(() => groupByActionEconomy(classFeatureSummary), [classFeatureSummary]);
  const proficiencySummary = useMemo(() => buildProficiencySummary(character), [character]);

  const getSafeAmount = (value) => Math.max(1, Math.min(999, Number(value) || 1));
  const getRollBonus = () => Number(rollBonus) || 0;

  // Bind handlers from this render to its sheet. Async child callbacks from
  // an old character must never redirect updates into the newly opened sheet.
  const sheetSession = saveControllerRef.current.getSession();
  const isCurrentSheetSession = () => sheetSession === saveControllerRef.current.getSession();
  const patchCharacter = async (updates, options = {}) => {
    const saved = await saveControllerRef.current.patchForSession(sheetSession, updates, options);
    // A write accepted before navigation may have persisted successfully, but
    // its old child UI must not continue with new success toasts or follow-ups.
    return saved && isCurrentSheetSession();
  };

  const patchCharacterWithConcentrationGuard = async (updates, options = {}) => {
    const nextConcentration = updates?.concentrating_on ?? updates?.concentration;
    if (!needsConcentrationReplacement(concentratingOn, nextConcentration)) {
      return patchCharacter(updates, options);
    }

    const nextName = getConcentrationName(nextConcentration);
    const currentName = concentratingName || 'your current spell';
    // Toast actions can outlive this route; bind the choice to this sheet.
    const concentrationSession = saveControllerRef.current.getSession();
    toast.warning(`Already concentrating on ${currentName}`, {
      description: `Starting concentration on ${nextName} will end ${currentName}.`,
      duration: 10000,
      action: {
        label: `Switch to ${nextName}`,
        onClick: () => saveControllerRef.current.patchForSession(
          concentrationSession,
          updates,
          { ...options, success: `Concentrating on ${nextName}` }
        ),
      },
      cancel: {
        label: `Keep ${currentName}`,
        onClick: () => {},
      },
    });
    return false;
  };

  const rollConcentrationSave = async (dc, spellName = concentratingName) => {
    // A delayed toast action may fire after this character has been closed.
    if (!isCurrentSheetSession()) return false;
    const result = rollD20(concentrationSaveModifier, {
      mode: rollMode,
      bonus: getRollBonus(),
      label: 'Concentration Save',
    });
    const entry = {
      id: `${Date.now()}-concentration`,
      label: `Concentration Save DC ${dc}`,
      d20: result.d20,
      rolls: result.rolls,
      allRolls: result.allRolls,
      modifier: result.modifier,
      total: result.total,
      mode: result.mode,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    presentRollBurst(entry);
    setRollHistory(prev => [entry, ...prev].slice(0, 12));

    if (result.total >= dc) {
      toast.success(`Concentration held on ${spellName}`, { description: `${result.total} vs DC ${dc}` });
      return true;
    }

    const cleared = await patchCharacter(
      { concentrating_on: null, concentration: null },
      { error: 'Could not clear failed concentration' },
    );
    // Do not report a lost spell if the PATCH failed or the sheet was closed.
    if (cleared === false || !isCurrentSheetSession()) return false;
    toast.error(`Concentration lost on ${spellName}`, { description: `${result.total} vs DC ${dc}` });
    return false;
  };

  // The character as the player sees it right now, including changes still
  // being saved. HP taps are computed from this, never from the last server
  // reply, so a second tap while the first save is in flight adds to it
  // instead of being ignored or overwriting it.
  const liveCharacter = () => saveControllerRef.current.getSnapshot() || character;

  const updateHp = async (delta) => {
    const live = liveCharacter();
    if (!live) return;
    const liveMaxHp = getMaxHp(live);
    const amount = Math.abs(Number(delta) || 0);
    // Damage goes through the shared rules: dropping to 0 ends
    // concentration, and damage at 0 is a failed death save.
    const damageOutcome = delta < 0
      ? applyDamage({
        currentHp: Math.min(getCurrentHp(live), liveMaxHp),
        tempHp: getTempHp(live),
        maxHp: liveMaxHp,
        amount,
        successes: live.death_saves_successes,
        failures: live.death_saves_failures,
        concentrating: Boolean(live.concentrating_on || live.concentration),
      })
      : null;
    const result = damageOutcome
      ? { current_hit_points: damageOutcome.currentHp }
      : calculateHpHealing({ currentHp: Math.min(getCurrentHp(live), liveMaxHp), maxHp: liveMaxHp, amount });
    const nextHp = result.current_hit_points;
    const updates = damageOutcome ? damageUpdatesForCharacter(live, damageOutcome) : { current_hit_points: nextHp };
    if (!damageOutcome && nextHp > 0 && (clampDeathCount(live.death_saves_successes) || clampDeathCount(live.death_saves_failures))) {
      updates.death_saves_successes = 0;
      updates.death_saves_failures = 0;
    }
    setSavingHp(count => count + 1);
    const saved = await patchCharacter(updates, { error: 'Could not save HP' });
    setSavingHp(count => Math.max(0, count - 1));

    const outcomeLine = damageOutcome ? damageOutcomeMessage(live.name, damageOutcome) : null;
    if (saved !== false && isCurrentSheetSession() && outcomeLine) toast.warning(outcomeLine, { duration: 8000 });
    if (saved !== false && isCurrentSheetSession() && delta < 0 && concentratingName && amount > 0 && damageOutcome?.currentHp > 0) {
      const concentrationDC = getConcentrationSaveDc(amount);
      toast.warning(`You took ${amount} damage — concentration check`, {
        description: `You are concentrating on ${concentratingName}. Make a Constitution save, DC ${concentrationDC}, to keep the spell.`,
        duration: 12000,
        action: {
          label: 'Roll CON Save',
          onClick: () => rollConcentrationSave(concentrationDC, concentratingName),
        },
        cancel: {
          label: 'Later',
          onClick: () => {},
        },
      });
    }
  };

  const updateTempHp = async (delta) => {
    const live = liveCharacter();
    if (!live) return;
    const nextTempHp = Math.max(0, getTempHp(live) + Number(delta || 0));
    setSavingTempHp(count => count + 1);
    await patchCharacter(
      { temporary_hit_points: nextTempHp, temp_hp: nextTempHp },
      { error: 'Could not save temporary HP' }
    );
    setSavingTempHp(count => Math.max(0, count - 1));
  };

  const toggleInspiration = async () => {
    await patchCharacter(
      { inspiration: !hasInspiration, has_inspiration: !hasInspiration },
      { success: !hasInspiration ? 'Inspiration marked' : 'Inspiration spent', error: 'Could not update inspiration' }
    );
  };

  const setDeathSaveCount = async (type, count) => {
    const safe = clampDeathCount(count);
    const field = type === 'success' ? 'death_saves_successes' : 'death_saves_failures';
    await patchCharacter({ [field]: safe }, { error: 'Could not update death saves' });
  };

  const resetDeathSaves = async () => {
    await patchCharacter({ death_saves_successes: 0, death_saves_failures: 0 }, { success: 'Death saves cleared', error: 'Could not clear death saves' });
  };

  const toggleCondition = async (condition) => {
    const current = toArray(character?.conditions);
    const exists = current.includes(condition);
    await patchCharacter(
      { conditions: exists ? current.filter(item => item !== condition) : [...current, condition] },
      { success: exists ? `${condition} removed` : `${condition} added`, error: 'Could not update condition' }
    );
  };

  const makeRoll = (label, modifier = 0, metadata = {}) => {
    const result = rollD20(Number(modifier || 0), { mode: rollMode, bonus: getRollBonus(), label });
    const entry = {
      id: `${Date.now()}-${Math.random()}`,
      label,
      d20: result.d20,
      rolls: result.rolls,
      allRolls: result.allRolls,
      modifier: result.modifier,
      total: result.total,
      mode: result.mode,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      ...metadata,
    };
    presentRollBurst(entry);
    setRollHistory(prev => [entry, ...prev].slice(0, 12));
    return entry;
  };

  const rollDeathSave = async () => {
    const entry = makeRoll('Death Save', 0, { mode: 'death-save' });
    const roll = Number(entry.d20);
    if (roll === 20) {
      await patchCharacter({ current_hit_points: 1, death_saves_successes: 0, death_saves_failures: 0 }, { success: 'Natural 20! You regain 1 HP.', error: 'Could not save death save result' });
      return;
    }
    if (roll === 1) {
      await patchCharacter({ death_saves_failures: Math.min(3, deathSaveFailures + 2) }, { success: 'Natural 1: two failures marked.', error: 'Could not save death save result' });
      return;
    }
    if (roll >= 10) {
      await patchCharacter({ death_saves_successes: Math.min(3, deathSaveSuccesses + 1) }, { success: 'Death save success marked.', error: 'Could not save death save result' });
    } else {
      await patchCharacter({ death_saves_failures: Math.min(3, deathSaveFailures + 1) }, { success: 'Death save failure marked.', error: 'Could not save death save result' });
    }
  };

  const spendHitDie = async () => {
    if (!character || savingQuickState) return;
    if (rulesEdition === '2024' && currentHp <= 0) {
      toast.error('2024 rules require at least 1 HP before spending a Hit Point Die.');
      return;
    }
    if (hitDiceRemaining <= 0) {
      toast.error('No hit dice remaining');
      return;
    }
    if (currentHp >= maxHp) {
      toast.info('Already at full HP');
      return;
    }
    // Multiclass dice are tracked by size: spend the largest die actually
    // left, never one the character does not have (review finding 10).
    const pooled = spendPooledHitDie(character);
    if (!pooled) {
      toast.error('No hit dice remaining');
      return;
    }
    // Use the same 2024 minimum recovery as the old mobile implementation,
    // but now all Hit Die saves travel through the session-aware save queue.
    const result = rollHitDie(pooled.sides, conMod, { minimum: rulesEdition === '2024' ? 1 : 0 });
    const nextHp = Math.min(maxHp, currentHp + result.total);
    const entry = {
      id: `${Date.now()}-hit-die`,
      label: `Hit Die d${pooled.sides}`,
      d20: result.die,
      modifier: conMod,
      total: result.total,
      mode: 'hit-die',
      allRolls: [result.die],
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    presentRollBurst(entry);
    setRollHistory(prev => [entry, ...prev].slice(0, 12));
    setSavingQuickState(true);
    await patchCharacter({ current_hit_points: nextHp, hit_dice_remaining: pooled.updates.hit_dice_remaining, hit_dice_remaining_by_die: pooled.updates.hit_dice_remaining_by_die }, { success: `Recovered ${nextHp - currentHp} HP`, error: 'Could not spend hit die' });
    setSavingQuickState(false);
  };

  const handleRest = async (restType) => {
    if (!character || savingQuickState) return;
    setSavingQuickState(true);
    const endpoint = restType === 'long' ? 'long-rest' : 'short-rest';
    try {
      await saveControllerRef.current.runServerAction(async (id, confirmed) => {
        try {
          return await apiClient.post(`/characters/${id}/${endpoint}`);
        } catch (error) {
          // Fall back only when an older backend genuinely lacks the route.
          // Retrying with PATCH after a timeout/500 could apply the rest twice.
          const status = error?.response?.status;
          if (status !== 404 && status !== 405) throw error;
          const updates = restType === 'long'
            ? buildLongRestUpdates(confirmed)
            : buildShortRestUpdates(confirmed);
          return apiClient.patch(`/characters/${id}`, updates);
        }
      }, {
        success: restType === 'long' ? 'Long rest completed' : 'Short rest completed',
        error: `Could not apply ${restType} rest`,
      });
    } finally {
      setSavingQuickState(false);
    }
  };

  const saveConcentration = async (spellName) => {
    const saved = await patchCharacterWithConcentrationGuard(
      { concentrating_on: spellName, concentration: spellName },
      { success: `Concentrating on ${spellName}` },
    );
    if (saved === false) return;
    setConcentrationInput('');
    setShowConcentrationInput(false);
  };

  const endConcentration = async () => {
    await patchCharacter({ concentrating_on: null, concentration: null }, { success: 'Concentration ended' });
  };

  const handleSelectTab = (tab) => {
    if (tab?.action === 'levelup') {
      startLevelUp();
      return;
    }
    setActiveTab(tab?.id || tab);
  };

  const playTools = (
    <CleanSheetPlayTools
      activeConditions={activeConditions}
      concentratingName={concentratingName}
      concentrationInput={concentrationInput}
      currentHp={currentHp}
      deathSaveFailures={deathSaveFailures}
      deathSaveSuccesses={deathSaveSuccesses}
      exhaustionLevel={exhaustionLevel}
      hasInspiration={hasInspiration}
      hitDice={hitDice}
      hitDiceRemaining={hitDiceRemaining}
      maxHp={maxHp}
      passiveScores={passiveScores}
      rollBonus={rollBonus}
      rollHistory={rollHistory}
      rollMode={rollMode}
      savingQuickState={savingQuickState}
      showConditionPicker={showConditionPicker}
      showConcentrationInput={showConcentrationInput}
      showDeathSaves={showDeathSaves}
      showRollHistory={showRollHistory}
      onEndConcentration={endConcentration}
      onLongRest={() => handleRest('long')}
      onRollBonusChange={setRollBonus}
      onRollDeathSave={rollDeathSave}
      onRollHistoryToggle={setShowRollHistory}
      onRollModeChange={setRollMode}
      onSaveConcentration={saveConcentration}
      onSetConcentrationInput={setConcentrationInput}
      onShortRest={() => handleRest('short')}
      onShowConditionPickerChange={setShowConditionPicker}
      onShowConcentrationInputChange={setShowConcentrationInput}
      onSpendHitDie={spendHitDie}
      onToggleCondition={toggleCondition}
      onToggleDeathSave={setDeathSaveCount}
      onToggleInspiration={toggleInspiration}
      onResetDeathSaves={resetDeathSaves}
    />
  );

  const combatTools = (
    <CleanCombatTab
      character={character}
      ac={ac}
      speed={speed}
      proficiencyBonus={proficiencyBonus}
      onRoll={makeRoll}
      onCharacterUpdate={patchCharacterWithConcentrationGuard}
      onDiceResult={(entry) => {
        presentRollBurst(entry);
        setRollHistory(prev => [entry, ...prev].slice(0, 12));
      }}
    />
  );

  if (loading) {
    return (
      <RouteLoadingScreen
        label="Character sheet is loading"
        status="Opening character…"
        description="Preparing your character sheet for play."
      />
    );
  }

  if (!character) {
    return (
      <div className="clean-sheet-page character-page-v2 clean-sheet-loading">
        <p>Character could not be loaded.</p>
        <button onClick={() => navigate('/home')}>Back to dashboard</button>
      </div>
    );
  }

  const classProgression = formatClassProgression(character);
  // Species and subspecies are one part ("Halfling (Lightfoot)"); as two
  // parts they were joined with a bullet and pushed the class onto a second line.
  const subtitle = [
    [character.race, character.subrace ? `(${character.subrace})` : null].filter(Boolean).join(' ') || null,
    classProgression,
    `Lv ${character.level || 1}`,
  ].filter(Boolean).join(' • ');

  return (
    <div className="clean-sheet-page character-page-v2">
      {showLevelReveal && levelUpReady && (
        <LevelUpReveal
          characterName={character.name}
          fromLevel={Number(character.level) || 1}
          toLevel={Number(character.level_up_grant.to_level)}
          onContinue={() => { setShowLevelReveal(false); setShowLevelUpWizard(true); }}
          onLater={() => setShowLevelReveal(false)}
        />
      )}
      {showLevelUpWizard && character && (
        <LevelUpWizard
          character={character}
          isOpen={showLevelUpWizard}
          onClose={() => setShowLevelUpWizard(false)}
          onLevelUp={() => {
            setShowLevelUpWizard(false);
            setTimeout(() => window.location.reload(), 500);
          }}
        />
      )}

      {rollBurst && (
        <DiceRollFlicker
          key={rollBurst.rollId}
          rollId={rollBurst.rollId}
          rollCharacter={character}
          isOpen={Boolean(rollBurst)}
          onClose={() => setRollBurst(null)}
          label={rollBurst.label}
          rolls={(rollBurst.rolls || rollBurst.allRolls || [rollBurst.d20]).filter(value => value !== undefined).map(value => ({
            sides: (typeof value === 'object' && value.sides) || rollBurst.sides || (rollBurst.mode === 'hit-die' ? hitDieInfo.sides : 20),
            result: typeof value === 'object' ? value.result : value,
            // Advantage/disadvantage: the lower/higher d20 does not count.
            // Without this the tray, the formula and the recorded roll all
            // treated both dice as kept.
            dropped: typeof value === 'object' && Boolean(value.dropped),
          }))}
          modifier={rollBurst.modifier}
          total={rollBurst.total}
          isCrit={rollBurst.mode !== 'hit-die' && rollBurst.d20 === 20}
          isFumble={rollBurst.mode !== 'hit-die' && rollBurst.d20 === 1}
          theme="player"
        />
      )}

      <CleanSheetHeader
        character={character}
        subtitle={subtitle}
        resting={savingQuickState}
        onEdit={() => navigate(`/characters/${character.id}/edit`)}
        onExportPdf={() => setShowPdfExport(true)}
        onLevelUp={startLevelUp}
        levelUpReady={levelUpReady}
        onShortRest={() => handleRest('short')}
        onLongRest={() => handleRest('long')}
      />

      {showPdfExport && (
        <HexPdfExport character={character} onClose={() => setShowPdfExport(false)} />
      )}

      <CleanSheetCompactStatus
        currentHp={currentHp}
        maxHp={maxHp}
        tempHp={tempHp}
        hpAmount={hpAmount}
        tempHpAmount={tempHpAmount}
        savingHp={savingHp > 0}
        savingTempHp={savingTempHp > 0}
        savingQuickState={savingQuickState}
        hasInspiration={hasInspiration}
        inspirationLabel={rulesEdition === '2024' ? 'Heroic Inspiration' : 'Inspiration'}
        ac={ac}
        speed={speed}
        initiative={initiative}
        proficiencyBonus={proficiencyBonus}
        onHpAmountChange={setHpAmount}
        onTempHpAmountChange={setTempHpAmount}
        onDamage={() => updateHp(-getSafeAmount(hpAmount))}
        onHeal={() => updateHp(getSafeAmount(hpAmount))}
        onTempHpAdd={() => updateTempHp(getSafeAmount(tempHpAmount || hpAmount))}
        onTempHpRemove={() => updateTempHp(-getSafeAmount(tempHpAmount || hpAmount))}
        onToggleInspiration={toggleInspiration}
        onRollInitiative={() => makeRoll('Initiative', initiative)}
      />

      {!isPhone && <CleanSheetResourceRail character={character} onCharacterUpdate={patchCharacter} />}

      <CleanSheetTabs tabs={sheetTabs} activeTab={activeTab} onSelectTab={handleSelectTab} onBack={() => navigate('/home')} />

      <main className="clean-sheet-content">
        {activeTab === 'character' && (
          <CleanSheetCharacterTab
            character={character}
            ac={ac}
            speed={speed}
            proficiencyBonus={proficiencyBonus}
          />
        )}
        {activeTab === 'stats' && isPhone && (
          <CompactCommandOverview
            character={character}
            proficiencyBonus={proficiencyBonus}
            onRoll={makeRoll}
            onCharacterUpdate={patchCharacter}
            onOpenTab={setActiveTab}
          />
        )}
        {((activeTab === 'stats' && !isPhone) || activeTab === 'full-stats') && (
          <CleanSheetOverviewTab
            character={character}
            proficiencyBonus={proficiencyBonus}
            passiveScores={passiveScores}
            saveProficiencies={saveProficiencies}
            skillProficiencies={skillProficiencies}
            onRoll={makeRoll}
          />
        )}
        {activeTab === 'turn' && playTools}
        {activeTab === 'combat' && combatTools}
        {activeTab === 'rook' && <RookPlayerHelperTab character={character} />}
        {activeTab === 'spells' && (
          <CleanSpellsTab
            character={character}
            onCharacterUpdate={patchCharacterWithConcentrationGuard}
            onRollAttack={makeRoll}
            onRollDice={(request) => {
              const entry = spellDiceEntry(request);
              if (!entry) { toast.error(`Could not roll ${request.notation}`); return; }
              presentRollBurst(entry);
              setRollHistory((prev) => [entry, ...prev].slice(0, 12));
            }}
          />
        )}
        {activeTab === 'inventory' && <CleanInventoryTab character={character} onSaveCharacter={patchCharacter} onRoll={makeRoll} />}
        {activeTab === 'class' && (
          <CleanSheetFeaturesTab
            ac={ac}
            actionEconomyGroups={actionEconomyGroups}
            character={character}
            classFeatureSummary={classFeatureSummary}
            exhaustionLevel={exhaustionLevel}
            proficiencyBonus={proficiencyBonus}
            proficiencySummary={proficiencySummary}
            rulesEdition={rulesEdition}
            speed={speed}
            onOpenInventory={() => setActiveTab('inventory')}
            onCharacterUpdate={patchCharacter}
          />
        )}
        {activeTab === 'features' && (
          <CleanSheetFeaturesTab
            ac={ac}
            actionEconomyGroups={actionEconomyGroups}
            character={character}
            classFeatureSummary={classFeatureSummary}
            exhaustionLevel={exhaustionLevel}
            proficiencyBonus={proficiencyBonus}
            proficiencySummary={proficiencySummary}
            rulesEdition={rulesEdition}
            speed={speed}
            onOpenInventory={() => setActiveTab('inventory')}
            onCharacterUpdate={patchCharacter}
          />
        )}
        {activeTab === 'species' && <CleanSheetSpeciesTab character={character} rulesEdition={rulesEdition} />}
        {activeTab === 'feats' && <CleanSheetFeatsTab character={character} />}
        {activeTab === 'notes' && <CleanNotesTab character={character} onSaveCharacter={patchCharacter} />}
      </main>
    </div>
  );
}
