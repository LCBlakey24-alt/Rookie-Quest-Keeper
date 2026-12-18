import React, { useEffect, useMemo, useRef, useState } from 'react';
import { applyDamage, damageOutcomeMessage } from '@/data/damageTransitions';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  CHECKPOINT_VERSION,
  combatCheckpointKey,
  currentCombatAccount,
  readCombatCheckpoint,
  recoveredBaselines,
  scenarioFromCheckpoint,
} from './combat/combatCheckpoint';
import { newBattleId } from './combat/battleId';
import { toast } from 'sonner';
import {
  ArrowLeft, BookOpen, Check, ChevronDown, ChevronUp, Dices, Eye, EyeOff, Heart, Map as MapIcon, Package,
  Play, Plus, RotateCcw, Shield, SkipForward, Skull, Swords, Trash2,
} from 'lucide-react';
import apiClient from '@/lib/apiClient';
import { getAuthToken } from '@/lib/auth';
import NPCCombatRecruiter from '@/components/NPCCombatRecruiter';
import QuickBestiaryCombatPicker from '@/components/gm/QuickBestiaryCombatPicker';
import MapCanvas from '@/components/MapBuilder/MapCanvas';
import TargetedAttackPanel from '@/components/gm/TargetedAttackPanel';
import NpcCompactStatBlock from '@/components/gm/NpcCompactStatBlock';
import CombatReference from './combat/CombatReference';
import CombatEndNotice from './combat/CombatEndNotice';
import { combatantDefences, hasStatBlock, statBlockRecord } from './combat/combatantReference';
import { applyDeathSaveResult, resolveDeathSaveRoll } from '@/data/combatRollRules';
import { getInitiativeModifier, rollInitiative } from '@/data/initiativeRules';
import { isPlayerVisibleCombatToken } from '@/data/playerDisplayCombatTokens';
import { createGenericCombatMap, GENERIC_COMBAT_TERRAINS, normaliseCombatTerrain } from '@/data/genericCombatTerrain';
import { combatantSide, startingSquares } from '@/data/encounterPlacement';
import { createDisplayState, publishCampaignDisplayState, publishDisplayState } from '@/lib/liveDisplayBus';
import { campaignCreationRoute } from '@/components/gm/dashboard/campaignModeNavigation';
import {
  combatStateSnapshot,
  queueOfflineCombatClose,
  queueOfflineCombatEnd,
} from '@/offline/offlineCombatSyncQueue';

const rq = {
  bg: 'var(--rq-bg-main)', panel: 'var(--rq-bg-panel)', card: 'var(--rq-card)',
  pink: 'var(--rq-accent-primary)', blue: 'var(--rq-secondary)', red: 'var(--rq-accent-primary)',
  text: 'var(--rq-text-primary)', soft: 'var(--rq-text-primary)', muted: 'var(--rq-text-primary)', line: 'var(--rq-border-default)',
  green: 'var(--rq-secondary)', amber: 'var(--rq-accent-primary)', danger: 'var(--rq-accent-primary)',
};

const CONDITIONS = [
  ['blinded', 'Blind'], ['charmed', 'Charm'], ['frightened', 'Fear'], ['grappled', 'Grap'],
  ['incapacitated', 'Incap'], ['invisible', 'Invis'], ['paralyzed', 'Para'], ['poisoned', 'Pois'],
  ['prone', 'Prone'], ['restrained', 'Rest'], ['stunned', 'Stun'], ['unconscious', 'Uncon'],
  ['concentrating', 'Conc'], ['hasted', 'Haste'], ['raging', 'Rage'], ['hexed', 'Hex'],
];

const numberOr = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const safeArray = value => Array.isArray(value) ? value : [];

