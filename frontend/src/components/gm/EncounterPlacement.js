import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Save, Shield, Swords } from 'lucide-react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import MapCanvas from '@/components/MapBuilder/MapCanvas';
import { createGenericCombatMap, normaliseCombatTerrain } from '@/data/genericCombatTerrain';
import BattlefieldPicker, { battlefieldModeFor } from './BattlefieldPicker';
import { combatantSide, encounterTokens, otherSide, tokensToPlacements } from '@/data/encounterPlacement';
import './EncounterPlacement.css';

/**
 * Set up a saved encounter before the fight: who is a friend and who is a
 * foe, and which square everyone starts on, on the encounter's battle map.
 * Saving stores the sides on the encounter's own combatants and the squares
 * as `placements`; Combat starts everyone there. The battlefield itself
 * (saved map, textured floor or plain stone, and grid size) can be changed
 * here too; nothing is stored until the GM saves.
 */
const gridNumber = (value, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) && number >= 5 && number <= 100 ? Math.round(number) : fallback;
};

export function battlefieldDraftFor(scenario) {
  return {
    mode: battlefieldModeFor(scenario),
    terrain: normaliseCombatTerrain(scenario?.terrain_type || 'stone'),
    mapId: String(scenario?.map_id || ''),
    cols: gridNumber(scenario?.grid_cols, 30),
    rows: gridNumber(scenario?.grid_rows, 20),
  };
}

const sameBattlefield = (a, b) => ['mode', 'terrain', 'mapId', 'cols', 'rows'].every((key) => a[key] === b[key]);

