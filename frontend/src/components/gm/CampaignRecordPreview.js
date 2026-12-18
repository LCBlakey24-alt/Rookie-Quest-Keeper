import React, { useEffect, useRef } from 'react';
import { ArrowLeft, FileText, LockKeyhole, Map as MapIcon, MapPin, NotebookPen, Package, ScrollText, Swords, UserRound } from 'lucide-react';
import MapCanvas from '@/components/MapBuilder/MapCanvas';
import { FINDER_KINDS } from '@/lib/campaignRecords';
import './CampaignRecordPreview.css';

export const RECORD_ICONS = {
  npc: UserRound, location: MapPin, quest: ScrollText, encounter: Swords, handout: FileText,
  item: Package, customItem: Package, map: MapIcon, note: NotebookPen,
};

function BattleMap({ map }) {
  const { width, height, feet_per_square: feet } = map;
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 150)) {
    return <p>Map preview unavailable for these dimensions.</p>;
  }
  // Only draw saved terrain and embedded artwork. Do not contact remote image hosts.
  const source = map.background_image || map.image_data;
  const embedded = typeof source === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(source);
  const rows = list => Array.isArray(list) ? list.filter(Boolean) : [];
  const data = {
    width, height, walls: rows(map.walls), doors: rows(map.doors),
    terrain: Array.isArray(map.terrain) ? map.terrain : [],
    background_image: embedded ? source : '',
  };
  const tokens = rows(map.tokens).map(({ x, y, name, isEnemy, isAlly }) => ({
    x, y, name: String(name || ''), isEnemy, isAlly,
  }));
  return <>
    <p>{width} × {height} squares{feet > 0 && ` · ${feet} ft per square`}</p>
    <div className="rqk-record-map" role="img" aria-label={`Saved layout of ${map.name}`}
      style={{ aspectRatio: width / height, maxWidth: `${Math.round(48 * width / height)}dvh` }}>
      <MapCanvas mapData={data} tokens={tokens} showGrid gridSize={16} fitPreview />
    </div>
    {source && !embedded && <p>External artwork hidden in preview.</p>}
  </>;
}

function ItemDetails({ item }) {
  const properties = Array.isArray(item.properties) ? item.properties.join(', ') : item.properties;
  const facts = [
    String(item.item_type || '').replace(/_/g, ' '), item.rarity, item.quantity != null && `Qty ${item.quantity}`,
    item.value, item.weight > 0 && `${item.weight} lb`, item.is_magical && 'Magical',
    (item.attunement_required || item.attunement) && 'Requires attunement',
    item.attuned_to && `Attuned to ${item.attuned_to}`,
    item.damage_dice && [item.damage_dice, item.damage_type].filter(Boolean).join(' '),
    item.attack_bonus && `Attack ${item.attack_bonus > 0 ? '+' : ''}${item.attack_bonus}`,
    item.ac_bonus && `AC ${item.ac_bonus > 0 ? '+' : ''}${item.ac_bonus}`,
  ].filter(Boolean);
  return <>
    {!!facts.length && <ul>{facts.map((fact, index) => <li key={index}>{fact}</li>)}</ul>}
    {item.description && <p>{item.description}</p>}
    {properties && <p>{properties}</p>}
    {item.notes && <p><strong>GM notes</strong><br />{item.notes}</p>}
  </>;
}

export default function CampaignRecordPreview({ record, onBack, offline }) {
  const back = useRef(null);
  useEffect(() => { back.current?.focus(); }, []);
  const { kind, preview, name } = record;
  return (
    <section className="rqk-record-preview" aria-label="GM quick view" onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); onBack(); }
    }}>
      <header>
        <button type="button" ref={back} onClick={onBack}><ArrowLeft size={16} aria-hidden />Results</button>
        <span><LockKeyhole size={14} aria-hidden />GM view</span>
      </header>
      <div className="rqk-record-body" tabIndex={0} role="region" aria-label={FINDER_KINDS[kind].label}>
        <small>{FINDER_KINDS[kind].label}{offline && ' · Offline copy'}</small>
        {kind !== 'note' && <h3>{name}</h3>}
        {kind === 'map' ? <BattleMap map={preview} /> : kind === 'note' ?
          <p>{preview.content}</p> : <ItemDetails item={preview} />}
      </div>
    </section>
  );
}