function newLootOperationId() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return `combat-loot-${crypto.randomUUID()}`;
  } catch { /* fall back below */ }
  return `combat-loot-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function ensureLootOperation(item = {}) {
  return {
    ...item,
    offlineOperationId: item.offlineOperationId || newLootOperationId(),
  };
}

function inventoryPayload(item = {}, round = 1) {
  return {
    name: item.name || 'Combat loot',
    quantity: Math.max(1, numberOr(item.quantity, 1)),
    item_type: item.item_type || item.type || 'misc',
    description: item.description || (item.source ? `Looted from ${item.source}` : ''),
    value: item.value || '',
    weight: Math.max(0, numberOr(item.weight, 0)),
    is_magical: Boolean(item.is_magical),
    attunement_required: Boolean(item.attunement_required || item.requires_attunement),
    attuned_to: item.attuned_to || '',
    notes: item.notes || `Combat loot · Round ${round}`,
    image_url: item.image_url || '',
    attack_bonus: numberOr(item.attack_bonus, 0),
    ac_bonus: numberOr(item.ac_bonus, 0),
    damage_dice: item.damage_dice || '',
    damage_type: item.damage_type || '',
    properties: safeArray(item.properties),
    equip_slot: item.equip_slot || '',
  };
}

// A fight returns to where it was started: Live Play, or the Creation
// Mode encounter tools (not the mode chooser, which costs an extra click).
export function endOfCombatRoute(source, campaignId) {
  return source === 'live-play' ? `/gm-screen/${campaignId}` : campaignCreationRoute(campaignId, 'combat');
}

function initialiseCombatant(source, index) {
  const maxHp = Math.max(1, numberOr(source.maxHp ?? source.max_hp ?? source.hit_points ?? source.hp, 10));
  const hp = Math.max(0, Math.min(maxHp, numberOr(source.hp ?? source.current_hit_points, maxHp)));
  const initiativeMod = getInitiativeModifier(source);
  const total = source.initiative;
  const hasTotal = total != null && String(total).trim() !== '' && Number.isFinite(Number(total));
  const savedRoll = Number(source.initiativeRoll);
  const hasRoll = Number.isInteger(savedRoll) && savedRoll >= 1 && savedRoll <= 20;
  // A linked player without a result can submit, enter a physical total, or
  // ask the GM to roll. Only explicit rerolls may generate a player result.
  const rollNow = !hasTotal && !hasRoll && (source.type !== 'player' || source.initiativeSource === 'rook');
  const initiativeRoll = hasRoll ? savedRoll : rollNow ? rollInitiative(initiativeMod).natural : null;
  const initiative = hasTotal ? Number(total) : initiativeRoll == null ? null : initiativeRoll + initiativeMod;
  return {
    ...source,
    id: source.id || `combatant-${Date.now()}-${index}`,
    name: source.name || `Combatant ${index + 1}`,
    type: source.type || 'enemy',
    hp,
    maxHp,
    tempHp: Math.max(0, numberOr(source.tempHp ?? source.temporary_hit_points ?? source.temp_hp, 0)),
    ac: numberOr(source.ac ?? source.armor_class, 10),
    initiativeRoll,
    initiativeMod,
    initiative,
    initiativeSource: rollNow ? 'rook' : source.initiativeSource,
    conditions: safeArray(source.conditions),
    deathSaves: source.deathSaves || {
      successes: numberOr(source.death_saves_successes, 0),
      failures: numberOr(source.death_saves_failures, 0),
    },
    concentrating_on: source.concentrating_on || source.concentration || '',
  };
}

const initiativeOrder = (a, b) => a.initiative === b.initiative ? 0 : (b.initiative ?? -Infinity) - (a.initiative ?? -Infinity);
const enteringInitiative = rows => rows.some(row => row.initiative == null);

function InitiativeInput({ combatant, onCommit, label }) {
  const total = combatant.initiative ?? '';
  return <input key={total} type="number" step="1" defaultValue={total} placeholder="—" aria-label={label}
    onBlur={event => {
      const field = event.currentTarget;
      if (!field.value || !Number.isSafeInteger(field.valueAsNumber)) {
        if (field.value || field.validity.badInput) toast.error('Enter a whole-number initiative total');
        field.value = String(total);
      } else if (field.valueAsNumber !== total) onCommit(field.valueAsNumber);
    }}
    onKeyDown={event => {
      if (event.key === 'Escape') event.currentTarget.value = String(total);
      if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur();
    }} />;
}

function statusFor(combatant) {
  if (!combatant) return '';
  if (combatant.type === 'player' && combatant.deathSaves?.failures >= 3) return 'Dead';
  if (combatant.hp <= 0 && combatant.type === 'player' && combatant.deathSaves?.successes >= 3) return 'Stable';
  if (combatant.hp <= 0) return combatant.type === 'player' ? 'Dying' : 'Down';
  const pct = combatant.hp / combatant.maxHp;
  if (pct <= 0.25) return 'Critical';
  if (pct <= 0.5) return 'Bloodied';
  return '';
}

function combatantForDisplay(combatant) {
  return {
    id: combatant.id,
    name: combatant.name,
    type: combatant.type,
    // Never publish monster/NPC HP, AC, or private conditions to player displays.
    ...(combatant.type === 'player' ? {
      hp: combatant.hp, current_hp: combatant.hp, maxHp: combatant.maxHp, max_hp: combatant.maxHp,
    } : {}),
    initiative: combatant.initiative,
    ...(combatant.initiative == null ? { initiativeLabel: '—' } : {}),
    image_url: combatant.image_url || combatant.portrait_url || combatant.token_url || '',
    subtitle: combatant.role || combatant.occupation || (combatant.type === 'npc' ? 'NPC' : combatant.type === 'player' ? 'Player' : 'Enemy'),
  };
}

// A token's square as a percentage of the map, measured to the square's
// centre, which is how the player display places its pins. Combatants with
// no square on the map are left unpositioned (shown beside the map).
export function withDisplayPosition(mapTokens, cols, rows) {
  const squares = Object.fromEntries(safeArray(mapTokens).map(token => [String(token.id), token]));
  return item => {
    const square = Object.prototype.hasOwnProperty.call(squares, String(item.id)) ? squares[String(item.id)] : null;
    const col = Number(square?.x);
    const row = Number(square?.y);
    if (!square || !Number.isFinite(col) || !Number.isFinite(row) || !cols || !rows) return item;
    const percent = (value, size) => Math.round(Math.max(0, Math.min(100, ((value + 0.5) / size) * 100)) * 100) / 100;
    return { ...item, x: percent(col, cols), y: percent(row, rows) };
  };
}

// Do not turn an incomplete original HP baseline into zero via normalisation.
// New encounters persist all of these values via combatStateSnapshot.
function hasSafeCombatBaseline(state) {
  return Boolean(state && typeof state === 'object'
    && Number.isFinite(Number(state.current_hit_points))
    && Number.isFinite(Number(state.temporary_hit_points))
    && Array.isArray(state.conditions)
    && Number.isFinite(Number(state.death_saves_successes))
    && Number.isFinite(Number(state.death_saves_failures)));
}

// Keep an independent, serialisable encounter-start roster. The active
// combatants change as damage, conditions and initiative are applied.
function snapshotStartingCombatants(combatants = []) {
  return combatants.map(item => ({
    ...item,
    conditions: [...safeArray(item.conditions)],
    deathSaves: item.deathSaves && typeof item.deathSaves === 'object'
      ? { ...item.deathSaves } : item.deathSaves,
  }));
}

function playerBaseStates(combatants = []) {
  return combatants.reduce((result, combatant) => {
    if (combatant?.type === 'player' && combatant.character_id) {
      result[String(combatant.character_id)] = combatStateSnapshot(combatant);
    }
    return result;
  }, {});
}

export default function CombatPageTable() {
  const { campaignId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const routerScenario = location.state?.scenario;

  // No checkpoint contents are returned until a JWT-derived account matches.
  // Legacy saves are blocked until the server proves this account is the GM.
  const [authRevision, setAuthRevision] = useState(0);
  const [legacyProof, setLegacyProof] = useState(null);
  const [legacyCheck, setLegacyCheck] = useState(null);
  const [checkpointConflict, setCheckpointConflict] = useState(false);
  // The exact stored bytes this screen is showing a decision about, so a
  // discard can refuse if another tab has changed them in the meantime.
  const discardGuardRef = useRef(null);
  // One ending at a time. Two quick taps on End Combat queued the offline
  // ending twice, which means two sets of character HP operations and two
  // loot writes to reconcile on the way back online.
  const endingRef = useRef(false);
  const endButtonRef = useRef(null);
  const [endError, setEndError] = useState('');
  const accountId = currentCombatAccount();
  const legacyOwnerVerified = Boolean(legacyProof
    && legacyProof.campaignId === campaignId
    && legacyProof.accountId === accountId
    && legacyProof.token === getAuthToken());
  const recovery = useMemo(
    () => readCombatCheckpoint(campaignId, undefined, { accountId, legacyOwnerVerified }),
    [campaignId, accountId, legacyOwnerVerified, authRevision],
  );
  const savedScenarioId = recovery.status === 'ok' ? recovery.checkpoint.scenarioId : '';
  const sameSavedEncounter = Boolean(routerScenario && savedScenarioId
    && savedScenarioId === String(routerScenario.id || routerScenario.name));
  const fromRecovery = recovery.status === 'ok' && (!routerScenario || sameSavedEncounter);
  const recoveredScenario = useMemo(
    () => (fromRecovery ? scenarioFromCheckpoint(recovery.checkpoint) : null),
    [fromRecovery, recovery],
  );
  const scenario = fromRecovery ? recoveredScenario
    : (routerScenario && recovery.status === 'none' && accountId ? routerScenario : null);
  const campaignName = location.state?.campaignName || recovery.checkpoint?.campaignName || 'Campaign';
  const source = location.state?.source || recovery.checkpoint?.source || 'campaign-prep';
  const combatKey = combatCheckpointKey(campaignId);

  const [combatants, setCombatants] = useState([]);
  const [currentTurn, setCurrentTurn] = useState(0);
  const [round, setRound] = useState(1);
  const [expandedId, setExpandedId] = useState('');
  const [hpAmounts, setHpAmounts] = useState({});
  const [hideMonsterHp, setHideMonsterHp] = useState(false);
  const [attackingId, setAttackingId] = useState('');
  // A battle opens with the actual map and GM tracker together. Dedicated
  // tracker/map tabs remain available for small screens and focused use.
  const [view, setView] = useState('battle');
  const [maps, setMaps] = useState([]);
  const [mapsLoaded, setMapsLoaded] = useState(false);
  const [selectedMapId, setSelectedMapId] = useState('');
  const [mapOverrideGeneric, setMapOverrideGeneric] = useState(false);
  const [terrainType, setTerrainType] = useState('stone');
  const [showBattleGrid, setShowBattleGrid] = useState(true);
  const [mapTokens, setMapTokens] = useState([]);
  const [measuring, setMeasuring] = useState(false);
  const [mapZoom, setMapZoom] = useState(1);
  const [collectedLoot, setCollectedLoot] = useState([]);
  const [initialised, setInitialised] = useState(false);
  const [combatBanner, setCombatBanner] = useState(null);
  const bannerTimerRef = useRef(null);
  const battleStartTimeRef = useRef(0);
  const battleIdRef = useRef('');
  const [initiativeUnavailable, setInitiativeUnavailable] = useState(false);
  const initialPlayerStatesRef = useRef({});
  const startingCombatantsRef = useRef(null);
  const checkpointRawRef = useRef(null);

  useEffect(() => () => {
    if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
  }, []);

  useEffect(() => {
    const onScopeChanged = () => {
      setInitialised(false);
      setEndError('');
      setLegacyProof(null);
      setLegacyCheck(null);
      setCheckpointConflict(false);
      startingCombatantsRef.current = null;
      checkpointRawRef.current = null;
      setAuthRevision(revision => revision + 1);
    };
    const onStorage = event => {
      if (event.key === combatKey) {
        // Another tab has written the same campaign key. Never overwrite it.
        setCheckpointConflict(true);
      } else if (event.key === 'dm_token' || event.key === 'token' || event.key === 'auth_token') {
        onScopeChanged();
      }
    };
    window.addEventListener('rqk:auth-scope-changed', onScopeChanged);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('rqk:auth-scope-changed', onScopeChanged);
      window.removeEventListener('storage', onStorage);
    };
  }, [combatKey]);

  useEffect(() => {
    if (recovery.status !== 'legacy-unverified' || !accountId) return undefined;
    const token = getAuthToken();
    if (!token) return undefined;
    const key = `${campaignId}:${accountId}:${token}`;
    if (legacyCheck?.key === key) return undefined;
    setLegacyCheck({ key, status: 'checking' });
    let cancelled = false;
    (async () => {
      try {
        // Both checks MUST come from the authenticated backend, not the
        // offline API cache or the untrusted username storage entry.
        const me = await apiClient.get('/auth/me');
        if (me.rqkOffline || me.data?.offline || String(me.data?.username || '').toLowerCase() !== accountId) {
          throw new Error('Account could not be verified online');
        }
        const campaign = await apiClient.get(`/campaigns/${campaignId}`);
        if (campaign.rqkOffline || String(campaign.data?.id || '') !== String(campaignId)
          || String(campaign.data?.dm_user_id || '').toLowerCase() !== accountId) {
          throw new Error('Campaign ownership could not be verified online');
        }
        if (!cancelled && token === getAuthToken() && accountId === currentCombatAccount()) {
          setLegacyProof({ campaignId, accountId, token });
        }
      } catch {
        if (!cancelled) setLegacyCheck({ key, status: 'blocked' });
      }
    })();
    return () => { cancelled = true; };
  }, [recovery.status, campaignId, accountId]);

  useEffect(() => {
    if (!scenario) {
      if (!routerScenario && recovery.status === 'none') {
        toast.error('No combat encounter found');
        navigate(`/campaign/${campaignId}`, { replace: true });
      }
      return;
    }
    if (currentCombatAccount() !== accountId || checkpointConflict) return;

    let restored = null;
    if (fromRecovery) {
      // Preserve the original current HP and independent pre-combat baseline.
      restored = {
        ...recovery.checkpoint,
        combatants: recovery.checkpoint.combatants.map(initialiseCombatant),
      };
      try { checkpointRawRef.current = localStorage.getItem(combatKey); }
      catch { checkpointRawRef.current = null; }
    } else {
      checkpointRawRef.current = null;
    }

    setEndError('');
    battleIdRef.current = restored?.battleId || newBattleId();
    const scenarioStart = safeArray(scenario.combatants).map(initialiseCombatant);
    const scenarioBaseStates = playerBaseStates(scenarioStart);

    if (restored?.combatants?.length) {
      battleStartTimeRef.current = 0;
      // On a launch, scenarioBaseStates are the prepared pre-combat values and
      // a sound fallback. On a recovery the "scenario" IS the current, damaged
      // roster, so falling back to it would record a wound as the baseline.
      // Leave it absent instead; endCombatOffline already refuses to sync a
      // fight whose baseline it does not have.
      initialPlayerStatesRef.current = fromRecovery
        ? recoveredBaselines(recovery.checkpoint)
        : scenarioBaseStates;
      // Old checkpoints never stored the original roster. Never silently
      // reset a wounded snapshot as though it were the encounter start.
      startingCombatantsRef.current = recovery.checkpoint.startingCombatants
        ? snapshotStartingCombatants(recovery.checkpoint.startingCombatants) : null;
      setCombatants(restored.combatants);
      setCollectedLoot(safeArray(restored.collectedLoot).map(ensureLootOperation));
      setCurrentTurn(Math.max(0, Math.min(restored.currentTurn || 0, restored.combatants.length - 1)));
      setRound(Math.max(1, restored.round || 1));
      setSelectedMapId(restored.selectedMapId || '');
      setMapOverrideGeneric(restored.map_override_generic === true);
      setTerrainType(normaliseCombatTerrain(restored.terrain_type || scenario.terrain_type));
      setShowBattleGrid(restored.show_grid !== false);
      setMapTokens(safeArray(restored.mapTokens));
      setExpandedId(restored.combatants[Math.max(0, Math.min(restored.currentTurn || 0, restored.combatants.length - 1))]?.id || '');
    } else {
      battleStartTimeRef.current = Date.now();
      // Honour the prepared battlefield ONCE. Async map-list refreshes must
      // not override the GM's deliberate selection of generic terrain.
      const preparedMapId = scenario.battlefield_mode === 'generic' || scenario.battlefield_mode === 'none'
        ? '' : String(scenario.map_id || scenario.mapId || '');
      setSelectedMapId(preparedMapId);
      setMapOverrideGeneric(scenario.battlefield_mode === 'generic' || scenario.battlefield_mode === 'none');
      setTerrainType(normaliseCombatTerrain(scenario.terrain_type));
      setShowBattleGrid(scenario.show_grid !== false);
      const loaded = scenarioStart.sort(initiativeOrder);
      initialPlayerStatesRef.current = playerBaseStates(loaded);
      startingCombatantsRef.current = snapshotStartingCombatants(loaded);
      setCombatants(loaded);
      setCollectedLoot([]);
      setExpandedId(loaded[0]?.id || '');
      if (enteringInitiative(loaded)) toast.info('Waiting for player initiative. Enter totals or roll in Initiative Setup.');
    }
    setInitialised(true);
  }, [campaignId, combatKey, navigate, scenario, source, fromRecovery, recovery, accountId, checkpointConflict, routerScenario]);

  useEffect(() => {
    let cancelled = false;
    setMaps([]);
    setMapsLoaded(false);
    if (!campaignId || !scenario || !accountId) return undefined;
    apiClient.get(`/campaigns/${campaignId}/maps`)
      .then(response => {
        if (!cancelled) {
          setMaps(safeArray(response.data));
          setMapsLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMaps([]);
          setMapsLoaded(true);
        }
      });
    return () => { cancelled = true; };
  }, [campaignId, scenario, accountId]);

  useEffect(() => {
    if (!initialised || !scenario || !accountId || checkpointConflict) return;
    if (currentCombatAccount() !== accountId) return;
    try {
      const previousRaw = localStorage.getItem(combatKey);
      const current = readCombatCheckpoint(campaignId, localStorage, { accountId, legacyOwnerVerified });
      if (previousRaw !== checkpointRawRef.current
        || (current.status !== 'none' && current.status !== 'ok')
        || (current.status === 'ok' && current.checkpoint.scenarioId !== String(scenario.id || scenario.name))) {
        setCheckpointConflict(true);
        toast.error('Combat changed in another tab or account. This copy will not overwrite it.');
        return;
      }
      const nextRaw = JSON.stringify({
        version: CHECKPOINT_VERSION,
        ownerId: accountId,
        campaignId,
        source,
        campaignName,
        battleId: battleIdRef.current,
        scenarioId: scenario.id || scenario.name,
        scenarioName: scenario.name,
        combatants,
        startingCombatants: startingCombatantsRef.current,
        currentTurn,
        round,
        selectedMapId,
        map_override_generic: mapOverrideGeneric,
        terrain_type: terrainType,
        show_grid: showBattleGrid,
        mapTokens,
        collectedLoot,
        initialPlayerStates: initialPlayerStatesRef.current,
        savedAt: Date.now(),
      });
      localStorage.setItem(combatKey, nextRaw);
      checkpointRawRef.current = nextRaw;
    } catch { /* local checkpoint is best effort */ }
  }, [campaignId, campaignName, collectedLoot, combatKey, combatants, currentTurn, initialised, mapTokens, round, scenario, selectedMapId, mapOverrideGeneric, terrainType, showBattleGrid, source, accountId, legacyOwnerVerified, checkpointConflict]);

  const pendingCount = combatants.filter(row => row.initiative == null).length;
  const active = combatants[currentTurn] || null;
  const selectedMap = useMemo(() => maps.find(item => String(item.id) === String(selectedMapId)) || null, [maps, selectedMapId]);
  const encounterHasImage = Boolean(scenario?.map_url
    && scenario.battlefield_mode !== 'generic' && scenario.battlefield_mode !== 'none');
  const showEncounterImage = !mapOverrideGeneric && !selectedMap && !selectedMapId && encounterHasImage;
  const displayedMap = useMemo(
    () => selectedMap || createGenericCombatMap(terrainType, scenario?.grid_cols, scenario?.grid_rows),
    [selectedMap, terrainType, scenario?.grid_cols, scenario?.grid_rows],
  );

  useEffect(() => {
    // Wait for checkpoint restoration and map-list resolution before placing
    // tokens. An empty initial render must never erase saved token cells.
    if (!initialised || !mapsLoaded || !combatants.length || mapTokens.length) return;
    const savedTokens = safeArray(displayedMap.tokens);
    const cols = Number(displayedMap.width) || 30;
    const rows = Number(displayedMap.height) || 20;
    // Where each combatant starts: the encounter's own placements first,
    // then tokens saved on the battle map, then a default square per side.
    const mapPlacements = savedTokens
      .filter(token => Number.isInteger(token?.x) && Number.isInteger(token?.y))
      .map(token => ({ id: token.id, col: token.x, row: token.y }));
    const encounterIds = new Set(safeArray(scenario?.placements).map(item => String(item.id)));
    const squares = startingSquares(combatants, [
      ...safeArray(scenario?.placements),
      ...mapPlacements.filter(item => !encounterIds.has(String(item.id))),
    ], cols, rows);
    setMapTokens(combatants.map((combatant) => {
      const saved = savedTokens.find(token => token.id === combatant.id);
      const side = combatantSide(combatant);
      return {
        ...saved,
        id: combatant.id,
        name: combatant.name,
        x: squares[combatant.id].col,
        y: squares[combatant.id].row,
        isEnemy: side === 'enemy',
        isAlly: side === 'ally',
        speed: combatant.speed ?? saved?.speed,
      };
    }));
  }, [combatants, mapTokens.length, displayedMap, initialised, mapsLoaded, scenario?.placements]);

  useEffect(() => {
    if (!initialised || !scenario || !campaignId) return undefined;
    // While the linked map is still loading, the GM sees a stand-in floor.
    // Do not flash that stand-in on the players' screen first.
    if (selectedMapId && !selectedMap && !mapsLoaded) return undefined;
    const timer = window.setTimeout(() => {
      const gridCols = Number(displayedMap.width) || 30;
      const gridRows = Number(displayedMap.height) || 20;
      const placed = withDisplayPosition(mapTokens, gridCols, gridRows);
      const players = combatants.filter(item => item.type === 'player').map(item => placed(combatantForDisplay(item)));
      // Filter the original combatant before creating the public projection.
      // combatantForDisplay deliberately drops GM-only fields, including the
      // visibility flags that the server sanitizer relies on. Mapping first
      // therefore turned a hidden creature into an apparently public token.
      const visibleCreatures = combatants
        .filter(item => item.type !== 'player' && isPlayerVisibleCombatToken(item))
        .map(item => placed(combatantForDisplay(item)));
      const activeId = [...players, ...visibleCreatures].some(item => item.id === active?.id) ? active.id : '';
      const mapUrl = selectedMap?.map_url || selectedMap?.background_url || selectedMap?.backgroundImage || selectedMap?.background_image
        || (showEncounterImage ? scenario.map_url : '') || '';
      // With no picture, the players see the same generic terrain as the GM.
      const terrain = mapUrl || selectedMap ? '' : terrainType;
      publishCampaignDisplayState(campaignId, createDisplayState('combat', {
        combat_id: battleIdRef.current,
        title: scenario.name || 'Combat',
        round,
        active_id: activeId,
        battle_started_at: battleStartTimeRef.current,
        party: players,
        tokens: visibleCreatures,
        map_url: mapUrl,
        terrain_type: terrain || undefined,
        // A map painted in the Map Builder has no picture. Send its floor
        // names only; the server drops walls, doors, objects and anything else.
        terrain_grid: selectedMap && !mapUrl && Array.isArray(selectedMap.terrain)
          ? selectedMap.terrain : undefined,
        grid_cols: gridCols,
        grid_rows: gridRows,
        feet_per_square: Number(displayedMap.feet_per_square || scenario.feet_per_square) || 5,
        banner: combatBanner || undefined,
      })).catch(() => {});
    }, 120);
    return () => window.clearTimeout(timer);
  }, [active, campaignId, combatBanner, combatants, displayedMap, initialised, mapTokens, mapsLoaded, round, scenario, selectedMap, selectedMapId, showEncounterImage, terrainType]);

  useEffect(() => {
    if (!initialised || !scenario || !campaignId) return undefined;
    let cancelled = false;

    const syncPlayerInitiative = async () => {
      try {
        const response = await apiClient.get(`/campaigns/${campaignId}/combat-initiative/submissions`);
        if (cancelled) return;
        if (response.data?.combat_id !== battleIdRef.current || !Array.isArray(response.data?.submissions)) {
          setInitiativeUnavailable(true);
          return;
        }
        setInitiativeUnavailable(false);
        const rows = response.data.submissions;
        if (!rows.length) return;

        const byCharacter = new Map(rows.filter(row => row?.character_id).map(row => [row.character_id, row]));
        const activeId = combatants[currentTurn]?.id || '';
        const announced = [];
        let changed = false;

        const updated = combatants.map(combatant => {
          if (combatant.type !== 'player') return combatant;
          const characterId = combatant.character_id || combatant.id;
          const submission = byCharacter.get(characterId);
          if (!submission) return combatant;

          const initiative = submission.initiative;
          if (!Number.isInteger(initiative) || initiative < -20 || initiative > 100) return combatant;
          const signature = `${initiative}:${submission.updated_at || ''}`;
          // Remember the accepted revision in the GM checkpoint. A poll or
          // reload must never reapply the same submission over a GM edit.
          if (combatant.acceptedSubmission === signature) return combatant;
          announced.push(submission);
          changed = true;
          return { ...combatant, initiative, initiativeRoll: null, initiativeSource: 'player', acceptedSubmission: signature };
        });

        if (changed) {
          updated.sort(initiativeOrder);
          setCombatants(updated);
          if (round === 1 && currentTurn === 0 && enteringInitiative(combatants)) setCurrentTurn(0);
          else if (activeId) setCurrentTurn(Math.max(0, updated.findIndex(item => item.id === activeId)));
        }

        announced.forEach(submission => {
          toast.success(`${submission.character_name || 'Player'} submitted initiative ${submission.initiative}`);
        });
      } catch {
        if (!cancelled) setInitiativeUnavailable(true);
      }
    };

    if (!combatants.some(row => row.type === 'player')) return undefined;
    syncPlayerInitiative();
    const interval = window.setInterval(syncPlayerInitiative, 2200);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [campaignId, combatants, currentTurn, initialised, round, scenario]);

  const focusCombatant = (id) => {
    setExpandedId(id);
    window.requestAnimationFrame(() => {
      document.getElementById(`combatant-${id}`)?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    });
  };

  const nextTurn = () => {
    if (!combatants.length) return;
    const nextIndex = currentTurn >= combatants.length - 1 ? 0 : currentTurn + 1;
    if (nextIndex === 0) setRound(value => value + 1);
    setCurrentTurn(nextIndex);
    focusCombatant(combatants[nextIndex]?.id);
  };

  const applyHpChange = (id, change) => {
    setCombatants(previous => previous.map(combatant => {
      if (combatant.id !== id) return combatant;
      const damage = change < 0 ? Math.abs(change) : 0;
      let nextHp = combatant.hp;
      let nextTemp = combatant.tempHp || 0;

      if (damage > 0) {
        // Shared rules (data/damageTransitions.js): dropping to 0 ends
        // concentration instead of asking for a save, and damage at 0 is
        // a failed death save. The GM can still adjust saves by hand.
        const conditions = safeArray(combatant.conditions);
        const concentrating = Boolean(combatant.concentrating_on || conditions.includes('concentrating'));
        const saves = combatant.deathSaves || { successes: 0, failures: 0 };
        const outcome = applyDamage({
          currentHp: combatant.hp,
          tempHp: nextTemp,
          maxHp: combatant.maxHp,
          amount: damage,
          successes: saves.successes,
          failures: saves.failures,
          concentrating,
        });
        if (outcome.concentrationCheckDc) toast.warning(`${combatant.name}: concentration check DC ${outcome.concentrationCheckDc}`);
        const outcomeLine = damageOutcomeMessage(combatant.name, outcome);
        if (outcomeLine) toast.warning(outcomeLine);
        return {
          ...combatant,
          hp: outcome.currentHp,
          tempHp: outcome.tempHp,
          deathSaves: { successes: outcome.successes, failures: outcome.failures },
          ...(outcome.endsConcentration ? {
            concentrating_on: null,
            conditions: conditions.filter((condition) => condition !== 'concentrating'),
          } : {}),
        };
      }
      if (change > 0) nextHp = Math.min(combatant.maxHp, nextHp + change);

      const wasDown = combatant.hp <= 0;
      const nowDown = nextHp <= 0;
      if (wasDown && !nowDown) toast.success(`${combatant.name} is back up`);

      return {
        ...combatant,
        hp: nextHp,
        tempHp: nextTemp,
        deathSaves: wasDown !== nowDown ? { successes: 0, failures: 0 } : combatant.deathSaves,
      };
    }));
  };

  const setTempHp = (id, value) => setCombatants(previous => previous.map(combatant => combatant.id === id
    ? { ...combatant, tempHp: Math.max(0, numberOr(value, 0)) }
    : combatant));

  const toggleCondition = (id, condition) => setCombatants(previous => previous.map(combatant => {
    if (combatant.id !== id) return combatant;
    const conditions = safeArray(combatant.conditions);
    return { ...combatant, conditions: conditions.includes(condition) ? conditions.filter(item => item !== condition) : [...conditions, condition] };
  }));

  const rollDeathSave = (id) => {
    const result = resolveDeathSaveRoll();
    setCombatants(previous => previous.map(combatant => {
      if (combatant.id !== id) return combatant;
      const applied = applyDeathSaveResult(
        combatant.deathSaves || { successes: 0, failures: 0 },
        result,
      );
      if (result.revive) {
        toast.success(`${combatant.name}: natural 20 — back with 1 HP`);
        return { ...combatant, hp: applied.hp, deathSaves: applied.deathSaves };
      }
      const tone = result.successesDelta > 0 ? 'success' : 'error';
      toast[tone](`${combatant.name}: ${result.natural} · ${applied.deathSaves.successes} success / ${applied.deathSaves.failures} fail`);
      return { ...combatant, deathSaves: applied.deathSaves };
    }));
  };

  const updateInitiative = (id, value) => {
    const activeId = active?.id;
    const updated = combatants.map(combatant => combatant.id === id ? { ...combatant, initiative: value, initiativeRoll: null, initiativeSource: 'gm' } : combatant)
      .sort(initiativeOrder);
    setCombatants(updated);
    if (round === 1 && currentTurn === 0 && enteringInitiative(combatants)) setCurrentTurn(0);
    else if (activeId) setCurrentTurn(Math.max(0, updated.findIndex(item => item.id === activeId)));
  };

  const rerollInitiative = id => {
    const activeId = active?.id;
    const updated = combatants.map(combatant => {
      if (id && combatant.id !== id) return combatant;
      const rolled = rollInitiative(combatant.initiativeMod);
      return { ...combatant, initiativeRoll: rolled.natural, initiative: rolled.total, initiativeSource: 'rook' };
    }).sort(initiativeOrder);
    setCombatants(updated);
    if (id && activeId && !(round === 1 && currentTurn === 0 && enteringInitiative(combatants))) setCurrentTurn(Math.max(0, updated.findIndex(item => item.id === activeId)));
    else {
      setCurrentTurn(0);
      setExpandedId(updated[0]?.id || '');
    }
  };

  const moveInOrder = (id, direction) => {
    const activeId = active?.id;
    const index = combatants.findIndex(item => item.id === id);
    const target = direction === 'up' ? index - 1 : index + 1;
    if (index < 0 || target < 0 || target >= combatants.length) return;
    const updated = [...combatants];
    [updated[index], updated[target]] = [updated[target], updated[index]];
    setCombatants(updated);
    if (activeId) setCurrentTurn(Math.max(0, updated.findIndex(item => item.id === activeId)));
  };

  const removeCombatant = (id) => {
    const index = combatants.findIndex(item => item.id === id);
    if (index < 0) return;
    const updated = combatants.filter(item => item.id !== id);
    setCombatants(updated);
    setCurrentTurn(turn => Math.max(0, Math.min(turn - (index < turn ? 1 : 0), Math.max(0, updated.length - 1))));
    setExpandedId(previous => previous === id ? (updated[0]?.id || '') : previous);
    setAttackingId(previous => previous === id ? '' : previous);
  };

  const addCombatant = (incoming) => {
    const prepared = initialiseCombatant(incoming, combatants.length);
    const activeId = active?.id;
    const updated = [...combatants, prepared].sort(initiativeOrder);
    setCombatants(updated);
    if (activeId) setCurrentTurn(Math.max(0, updated.findIndex(item => item.id === activeId)));
    setExpandedId(prepared.id);
    toast.success(`${prepared.name} joined combat`);
  };

  const announceCombat = event => {
    if (!event?.text) return;
    if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    setCombatBanner({
      id: `combat-${Date.now()}`,
      eyebrow: 'Combat',
      text: event.text,
      subtitle: event.subtitle || '',
      tone: event.tone || 'neutral',
    });
    bannerTimerRef.current = window.setTimeout(() => setCombatBanner(null), 6500);
  };

  const collectLoot = (combatant) => {
    const items = safeArray(combatant.loot).map(item => ensureLootOperation({ ...item, source: combatant.name }));
    if (!items.length) return;
    setCollectedLoot(previous => [...previous, ...items]);
    setCombatants(previous => previous.map(item => item.id === combatant.id ? { ...item, lootCollected: true } : item));
    toast.success(`${items.length} loot item${items.length === 1 ? '' : 's'} collected`);
  };

  const saveLoot = async (options = {}) => {
    const throwOnError = Boolean(options?.throwOnError);
    const pending = collectedLoot.map(ensureLootOperation);
    let savedCount = 0;
    try {
      for (const item of pending) {
        await apiClient.post(`/campaigns/${campaignId}/inventory/offline-sync`, {
          operation_id: item.offlineOperationId,
          item: inventoryPayload(item, round),
        });
        savedCount += 1;
      }
      if (!throwOnError) toast.success('Loot added to party inventory');
      setCollectedLoot([]);
      return true;
    } catch (error) {
      setCollectedLoot(pending.slice(savedCount));
      const message = savedCount > 0
        ? `${savedCount} loot item${savedCount === 1 ? '' : 's'} saved; ${pending.length - savedCount} still waiting`
        : 'Could not add loot to party inventory';
      if (throwOnError) throw new Error(message, { cause: error });
      toast.error(message);
      return false;
    }
  };

  const syncPlayerState = async () => {
    const realCharacters = combatants.filter(item => item.type === 'player' && item.character_id);
    const legacyPlayers = combatants.filter(item => item.type === 'player' && !item.character_id && item.legacy_player_id);

    await Promise.all(realCharacters.map(async item => {
      const state = combatStateSnapshot(item);
      await apiClient.patch(`/characters/${item.character_id}`, state);
      initialPlayerStatesRef.current[String(item.character_id)] = state;
    }));

    await Promise.all(legacyPlayers.map(item => (
      apiClient.put(`/campaigns/${campaignId}/players/${item.legacy_player_id}`, { hp: item.hp })
    )));
  };

  const blankCombatDisplay = () => createDisplayState('blank', {
    title: 'Combat ended',
    subtitle: 'Waiting for the GM',
  });

  const isCurrentCheckpointSafe = () => {
    if (!initialised || checkpointConflict || currentCombatAccount() !== accountId) return false;
    try {
      const raw = localStorage.getItem(combatKey);
      return Boolean(raw && raw === checkpointRawRef.current
        && readCombatCheckpoint(campaignId, localStorage, { accountId }).status === 'ok');
    } catch { return false; }
  };

  const endCombatOffline = async () => {
    if (!isCurrentCheckpointSafe()) {
      throw new Error('Combat changed or its owner cannot be verified. No HP or loot has been synchronised.');
    }
    const realCharacters = combatants.filter(item => item.type === 'player' && item.character_id);
    const legacyPlayers = combatants.filter(item => item.type === 'player' && !item.character_id && item.legacy_player_id);

    if (legacyPlayers.length) {
      throw new Error('Reconnect before ending this fight: legacy roster HP cannot sync safely offline yet.');
    }

    const missingBase = realCharacters.filter(item => !hasSafeCombatBaseline(initialPlayerStatesRef.current[String(item.character_id)]));
    if (missingBase.length) {
      throw new Error('This restored fight is missing its safe pre-combat baseline. Reconnect once before ending it offline.');
    }

    if (!isCurrentCheckpointSafe()) throw new Error('Checkpoint changed before the offline save. Review this fight before retrying.');
    const safeLoot = collectedLoot.map(ensureLootOperation);
    const displayState = blankCombatDisplay();
    const queued = await queueOfflineCombatEnd({
      battleId: battleIdRef.current,
      campaignId,
      displayState,
      characters: realCharacters.map(item => ({
        characterId: item.character_id,
        characterName: item.name,
        baseState: initialPlayerStatesRef.current[String(item.character_id)],
        state: combatStateSnapshot(item),
      })),
      loot: safeLoot.map(item => ({
        operationId: item.offlineOperationId,
        itemName: item.name,
        item: inventoryPayload(item, round),
      })),
    });
    if (!queued) {
      throw new Error('Rookie could not store the offline combat ending safely. The fight has been kept open.');
    }

    if (!isCurrentCheckpointSafe()) {
      throw new Error('Another session changed the checkpoint while combat was ending. This tab has not deleted it.');
    }
    publishDisplayState(campaignId, displayState);
    try { localStorage.removeItem(combatKey); checkpointRawRef.current = null; } catch { /* ignore */ }
    const details = [];
    if (realCharacters.length) details.push(`${realCharacters.length} player state${realCharacters.length === 1 ? '' : 's'}`);
    if (safeLoot.length) details.push(`${safeLoot.length} loot item${safeLoot.length === 1 ? '' : 's'}`);
    toast.success(details.length
      ? `Combat ended offline · ${details.join(' + ')} queued for sync`
      : 'Combat ended offline · reconnect cleanup queued');
    navigate(endOfCombatRoute(source, campaignId), { replace: true });
    return true;
  };

  const endCombat = async () => {
    if (endingRef.current) return;
    if (!isCurrentCheckpointSafe()) {
      setEndError('Combat checkpoint changed or its owner is unverified. No HP updates were sent.');
      return;
    }
    if (!window.confirm('End this combat? Player combat state will be saved.')) return;
    endingRef.current = true;
    setEndError('');
    const battleId = battleIdRef.current;
    try {
      await runEndCombat();
    } catch (error) {
      if (currentCombatAccount() !== accountId || battleIdRef.current !== battleId) return;
      const detail = error?.response?.data?.detail;
      const message = typeof detail === 'string' ? detail : error?.message;
      setEndError(typeof message === 'string' && message.trim() ? message : 'Check your connection and review the fight before retrying.');
    } finally {
      // Released on every path that leaves the fight open, so a refused or
      // failed attempt can be retried. A successful end navigates away.
      endingRef.current = false;
    }
  };

  const runEndCombat = async () => {
    if (navigator.onLine === false) {
      await endCombatOffline();
      return;
    }

    await syncPlayerState();
    if (!isCurrentCheckpointSafe()) throw new Error('Checkpoint changed while HP was syncing. Combat has been preserved for review.');
    if (collectedLoot.length) await saveLoot({ throwOnError: true });

    const displayState = blankCombatDisplay();
    publishDisplayState(campaignId, displayState);
    let cleanupQueued = false;
    try {
      await Promise.all([
        apiClient.delete(`/campaigns/${campaignId}/combat-initiative/submissions`, { params: { combat_id: battleIdRef.current } }),
        apiClient.put(`/campaigns/${campaignId}/display-state`, displayState),
      ]);
    } catch {
      const queued = await queueOfflineCombatClose({ campaignId, displayState, battleId: battleIdRef.current });
      if (!queued) throw new Error('Player state saved, but Rookie could not queue the remaining combat cleanup.');
      cleanupQueued = true;
    }

    if (!isCurrentCheckpointSafe()) throw new Error('Combat checkpoint changed during ending; it has not been deleted.');
    try { localStorage.removeItem(combatKey); checkpointRawRef.current = null; } catch { /* ignore */ }
    toast.success(cleanupQueued
      ? 'Combat ended and player state saved · display cleanup will retry automatically'
      : 'Combat ended and player state saved');
    navigate(endOfCombatRoute(source, campaignId), { replace: true });
  };

  const resetCheckpoint = () => {
    if (!isCurrentCheckpointSafe()) {
      toast.error('Cannot reset a checkpoint owned or modified by another session.');
      return;
    }
    if (!startingCombatantsRef.current?.length) {
      toast.error('Reset unavailable: this older saved fight has no original starting roster. Its current checkpoint is safe.');
      return;
    }
    if (!window.confirm('Reset this fight to the encounter start and reroll initiative?')) return;
    // Keep the old checkpoint until React has persisted the reset roster.
    // Removing it first creates a data-loss window if the tab closes.
    apiClient.delete(`/campaigns/${campaignId}/combat-initiative/submissions`, { params: { combat_id: battleIdRef.current } }).catch(() => null);
    setEndError('');
    battleIdRef.current = newBattleId();
    const loaded = startingCombatantsRef.current.map((item, index) => initialiseCombatant({
      ...item,
      initiative: undefined,
      initiativeRoll: undefined,
      acceptedSubmission: undefined,
      initiativeSource: 'rook',
    }, index)).sort(initiativeOrder);
    initialPlayerStatesRef.current = playerBaseStates(loaded);
    setCombatants(loaded);
    setCollectedLoot([]);
    setCurrentTurn(0);
    setRound(1);
    setExpandedId(loaded[0]?.id || '');
    setMapTokens([]);
    setCombatBanner(null);
    toast.success('Encounter reset');
  };

  if (!scenario) {
    if (!routerScenario && recovery.status === 'none') return null;
    // Remember exactly what is stored right now, so a later discard can tell
    // whether another tab changed it while this screen was up.
    try {
      discardGuardRef.current = localStorage.getItem(combatKey);
    } catch {
      discardGuardRef.current = null;
    }
    const message = !accountId
      ? 'Sign in to continue. An unauthenticated browser cannot access or replace saved combat.'
      : recovery.status === 'ok'
        ? 'An unfinished encounter already exists for this campaign. Resume it, or discard it deliberately to start another; its checkpoint has not been changed.'
        : legacyCheck?.status === 'checking'
          ? 'Verifying the older saved fight with the server…'
          : recovery.status === 'legacy-unverified'
            // Say plainly why there is no way forward here, rather than
            // leaving the GM to work out that the missing button is deliberate.
            ? `${recovery.reason} Rookie cannot confirm this saved fight belongs to you,`
              + ' so it will not delete it and this encounter cannot start in this browser yet.'
            : recovery.reason || 'Recovery is currently unavailable. The checkpoint has been preserved.';
    return (
      <main className="combat-table-page" data-testid="combat-recovery-blocked" style={{ padding: 24 }}>
        <h1>Saved combat protected</h1>
        <p>{message}</p>
        {routerScenario && recovery.status === 'ok' && (
          <button type="button" onClick={() => navigate(`/combat/${campaignId}`, { replace: true, state: null })}>Resume saved encounter</button>
        )}
        {routerScenario && recovery.status === 'ok' && (
          // Only a checkpoint this account is proven to own may be discarded.
          // readCombatCheckpoint returns 'ok' only when the stored ownerId
          // matches the token subject, or when a legacy save with no stamp has
          // been verified online against /auth/me and the campaign's
          // dm_user_id. Every other status -- foreign-account, foreign,
          // auth-required, unsupported, corrupt, unreadable, legacy-unverified
          // -- means ownership is unproven, and an unproven save is never
          // offered a delete button. A confirmation dialog does not make an
          // unauthorised deletion authorised.
          <button
            type="button"
            data-testid="combat-discard-saved"
            onClick={() => {
              const owned = recovery.checkpoint;
              if (!window.confirm(
                `Discard "${owned.scenarioName || 'the saved fight'}" and start `
                + `"${routerScenario.name || 'this encounter'}"?\n\n`
                + 'The saved fight is deleted from this device and cannot be recovered. '
                + 'No character sheet is changed.',
              )) return;

              // Re-check at the moment of deletion. The confirmation dialog is
              // modal to this tab only: another tab may have replaced the
              // checkpoint, and the account may have changed, while it was up.
              let raw = null;
              try {
                raw = localStorage.getItem(combatKey);
              } catch {
                toast.error('This browser would not let Rookie read the saved fight. Nothing was deleted.');
                return;
              }
              if (raw !== discardGuardRef.current) {
                setCheckpointConflict(true);
                toast.error('The saved fight changed in another tab. Nothing was deleted.');
                return;
              }
              const stillOwned = readCombatCheckpoint(campaignId, localStorage, {
                accountId: currentCombatAccount(),
                legacyOwnerVerified,
              });
              if (stillOwned.status !== 'ok') {
                toast.error('The saved fight could not be confirmed as yours. Nothing was deleted.');
                return;
              }

              try {
                localStorage.removeItem(combatKey);
              } catch {
                toast.error('Rookie could not delete the saved fight. It is still here and nothing was started.');
                return;
              }
              // Never report a discard, or start a replacement that would write
              // over it, unless the bytes are actually gone.
              let remaining = null;
              try {
                remaining = localStorage.getItem(combatKey);
              } catch {
                remaining = raw;
              }
              if (remaining !== null) {
                toast.error('Rookie could not delete the saved fight. It is still here and nothing was started.');
                return;
              }

              discardGuardRef.current = null;
              setLegacyCheck(null);
              setLegacyProof(null);
              setCheckpointConflict(false);
              setAuthRevision(value => value + 1);
            }}
          >
            Discard saved fight and start this encounter
          </button>
        )}
        <button type="button" onClick={() => navigate(`/campaign/${campaignId}`, { replace: true })}>Return to campaign</button>
      </main>
    );
  }

  if (checkpointConflict) {
    return <main data-testid="combat-recovery-conflict" style={{ padding: 24 }}><h1>Saved combat changed</h1><p>Another tab changed this checkpoint. This tab will not write over it or sync HP. Return to your campaign and reopen combat when safe.</p><button type="button" onClick={() => navigate(`/campaign/${campaignId}`, { replace: true })}>Return to campaign</button></main>;
  }

  return (
    <div className="combat-table-page" data-testid="combat-table-page">
      <header className="combat-table-header">
        <button
          type="button"
          ref={endButtonRef}
          onClick={endCombat}
          className="combat-icon-button"
          data-testid="combat-end"
          aria-label="End combat"
          title="End combat"
        ><ArrowLeft size={18} aria-hidden="true" /></button>
        <div className="combat-title-wrap">
          <strong><Swords size={17} /> {scenario.name || 'Combat'}</strong>
          <span role="status">{fromRecovery && initialised ? 'Combat restored · ' : ''}{campaignName}</span>
        </div>
        <div className="combat-round"><span>Round</span><strong>{round}</strong></div>
        <button type="button" onClick={() => setHideMonsterHp(value => !value)} className="combat-icon-button" title="Hide or show enemy HP">{hideMonsterHp ? <EyeOff size={17} /> : <Eye size={17} />}</button>
        <button type="button" onClick={resetCheckpoint} className="combat-icon-button"
          disabled={!startingCombatantsRef.current?.length}
          title={startingCombatantsRef.current?.length ? 'Reset encounter' : 'Reset unavailable: original encounter roster not saved'}
          aria-label={startingCombatantsRef.current?.length ? 'Reset encounter' : 'Reset unavailable: original encounter roster not saved'}
        ><RotateCcw size={16} /></button>
        <button type="button" onClick={nextTurn} className="combat-next-top"><SkipForward size={16} /> Next</button>
      </header>

      {endError && (
        <CombatEndNotice message={endError} onRetry={endCombat} onDismiss={() => {
          setEndError('');
          endButtonRef.current?.focus();
        }} />
      )}

      <nav className="combat-view-tabs" aria-label="Combat workspace views">
        <button type="button" onClick={() => setView('battle')} data-active={view === 'battle'} aria-pressed={view === 'battle'}><Swords size={14} /> Battle</button>
        <button type="button" onClick={() => setView('tracker')} data-active={view === 'tracker'} aria-pressed={view === 'tracker'}><Swords size={14} /> Tracker</button>
        <button type="button" onClick={() => setView('map')} data-active={view === 'map'} aria-pressed={view === 'map'}><MapIcon size={14} /> Map</button>
        <CombatReference key={JSON.stringify([accountId, campaignId])} campaignId={campaignId} accountId={accountId} />
      </nav>

      <div className={view === 'battle' ? 'combat-battle-layout' : 'combat-single-layout'}>
      {(view === 'tracker' || view === 'battle') && (
        <main className="combat-tracker">
          <section className="combat-now">
            <span className="combat-eyebrow">Current turn</span>
            <strong>{active?.name || 'No combatants'}</strong>
            {active && <span>Init {active.initiative ?? '—'} · AC {active.ac} · HP {active.hp}/{active.maxHp}{active.tempHp ? ` +${active.tempHp} temp` : ''}</span>}
          </section>

          <details className="combat-initiative-panel" open={pendingCount > 0}>
            <summary><Dices size={14} /> Initiative Setup <span>{pendingCount ? `${pendingCount} awaiting a roll` : 'Review totals'}</span></summary>
            <div className="combat-initiative-body">
              {initiativeUnavailable && <span role="status" className="combat-phone-status">Phone totals haven’t synced. Retrying automatically. You can enter totals here.</span>}
              <div className="combat-initiative-tools">
                <span>Players can submit from their phones. Enter a final total or roll for one combatant.</span>
                <button type="button" onClick={() => {
                  if (window.confirm('Reroll everyone’s initiative, including player totals, and return to the top of the order?')) rerollInitiative(null);
                }}><Dices size={16} /> Reroll all</button>
              </div>
              <div className="combat-initiative-grid">
                {combatants.map(combatant => (
                  <div key={combatant.id} className="combat-initiative-row">
                    <span>
                      <strong>{combatant.name}</strong>
                      <small>{combatant.initiativeMod >= 0 ? '+' : ''}{combatant.initiativeMod} mod · {combatant.initiative == null ? 'Awaiting roll' :
                        ({ player: 'Player submitted', rook: 'Rook rolled', gm: 'GM entered' })[combatant.initiativeSource] || 'Saved total'}</small>
                    </span>
                    <InitiativeInput combatant={combatant} label={`${combatant.name} initiative`} onCommit={value => updateInitiative(combatant.id, value)} />
                    <button type="button" onClick={() => rerollInitiative(combatant.id)} aria-label={`Roll ${combatant.name} initiative`}><Dices size={18} /></button>
                  </div>
                ))}
              </div>
            </div>
          </details>

          <div className="combat-list">
            {combatants.map((combatant, index) => (
              <CombatantCard
                key={combatant.id}
                combatant={combatant}
                targets={combatants.filter(item => item.id !== combatant.id)}
                isCurrent={index === currentTurn}
                expanded={expandedId === combatant.id}
                hideMonsterHp={hideMonsterHp}
                hpAmount={hpAmounts[combatant.id] ?? 1}
                attacking={attackingId === combatant.id}
                onToggle={() => setExpandedId(previous => previous === combatant.id ? '' : combatant.id)}
                onHpAmount={value => setHpAmounts(previous => ({ ...previous, [combatant.id]: Math.max(1, numberOr(value, 1)) }))}
                onDamage={() => applyHpChange(combatant.id, -Math.max(1, numberOr(hpAmounts[combatant.id], 1)))}
                onHeal={() => applyHpChange(combatant.id, Math.max(1, numberOr(hpAmounts[combatant.id], 1)))}
                onQuickHp={amount => applyHpChange(combatant.id, amount)}
                onTempHp={value => setTempHp(combatant.id, value)}
                onCondition={condition => toggleCondition(combatant.id, condition)}
                onDeathSave={() => rollDeathSave(combatant.id)}
                onInitiative={value => updateInitiative(combatant.id, value)}
                onMove={direction => moveInOrder(combatant.id, direction)}
                onRemove={() => removeCombatant(combatant.id)}
                onAttack={() => setAttackingId(previous => previous === combatant.id ? '' : combatant.id)}
                onApplyAttackDamage={(targetId, damage) => applyHpChange(targetId, -Math.max(0, numberOr(damage, 0)))}
                onAnnounce={announceCombat}
                onLoot={() => collectLoot(combatant)}
              />
            ))}
          </div>

          <details className="combat-add-panel">
            <summary><Plus size={14} /> Add combatant</summary>
            <div><NPCCombatRecruiter campaignId={campaignId} existingCombatantIds={combatants.map(item => item.id)} onAddNPC={addCombatant} /></div>
            <div><QuickBestiaryCombatPicker onAdd={addCombatant} /></div>
          </details>

          {collectedLoot.length > 0 && (
            <button type="button" onClick={saveLoot} className="combat-loot-save"><Package size={14} /> Add {collectedLoot.length} collected item{collectedLoot.length === 1 ? '' : 's'} to party loot</button>
          )}
        </main>
      )}
      {(view === 'map' || view === 'battle') && (
        <main className="combat-map-view">
          <div className="combat-map-toolbar">
            <select aria-label="Battlefield map source"
              value={showEncounterImage ? '__encounter_image__' : selectedMapId}
              onChange={event => {
                const value = event.target.value;
                if (value === '__encounter_image__') {
                  setSelectedMapId('');
                  setMapOverrideGeneric(false);
                } else {
                  setSelectedMapId(value);
                  setMapOverrideGeneric(!value);
                }
                // Switching map never clears live HP or token positions.
              }}>
              <option value="">Generic textured floor</option>
              {encounterHasImage && <option value="__encounter_image__">Encounter uploaded map</option>}
              {maps.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              {selectedMapId && !selectedMap && (
                <option value={selectedMapId}>{mapsLoaded ? `Missing linked map (${selectedMapId})` : 'Loading map…'}</option>
              )}
            </select>
            {!selectedMap && !showEncounterImage && (
              <select aria-label="Generic battlefield terrain" value={terrainType}
                onChange={event => { setTerrainType(normaliseCombatTerrain(event.target.value)); setMapOverrideGeneric(true); }}>
                {GENERIC_COMBAT_TERRAINS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            )}
            <button type="button" aria-label="Show battlefield grid" aria-pressed={showBattleGrid}
              onClick={() => setShowBattleGrid(value => !value)}>
              Grid {showBattleGrid ? 'on' : 'off'}
            </button>
            <button type="button" aria-pressed={measuring} onClick={() => setMeasuring(value => !value)}
              title="Click a square, then point at another to measure. Click again to clear.">
              Ruler {measuring ? 'on' : 'off'}
            </button>
            <div role="group" aria-label="Map zoom" className="combat-map-zoom">
              <button type="button" onClick={() => setMapZoom(value => Math.max(0.5, value - 0.2))}>−</button>
              <span>{Math.round(mapZoom * 100)}%</span>
              <button type="button" onClick={() => setMapZoom(value => Math.min(2, value + 0.2))}>+</button>
            </div>
          </div>
          <div className="combat-map-canvas" data-testid={selectedMap ? 'saved-combat-map' : 'generic-combat-map'}>
            <MapCanvas
              mapData={displayedMap}
              backgroundImageUrl={showEncounterImage ? (scenario.map_url || '') : ''}
              onMapChange={() => {}}
              tool="select"
              selectedTerrain="stone"
              selectedWallType="stone"
              tokens={mapTokens}
              onTokenMove={(tokenId, x, y) => setMapTokens(previous => previous.map(token => token.id === tokenId ? { ...token, x, y } : token))}
              fogOfWar={null}
              onFogChange={() => {}}
              showGrid={showBattleGrid}
              gridSize={scenario.grid_size || 40}
              zoom={mapZoom}
              onZoomChange={setMapZoom}
              showMovement
              measureMode={measuring}
              feetPerSquare={Number(displayedMap?.feet_per_square || scenario.feet_per_square) || 5}
            />
          </div>
        </main>
      )}
      </div>

      <footer className="combat-bottom-bar">
        <span><strong>{active?.name || 'Combat'}</strong><small>Round {round}</small></span>
        <button type="button" onClick={nextTurn}><SkipForward size={17} /> Next Turn</button>
      </footer>

      <style>{combatCss}</style>
    </div>
  );
}

function CombatantCard({
  combatant, targets, isCurrent, expanded, hideMonsterHp, hpAmount, attacking,
  onToggle, onHpAmount, onDamage, onHeal, onQuickHp, onTempHp, onCondition,
  onDeathSave, onInitiative, onMove, onRemove, onAttack, onApplyAttackDamage, onAnnounce, onLoot,
}) {
  const pct = Math.max(0, Math.min(100, (combatant.hp / combatant.maxHp) * 100));
  const status = statusFor(combatant);
  const isEnemy = combatant.type !== 'player' && combatant.type !== 'npc';
  const activeConditions = safeArray(combatant.conditions);
  const [showStatBlock, setShowStatBlock] = useState(false);
  const defences = combatant.type === 'player' ? [] : combatantDefences(combatant);
  const canShowStatBlock = hasStatBlock(combatant);
  const hpLabel = hideMonsterHp && isEnemy
    ? (pct > 75 ? 'Healthy' : pct > 50 ? 'Wounded' : pct > 25 ? 'Bloodied' : pct > 0 ? 'Critical' : 'Down')
    : `${combatant.hp}/${combatant.maxHp}`;

  return (
    <article id={`combatant-${combatant.id}`} className="combat-card" data-current={isCurrent} data-expanded={expanded}>
      <button type="button" onClick={onToggle} className="combat-card-head">
        <span className="combat-init">{combatant.initiative ?? '—'}</span>
        <span className="combat-card-name">
          <strong>{combatant.name}</strong>
          <small>{combatant.type === 'player' ? 'Player' : combatant.type === 'npc' ? 'NPC' : 'Enemy'}{status ? ` · ${status}` : ''}</small>
        </span>
        <span className="combat-mini-stat"><Shield size={12} /> {combatant.ac}</span>
        <span className="combat-mini-hp"><Heart size={12} /> {hpLabel}{combatant.tempHp ? ` +${combatant.tempHp}` : ''}</span>
        {expanded ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
      </button>

      <div className="combat-hp-track"><span style={{ width: `${pct}%` }} /></div>

      {activeConditions.length > 0 && (
        <div className="combat-active-conditions">{activeConditions.map(condition => <span key={condition}>{CONDITIONS.find(item => item[0] === condition)?.[1] || condition}</span>)}</div>
      )}

      {expanded && (
        <div className="combat-card-body">
          {defences.length > 0 && (
            <dl className="combat-defences" aria-label={`${combatant.name} damage defences`}>
              {defences.map(item => (
                <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>
              ))}
            </dl>
          )}
          <section className="combat-hp-controls">
            <div className="combat-amount-row">
              <label>Amount<input type="number" min="1" value={hpAmount} onChange={event => onHpAmount(event.target.value)} /></label>
              <button type="button" onClick={onDamage} className="damage">Damage</button>
              <button type="button" onClick={onHeal} className="heal">Heal</button>
            </div>
            <div className="combat-quick-hp">
              <button type="button" onClick={() => onQuickHp(-1)}>−1</button>
              <button type="button" onClick={() => onQuickHp(-5)}>−5</button>
              <button type="button" onClick={() => onQuickHp(1)}>+1</button>
              <button type="button" onClick={() => onQuickHp(5)}>+5</button>
              <label>Temp <input type="number" min="0" value={combatant.tempHp || 0} onChange={event => onTempHp(event.target.value)} /></label>
            </div>
          </section>

          {combatant.type === 'player' && combatant.hp <= 0 && combatant.deathSaves?.failures < 3 && (
            <section className="combat-death-saves">
              <span><Skull size={14} /> Death Saves</span>
              <strong className="successes">✓ {combatant.deathSaves?.successes || 0}/3</strong>
              <strong className="failures">✕ {combatant.deathSaves?.failures || 0}/3</strong>
              <button type="button" onClick={onDeathSave} disabled={(combatant.deathSaves?.successes || 0) >= 3}><Play size={13} /> Roll</button>
            </section>
          )}

          <section className="combat-condition-section">
            <span className="combat-section-label">Conditions</span>
            <div className="combat-condition-grid">
              {CONDITIONS.map(([id, label]) => (
                <button key={id} type="button" onClick={() => onCondition(id)} data-active={activeConditions.includes(id)}>{activeConditions.includes(id) && <Check size={11} />}{label}</button>
              ))}
            </div>
          </section>

          {isEnemy && combatant.hp > 0 && (
            <section className="combat-attack-section">
              {!attacking && <button type="button" onClick={onAttack} className="combat-attack-button"><Swords size={14} /> Attack a Target</button>}
              {attacking && (
                <TargetedAttackPanel
                  attacker={combatant}
                  targets={targets}
                  onClose={onAttack}
                  onApplyDamage={onApplyAttackDamage}
                  onAnnounce={onAnnounce}
                />
              )}
            </section>
          )}

          {canShowStatBlock && (
            <section className="combat-stat-block-section">
              <button
                type="button" className="combat-stat-block-toggle"
                aria-expanded={showStatBlock}
                onClick={() => setShowStatBlock(open => !open)}
              ><BookOpen size={14} /> {showStatBlock ? 'Hide stat block' : 'Stat block'}</button>
              {showStatBlock && <NpcCompactStatBlock npc={statBlockRecord(combatant, { hideHp: hideMonsterHp && isEnemy })} />}
            </section>
          )}

          {isEnemy && combatant.hp <= 0 && safeArray(combatant.loot).length > 0 && !combatant.lootCollected && (
            <button type="button" onClick={onLoot} className="combat-collect-loot"><Package size={13} /> Collect Loot ({combatant.loot.length})</button>
          )}

          <section className="combat-order-tools">
            <label>Initiative<InitiativeInput combatant={combatant} label="Initiative" onCommit={onInitiative} /></label>
            <button type="button" onClick={() => onMove('up')}><ChevronUp size={14} /> Up</button>
            <button type="button" onClick={() => onMove('down')}><ChevronDown size={14} /> Down</button>
            <button type="button" onClick={onRemove} className="remove"><Trash2 size={14} /> Remove</button>
          </section>
        </div>
      )}
    </article>
  );
}

const combatCss = `
  .combat-table-page { min-height: 100vh; background: ${rq.bg}; color: ${rq.text}; padding-bottom: calc(78px + env(safe-area-inset-bottom,0px)); }
  .combat-table-header { position: sticky; top: 0; z-index: 30; min-height: 58px; padding: 7px 10px; display: grid; grid-template-columns: 44px minmax(0,1fr) auto 44px 44px auto; gap: 6px; align-items: center; background: rgba(36,36,36,.97); border-bottom: 1px solid ${rq.line}; backdrop-filter: blur(12px); }
  .combat-icon-button { width: 44px; height: 44px; border: 1px solid ${rq.line}; background: ${rq.panel}; color: ${rq.text}; display: grid; place-items: center; cursor: pointer; }
  .combat-title-wrap { min-width: 0; display: grid; gap: 1px; }
  .combat-title-wrap strong { display: flex; align-items: center; gap: 6px; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .combat-title-wrap span { color: ${rq.muted}; font-size: 9px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .combat-round { min-width: 54px; height: 38px; border: 1px solid ${rq.red}; background: rgba(var(--guild-h3-rgb),.10); display: grid; place-items: center; align-content: center; line-height: 1; }
  .combat-round span { color: ${rq.muted}; text-transform: uppercase; font-size: 7px; letter-spacing: .08em; }
  .combat-round strong { font-size: 16px; }
  .combat-next-top { min-height: 38px; border: 1px solid ${rq.pink}; background: ${rq.card}; color: #fff; padding: 0 12px; display: inline-flex; align-items: center; justify-content: center; gap: 5px; font-weight: 950; cursor: pointer; }
  .combat-view-tabs { max-width: 1680px; margin: 8px auto 0; padding: 0 8px; display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 1px; }
  .combat-battle-layout { max-width: 1680px; margin: 0 auto; padding: 8px; display: grid; grid-template-columns: minmax(0,1.3fr) minmax(350px,.9fr); gap: 10px; align-items: start; }
  /* Outrank the global #root main rule so a sticky offset never shifts a relative map. */
  #root .combat-battle-layout .combat-map-view { grid-column: 1; grid-row: 1; position: sticky; top: 62px; max-width: none; min-width: 0; margin: 0; padding: 0; }
  .combat-battle-layout .combat-tracker { grid-column: 2; grid-row: 1; max-width: none; min-width: 0; margin: 0; padding: 0; }
  .combat-battle-layout .combat-map-canvas { min-height: 280px; height: min(70vh, 820px, calc(100dvh - 294px)); }
  @media (max-width: 960px) {
    .combat-battle-layout { display: flex; flex-direction: column; }
    #root .combat-battle-layout .combat-map-view { order: 0; width: 100%; position: static; top: auto; }
    .combat-battle-layout .combat-tracker { order: 1; width: 100%; }
    .combat-battle-layout .combat-map-canvas { height: min(55vh,510px); min-height: 280px; }
  }
  .combat-view-tabs button { min-height: 44px; min-width: 0; border: 1px solid ${rq.line}; background: ${rq.panel}; color: ${rq.muted}; display: flex; align-items: center; justify-content: center; gap: 6px; font-weight: 900; cursor: pointer; }
  @media (max-width: 460px) {
    .combat-view-tabs button { flex-direction: column; gap: 2px; font-size: 12px; padding: 4px 0; }
  }
  .combat-view-tabs button[data-active="true"] { background: ${rq.card}; color: ${rq.text}; border-color: ${rq.red}; }
  .combat-tracker, .combat-map-view { max-width: 920px; margin: 0 auto; padding: 8px; display: grid; gap: 7px; }
  .combat-now { display: grid; gap: 2px; padding: 10px; background: ${rq.panel}; border: 1px solid ${rq.line}; border-left: 5px solid ${rq.green}; }
  .combat-now .combat-eyebrow, .combat-section-label { color: ${rq.muted}; font-size: 8px; font-weight: 950; text-transform: uppercase; letter-spacing: .09em; }
  .combat-now strong { overflow-wrap: anywhere; font-size: 18px; }
  .combat-now > span:last-child { color: ${rq.soft}; font-size: 11px; }
  .combat-initiative-panel, .combat-add-panel { background: ${rq.panel}; border: 1px solid ${rq.line}; }
  .combat-initiative-panel summary, .combat-add-panel summary { min-height: 38px; padding: 0 9px; display: flex; align-items: center; gap: 5px; cursor: pointer; color: ${rq.soft}; font-size: 10px; font-weight: 900; list-style: none; }
  .combat-initiative-panel summary span { margin-left: auto; color: ${rq.muted}; font-size: 8px; font-weight: 700; }
  .combat-initiative-body, .combat-add-panel > div { padding: 7px; border-top: 1px solid ${rq.line}; display: grid; gap: 6px; }
  .combat-initiative-tools { display: flex; justify-content: space-between; align-items: center; gap: 7px; flex-wrap: wrap; }
  .combat-initiative-panel { border-radius: 10px; }
  .combat-initiative-panel summary { min-height: 48px; font-size: 14px; font-weight: 700; flex-wrap: wrap; gap: 8px; padding: 8px 12px; }
  .combat-initiative-panel summary span { font-size: 12px; font-weight: 500; }
  .combat-initiative-panel[open] summary { color: var(--guild-accent, #f2994a); }
  .combat-initiative-body { padding: 10px; gap: 10px; }
  .combat-initiative-tools span, .combat-phone-status { font-size: 13px; line-height: 1.45; color: ${rq.soft}; flex: 1 1 190px; }
  .combat-phone-status { padding: 8px; border-left: 2px solid var(--guild-accent, #f2994a); }
  .combat-initiative-tools button { min-height: 44px; border: 1px solid ${rq.line}; color: ${rq.text}; border-radius: 8px; background: ${rq.card}; padding: 0 10px; display: inline-flex; align-items: center; gap: 6px; cursor: pointer; font-size: 13px; font-weight: 600; }
  .combat-initiative-grid { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%, 278px),1fr)); gap: 6px; }
  .combat-initiative-row { display: grid; grid-template-columns: minmax(0,1fr) 76px 44px; gap: 6px; align-items: center; background: ${rq.bg}; border: 1px solid ${rq.line}; border-radius: 9px; padding: 8px; }
  .combat-initiative-row > span { min-width: 0; display: grid; gap: 3px; overflow-wrap: anywhere; }
  .combat-initiative-row strong { font-size: 14px; }
  .combat-initiative-row small { color: ${rq.muted}; font-size: 12px; }
  .combat-initiative-row input { width: 100%; padding-inline: 3px; min-width: 0; min-height: 44px; font-size: 16px; box-sizing: border-box; background: ${rq.panel}; border: 1px solid ${rq.line}; border-radius: 8px; color: ${rq.text}; text-align: center; }
  .combat-initiative-row button { width: 44px; height: 44px; border: 1px solid ${rq.line}; border-radius: 8px; background: ${rq.card}; color: ${rq.soft}; display: grid; place-items: center; cursor: pointer; }
  .combat-initiative-panel :is(button,input,summary):focus-visible { outline: 2px solid var(--guild-focus-ring, #f2994a); outline-offset: 1px; }
  .combat-list { display: grid; gap: 5px; }
  .combat-card { background: ${rq.panel}; border: 1px solid ${rq.line}; overflow: hidden; }
  .combat-card[data-current="true"] { border-color: ${rq.green}; box-shadow: inset 4px 0 ${rq.green}; }
  .combat-card-head { width: 100%; min-height: 52px; border: 0; background: transparent; color: ${rq.text}; padding: 6px 8px; display: grid; grid-template-columns: 38px minmax(0,1fr) auto auto 20px; gap: 6px; align-items: center; cursor: pointer; text-align: left; }
  .combat-init { width: 34px; height: 34px; display: grid; place-items: center; background: ${rq.card}; border: 1px solid ${rq.line}; font-weight: 950; font-size: 14px; }
  .combat-card[data-current="true"] .combat-init { background: ${rq.green}; color: #07140c; border-color: ${rq.green}; }
  .combat-card-name { min-width: 0; display: grid; gap: 1px; }
  .combat-card-name strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
  .combat-card-name small { color: ${rq.muted}; font-size: 9px; }
  .combat-mini-stat, .combat-mini-hp { min-height: 28px; padding: 0 6px; display: inline-flex; align-items: center; gap: 4px; background: ${rq.bg}; border: 1px solid ${rq.line}; font-size: 10px; font-weight: 850; white-space: nowrap; }
  .combat-hp-track { height: 3px; background: #171717; }
  .combat-hp-track span { display: block; height: 100%; background: ${rq.green}; }
  .combat-active-conditions { padding: 4px 7px 6px; display: flex; flex-wrap: wrap; gap: 3px; }
  .combat-active-conditions span { padding: 2px 5px; background: rgba(245,158,11,.12); border: 1px solid rgba(245,158,11,.4); color: #fbbf24; font-size: 8px; font-weight: 900; }
  .combat-card-body { border-top: 1px solid ${rq.line}; padding: 7px; display: grid; gap: 7px; background: ${rq.bg}; }
  .combat-hp-controls, .combat-condition-section, .combat-attack-section { display: grid; gap: 5px; }
  .combat-amount-row { display: grid; grid-template-columns: minmax(90px,.7fr) 1fr 1fr; gap: 5px; }
  .combat-amount-row label, .combat-quick-hp label, .combat-order-tools label { display: grid; gap: 2px; color: ${rq.muted}; font-size: 8px; font-weight: 900; text-transform: uppercase; }
  .combat-amount-row input, .combat-quick-hp input, .combat-order-tools input { width: 100%; min-width: 0; min-height: 34px; box-sizing: border-box; background: ${rq.panel}; border: 1px solid ${rq.line}; color: ${rq.text}; padding: 0 7px; }
  .combat-amount-row button { min-height: 34px; border: 0; color: #fff; font-weight: 950; cursor: pointer; }
  .combat-amount-row .damage { background: ${rq.danger}; }
  .combat-amount-row .heal { background: #15803d; }
  .combat-quick-hp { display: grid; grid-template-columns: repeat(4, minmax(42px,.45fr)) minmax(78px,1fr); gap: 4px; }
  .combat-quick-hp button { min-height: 32px; border: 1px solid ${rq.line}; background: ${rq.panel}; color: ${rq.text}; font-weight: 900; cursor: pointer; }
  .combat-condition-grid { display: grid; grid-template-columns: repeat(auto-fit,minmax(72px,1fr)); gap: 3px; }
  .combat-condition-grid button { min-height: 31px; border: 1px solid ${rq.line}; background: ${rq.panel}; color: ${rq.muted}; font-size: 9px; font-weight: 850; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 3px; }
  .combat-condition-grid button[data-active="true"] { background: rgba(245,158,11,.12); color: #fbbf24; border-color: #f59e0b; }
  .combat-death-saves { min-height: 40px; display: grid; grid-template-columns: minmax(0,1fr) auto auto auto; gap: 6px; align-items: center; padding: 6px; border: 1px solid rgba(239,68,68,.45); background: rgba(239,68,68,.08); }
  .combat-death-saves > span { display: flex; align-items: center; gap: 5px; font-size: 10px; font-weight: 900; }
  .combat-death-saves strong { font-size: 10px; }
  .combat-death-saves .successes { color: ${rq.green}; } .combat-death-saves .failures { color: ${rq.danger}; }
  .combat-death-saves button, .combat-attack-button, .combat-collect-loot, .combat-loot-save { min-height: 40px; border: 1px solid ${rq.line}; background: ${rq.card}; color: ${rq.text}; padding: 0 8px; display: inline-flex; align-items: center; justify-content: center; gap: 5px; cursor: pointer; font-size: 10px; font-weight: 900; }
  .combat-defences { display: grid; gap: 3px; margin: 0; padding: 6px 8px; border: 1px solid ${rq.line}; background: ${rq.card}; font-size: 11px; }
  .combat-defences > div { display: flex; gap: 6px; align-items: baseline; }
  .combat-defences dt { flex: 0 0 auto; font-weight: 900; color: ${rq.muted}; text-transform: uppercase; letter-spacing: .04em; font-size: 10px; }
  .combat-defences dd { margin: 0; color: ${rq.text}; overflow-wrap: anywhere; }
  .combat-stat-block-section { display: grid; gap: 6px; min-width: 0; }
  .combat-stat-block-toggle { min-height: 44px; border: 1px solid ${rq.line}; background: ${rq.card}; color: ${rq.text}; padding: 0 10px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; cursor: pointer; font-size: 11px; font-weight: 900; }
  .combat-attack-button { border-color: ${rq.red}; background: rgba(var(--guild-h3-rgb),.10); }
  .combat-collect-loot, .combat-loot-save { border-color: ${rq.pink}; background: rgba(var(--guild-h3-rgb),.10); color: ${rq.text}; }
  .combat-order-tools { display: grid; grid-template-columns: minmax(80px,1fr) auto auto auto; gap: 4px; align-items: end; }
  .combat-order-tools button { min-height: 34px; border: 1px solid ${rq.line}; background: ${rq.panel}; color: ${rq.soft}; padding: 0 7px; display: inline-flex; align-items: center; gap: 4px; cursor: pointer; font-size: 9px; font-weight: 900; }
  /* Fingers mid-fight: 44px targets on touch screens; desktop stays compact. */
  @media (pointer: coarse) {
    .combat-condition-grid button, .combat-order-tools button, .combat-order-tools input,
    .combat-quick-hp button, .combat-quick-hp input, .combat-initiative-tools button { min-height: 44px; }
    .combat-condition-grid button { font-size: 11px; }
  }
  .combat-order-tools .remove { color: #fca5a5; }
  .combat-map-toolbar { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
  .combat-map-toolbar select { flex: 1 1 160px; min-height: 44px; min-width: 0; background: ${rq.panel}; border: 1px solid ${rq.line}; color: ${rq.text}; padding: 0 7px; }
  .combat-map-toolbar button { min-height: 44px; min-width: 44px; padding: 0 10px; white-space: nowrap; border: 1px solid ${rq.line}; background: ${rq.panel}; color: ${rq.text}; cursor: pointer; }
  .combat-map-toolbar button[aria-pressed='true'] { border-color: ${rq.red}; }
  .combat-map-zoom { display: flex; gap: 4px; align-items: center; }
  .combat-map-toolbar span { min-width: 40px; color: ${rq.muted}; font-size: 11px; text-align: center; }
  .combat-map-canvas { height: min(68vh,700px); min-height: 420px; border: 1px solid ${rq.line}; background: #141414; overflow: hidden; }
  .combat-map-empty { min-height: 360px; display: grid; place-items: center; align-content: center; gap: 7px; border: 1px dashed ${rq.line}; color: ${rq.muted}; text-align: center; padding: 20px; }
  .combat-map-empty strong { color: ${rq.text}; }
  .combat-map-empty span { max-width: 430px; font-size: 11px; line-height: 1.4; }
  .combat-bottom-bar { position: fixed; z-index: 40; bottom: 0; left: 0; right: 0; min-height: 62px; padding: 7px max(78px,calc((100vw - 920px)/2 + 8px)); padding-bottom: calc(7px + env(safe-area-inset-bottom,0px)); background: rgba(47,47,47,.97); border-top: 1px solid ${rq.line}; display: flex; justify-content: space-between; align-items: center; gap: 8px; backdrop-filter: blur(12px); }
  /* Dock the existing launchers beside the turn controls, clear of the map and cards. */
  #root:has(.combat-table-page) .rq-floating-dice {
    left: 10px !important; bottom: calc(6px + env(safe-area-inset-bottom,0px)) !important;
  }
  #root:has(.combat-table-page) [data-testid="global-feedback-btn"] {
    right: 10px !important; bottom: calc(9px + env(safe-area-inset-bottom,0px)) !important;
  }
  @media (max-width: 719px) {
    .combat-table-page .combat-bottom-bar { padding-left: 68px; padding-right: 8px; }
  }
  .combat-bottom-bar > span { min-width: 0; display: grid; gap: 1px; }
  .combat-bottom-bar strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
  .combat-bottom-bar small { color: ${rq.muted}; font-size: 9px; }
  .combat-bottom-bar button { min-height: 42px; border: 1px solid ${rq.pink}; background: ${rq.card}; color: #fff; padding: 0 16px; display: inline-flex; align-items: center; gap: 6px; font-weight: 950; cursor: pointer; }
  @media (max-width: 680px) {
    .combat-table-header { grid-template-columns: 44px minmax(0,1fr) 48px 44px; }
    .combat-table-header .combat-round { grid-column: 3; grid-row: 1; min-width: 48px; }
    .combat-table-header > .combat-icon-button:nth-of-type(2) { grid-column: 4; }
    .combat-table-header > .combat-icon-button:nth-of-type(3), .combat-next-top { display: none; }
    .combat-card-head { grid-template-columns: 34px minmax(0,1fr) auto auto 18px; gap: 4px; padding: 5px; }
    .combat-mini-stat { display: none; }
    .combat-mini-hp { font-size: 9px; padding: 0 5px; }
    .combat-amount-row { grid-template-columns: minmax(74px,.75fr) 1fr 1fr; }
    .combat-quick-hp { grid-template-columns: repeat(4,1fr); }
    .combat-quick-hp label { grid-column: 1 / -1; }
    .combat-order-tools { grid-template-columns: 1fr 1fr 1fr; }
    .combat-order-tools label { grid-column: 1 / -1; }
    .combat-death-saves { grid-template-columns: 1fr auto auto; }
    .combat-death-saves button { grid-column: 1 / -1; }
    .combat-map-canvas { min-height: 340px; height: 60vh; }
    .combat-initiative-grid { grid-template-columns: 1fr; }
  }
`;