export default function EncounterPlacement({ campaignId, scenario, combatants, onSaved }) {
  const [maps, setMaps] = useState([]);
  const [sides, setSides] = useState({});
  const [tokens, setTokens] = useState([]);
  const [saving, setSaving] = useState(false);
  const [field, setField] = useState(() => battlefieldDraftFor(scenario));
  const [boxWidth, setBoxWidth] = useState(0);
  const boxRef = useRef(null);

  // Fit the whole map in the panel: squares shrink to suit its width.
  useEffect(() => {
    const element = boxRef.current;
    if (!element) return undefined;
    const measure = () => setBoxWidth(element.clientWidth || 0);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [scenario?.id, Boolean(combatants?.length)]);

  useEffect(() => {
    let cancelled = false;
    apiClient.get(`/campaigns/${campaignId}/maps`)
      .then((response) => { if (!cancelled) setMaps(Array.isArray(response.data) ? response.data : []); })
      .catch(() => { if (!cancelled) setMaps([]); });
    return () => { cancelled = true; };
  }, [campaignId]);

  // The saved battlefield, and the GM's unsaved changes to it.
  const savedField = useMemo(
    () => battlefieldDraftFor(scenario),
    [scenario?.id, scenario?.battlefield_mode, scenario?.terrain_type, scenario?.map_id, scenario?.map_url, scenario?.grid_cols, scenario?.grid_rows],
  );
  useEffect(() => { setField(savedField); }, [savedField]);
  const fieldChanged = !sameBattlefield(field, savedField);
  const needsMap = fieldChanged && field.mode === 'saved' && !field.mapId;

  // Same rule as Combat: 'generic' and 'none' both mean no saved map.
  const savedMap = field.mode === 'saved' && field.mapId
    ? maps.find((map) => String(map.id) === field.mapId) : null;
  const map = useMemo(
    () => savedMap || createGenericCombatMap(field.mode === 'none' ? 'stone' : field.terrain, field.cols, field.rows),
    [savedMap, field.mode, field.terrain, field.cols, field.rows],
  );

  const withSides = useMemo(
    () => (combatants || []).map((combatant) => (sides[combatant.id] ? { ...combatant, side: sides[combatant.id] } : combatant)),
    [combatants, sides],
  );

  // Fresh tokens whenever the encounter changes. When only the map's size
  // changes, unsaved moves and sides are kept and re-fitted to the new grid.
  const rosterKey = `${scenario?.id}|${(combatants || []).map((c) => c.id).join(',')}`;
  const scenarioKey = `${rosterKey}|${map.width}x${map.height}`;
  const rosterRef = useRef('');
  const dirtyRef = useRef(false);
  useEffect(() => {
    const sameRoster = rosterRef.current === rosterKey;
    rosterRef.current = rosterKey;
    if (sameRoster && dirtyRef.current) {
      setTokens((prev) => encounterTokens(withSides, tokensToPlacements(prev), map.width, map.height));
      return;
    }
    dirtyRef.current = false;
    setSides({});
    setTokens(encounterTokens(combatants || [], scenario?.placements, map.width, map.height));
  }, [scenarioKey]);

  const toggleSide = (combatant) => {
    const next = otherSide(combatantSide({ ...combatant, side: sides[combatant.id] || combatant.side }));
    dirtyRef.current = true;
    setSides((prev) => ({ ...prev, [combatant.id]: next }));
    setTokens((prev) => prev.map((token) => (token.id === combatant.id
      ? { ...token, isEnemy: next === 'enemy', isAlly: next === 'ally' } : token)));
  };

  const moveToken = (id, x, y) => {
    dirtyRef.current = true;
    setTokens((prev) => {
      if (prev.some((token) => token.id !== id && token.x === x && token.y === y)) return prev; // one per square
      return prev.map((token) => (token.id === id ? { ...token, x, y } : token));
    });
  };

  const save = async () => {
    if (!scenario?.id) return;
    // Sides live on the encounter's own combatants; party members added at
    // launch are always on the party's side, but their squares are kept.
    const baseCombatants = (scenario.combatants || []).map((combatant) => (sides[combatant.id]
      ? { ...combatant, side: sides[combatant.id] } : combatant));
    const payload = { combatants: baseCombatants, placements: tokensToPlacements(tokens) };
    if (fieldChanged) {
      if (needsMap) {
        toast.error('Choose a saved map first, or pick a floor instead.');
        return;
      }
      Object.assign(payload, {
        battlefield_mode: field.mode,
        terrain_type: field.mode === 'generic' ? field.terrain : 'stone',
        map_id: field.mode === 'saved' ? field.mapId : '',
        grid_cols: field.cols,
        grid_rows: field.rows,
      });
      // Leaving a saved map also drops an old uploaded image, as the builder does.
      if (field.mode !== 'saved') payload.map_url = null;
    }
    const savedBattlefield = fieldChanged;
    setSaving(true);
    try {
      const response = await apiClient.put(`/campaigns/${campaignId}/combat-scenarios/${scenario.id}`, payload);
      onSaved?.(response?.data && response.data.id ? response.data : { ...scenario, ...payload });
      setSides({});
      dirtyRef.current = false;
      toast.success(savedBattlefield ? 'Battlefield and positions saved' : 'Starting positions saved', {
        description: 'Combat will start everyone on these squares.',
      });
    } catch (error) {
      toast.error(error?.response?.data?.detail || 'Could not save positions');
    } finally {
      setSaving(false);
    }
  };

  if (!scenario?.id || !combatants?.length) return null;
  const square = boxWidth ? Math.max(14, Math.min(48, Math.floor(boxWidth / map.width))) : 40;

  return (
    <details className="rq-encounter-place" data-testid="encounter-placement">
      <summary>Friend or foe, and starting positions</summary>
      <p className="rq-encounter-place__help">
        {savedMap ? `On ${savedMap.name}.` : `On a ${map.width} × ${map.height} grid.`} Drag tokens onto their starting squares. Blue rings are friends, red are foes.
      </p>
      <details className="rq-encounter-place__field" data-testid="encounter-battlefield">
        <summary>Change battlefield{fieldChanged ? ' · not saved yet' : ''}</summary>
        <BattlefieldPicker
          mode={field.mode} terrainType={field.terrain} mapId={field.mapId} maps={maps} compact
          onModeChange={(mode) => setField((prev) => ({ ...prev, mode }))}
          onTerrainChange={(terrain) => setField((prev) => ({ ...prev, terrain: normaliseCombatTerrain(terrain) }))}
          onMapIdChange={(mapId) => setField((prev) => ({ ...prev, mapId: String(mapId || '') }))}
        />
        {field.mode !== 'saved' && (
          <div className="rq-encounter-place__grid">
            {[['Map columns', 'cols'], ['Map rows', 'rows']].map(([label, key]) => (
              <label key={key}>
                {label}
                <input
                  type="number" min={5} max={100} value={field[key]} aria-label={label}
                  onChange={(event) => setField((prev) => ({ ...prev, [key]: Math.max(5, Math.min(100, Math.round(Number(event.target.value)) || 5)) }))}
                />
              </label>
            ))}
          </div>
        )}
        {needsMap && <p className="rq-encounter-place__help" role="status">Choose a saved map before saving.</p>}
        {fieldChanged && (
          <button type="button" className="rq-encounter-place__undo" onClick={() => setField(savedField)}>
            Undo battlefield changes
          </button>
        )}
      </details>
      <ul className="rq-encounter-place__list" aria-label="Friend or foe">
        {withSides.map((combatant) => {
          const side = combatantSide(combatant);
          const fixed = combatant.type === 'player';
          return (
            <li key={combatant.id} className={`rq-encounter-place__row is-${side}`}>
              <span>{combatant.name}</span>
              {fixed ? (
                <span className="rq-encounter-place__fixed"><Shield size={14} aria-hidden="true" /> Party</span>
              ) : (
                <button type="button" aria-pressed={side === 'enemy'} onClick={() => toggleSide(combatant)}
                  aria-label={`${combatant.name} is a ${side === 'enemy' ? 'foe' : 'friend'}. Switch to ${side === 'enemy' ? 'friend' : 'foe'}`}
                  data-testid={`side-toggle-${combatant.id}`}>
                  {side === 'enemy' ? <><Swords size={14} aria-hidden="true" /> Foe</> : <><Shield size={14} aria-hidden="true" /> Friend</>}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="rq-encounter-place__map" ref={boxRef} style={{ height: map.height * square + 2 }}>
        <MapCanvas
          mapData={map}
          onMapChange={() => {}}
          tool="select"
          selectedTerrain="stone"
          selectedWallType="stone"
          tokens={tokens}
          onTokenMove={moveToken}
          fogOfWar={null}
          onFogChange={() => {}}
          showGrid
          gridSize={square}
          showMovement={false}
        />
      </div>
      <div className="rq-encounter-place__actions">
        <button type="button" className="rq-encounter-place__save" onClick={save} disabled={saving || needsMap} data-testid="save-placements">
          <Save size={15} aria-hidden="true" /> {saving ? 'Saving…' : fieldChanged ? 'Save battlefield and positions' : 'Save positions'}
        </button>
      </div>
    </details>
  );
}
