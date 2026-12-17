import React from 'react';
import { Check } from 'lucide-react';
import {
  GENERIC_COMBAT_TERRAINS,
  genericCombatBackdropStyle,
  normaliseCombatTerrain,
} from '@/data/genericCombatTerrain';

export function battlefieldModeFor(scenario) {
  if (['saved', 'generic', 'none'].includes(scenario?.battlefield_mode)) return scenario.battlefield_mode;
  return scenario?.map_id || scenario?.mapId || scenario?.map_url ? 'saved' : 'none';
}

const info = {
  saved: 'Use an existing campaign map or an uploaded image.',
  generic: 'Use a ready-to-play textured floor, no map upload required.',
  none: 'No map prepared: fight on plain stone.',
};
const choiceStyle = selected => ({
  border: selected ? '1px solid var(--guild-accent, #F2994A)' : '1px solid var(--guild-line, #474a53)',
  background: 'var(--guild-bg, #191b20)',
  color: selected ? 'var(--guild-accent, #F2994A)' : 'var(--guild-text, #f5f1ed)',
  cursor: 'pointer',
});
const tileButton = selected => ({
  ...choiceStyle(selected),
  display: 'grid', gap: 6, padding: 7, minWidth: 0, textAlign: 'left', borderRadius: 6,
});
const previewStyle = texture => ({
  minHeight: 68, borderRadius: 4, border: '1px solid rgba(201,210,230,.25)',
  ...texture,
});
const modeStyle = selected => ({
  ...choiceStyle(selected),
  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, minWidth: 0,
  fontSize: 13, padding: '8px 10px', minHeight: 46, borderRadius: 8,
});

/**
 * Accessible, shared encounter-builder and Live-Review battlefield picker.
 * Presentation only: callers own persistence and must decide whether they
 * are editing a saved encounter or an uncommitted live review.
 */
export default function BattlefieldPicker({
  mode = 'none',
  terrainType = 'stone',
  mapId = '',
  maps = [],
  onModeChange,
  onTerrainChange,
  onMapIdChange,
  compact = false,
}) {
  const selectedMode = ['saved', 'generic', 'none'].includes(mode) ? mode : 'none';
  const terrain = normaliseCombatTerrain(terrainType);
  const selectedMap = maps.find(item => String(item.id) === String(mapId)) || null;
  const image = selectedMap?.map_url || selectedMap?.background_url
    || selectedMap?.background_image || selectedMap?.image_url || selectedMap?.image_data || '';
  return (
    <section aria-label="Encounter battlefield" data-testid="battlefield-picker"
      style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 10, color: 'var(--guild-text, #FFFFFF)' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%, 146px),1fr))', gap: 7 }}
        role="group" aria-label="Battlefield source">
        {[
          ['saved','Saved battle map'],
          ['generic','Generic textured floor'],
          ['none','Plain stone floor'],
        ].map(([value,label]) => (
          <button key={value} type="button" onClick={() => onModeChange?.(value)}
            aria-pressed={selectedMode===value} style={modeStyle(selectedMode===value)}>
            {selectedMode === value && <Check size={15} aria-hidden="true" />}{label}
          </button>
        ))}
      </div>
      <span style={{ color: 'var(--guild-muted, #c5c6cd)', fontSize: 13 }}>{info[selectedMode]}</span>
      {selectedMode === 'saved' && (
        <div style={{ display: 'grid', gap: 8 }}>
          <label style={{ display: 'grid', gap: 5, fontSize: 12 }}>
            Campaign battle map
            <select aria-label="Saved battlefield map" value={mapId} onChange={event => onMapIdChange?.(event.target.value)}
              style={{ minWidth: 0, width: '100%', minHeight: 44, padding: 10, fontSize: 16, background: 'var(--guild-bg, #0A2342)', color: 'var(--guild-text, #FFFFFF)', border: '1px solid rgba(201,210,230,.32)', borderRadius: 6 }}>
              <option value="">{compact ? 'Choose a saved map' : 'Use an uploaded map below, or choose a map'}</option>
              {maps.map(item => <option key={item.id} value={String(item.id)}>{item.name || 'Untitled map'}</option>)}
              {mapId && !selectedMap && <option value={mapId}>Previously linked map</option>}
            </select>
          </label>
          {selectedMap && (
            <div aria-label="Saved battlefield preview" style={{ ...previewStyle({}), minHeight: compact ? 64 : 132, overflow: 'hidden', display: 'grid', placeItems: 'center', background: '#343a44' }}>
              {image
                ? <img src={image} alt={selectedMap.name || 'Saved map preview'} style={{ maxWidth: '100%', maxHeight: 210, objectFit: 'contain' }} />
                : <span style={{ padding: 12, textAlign: 'center', overflowWrap: 'anywhere' }}>{selectedMap.name || 'Untitled map'}
                  {selectedMap.width > 0 && selectedMap.height > 0 && <small style={{ display: 'block' }}>
                    {selectedMap.width} × {selectedMap.height} squares
                    {selectedMap.feet_per_square > 0 && ` · ${selectedMap.feet_per_square} ft per square`}
                  </small>}</span>}
            </div>
          )}
        </div>
      )}
      {selectedMode !== 'saved' && (
        <div style={previewStyle({ ...genericCombatBackdropStyle(selectedMode==='none'?'stone':terrain), backgroundSize: '24px 24px, 24px 24px, 96px 96px' })}
          aria-label={'Battlefield preview: '+(selectedMode==='none'?'stone':terrain)}
          data-testid="battlefield-texture-preview" data-rq-texture="" />
      )}
      {selectedMode === 'generic' && (
        <div role="group" aria-label="Generic terrain textures"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(min(100%, '+(compact?'104':'116')+'px),1fr))', gap: 8 }}>
          {GENERIC_COMBAT_TERRAINS.map(item => (
            <button key={item.id} type="button" style={tileButton(item.id === terrain)}
              onClick={() => onTerrainChange?.(item.id)} aria-pressed={item.id === terrain}
              aria-label={item.label} data-testid={'terrain-choice-'+item.id}>
              <span aria-hidden="true" data-rq-texture="" style={previewStyle({ minHeight: compact ? 40 : 68, ...genericCombatBackdropStyle(item.id), backgroundSize: '20px 20px, 20px 20px, 80px 80px' })} />
              <strong style={{ fontSize: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 3 }}>
                {item.label}{item.id === terrain && <Check size={14} aria-hidden="true" />}
              </strong>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
