import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Pin, PinOff, Search } from 'lucide-react';
import { ALL_KINDS, finderMatches, FINDER_KINDS } from '@/lib/campaignRecords';
import { persistLivePlayHandoff } from '@/lib/livePlayHandoffs';
import CampaignRecordPreview, { RECORD_ICONS } from './CampaignRecordPreview';
import useCampaignFinder from './useCampaignFinder';
import { canPin, changePin, pinKey, readPins, sameRecord } from './liveFinderPins';
import './LiveCampaignFinder.css';


/**
 * Tell the Live Play tool which record to open, using the hand-offs those
 * tools already read once on load. Only the GM's own view changes.
 */
export function handOffRecord(storage, campaignId, record) {
  // Names are only for older records without IDs. A name fallback can
  // otherwise select a different place before the requested ID is found.
  if (record.kind === 'npc') {
    persistLivePlayHandoff(storage, `gm.liveNpcSearch.${campaignId}`, record.id ? '' : record.name);
    persistLivePlayHandoff(storage, `gm.liveNpcFocus.${campaignId}`, record.id || '');
  } else if (record.kind === 'location') {
    persistLivePlayHandoff(storage, `gm.liveLocationFocus.${campaignId}`, JSON.stringify(record.id ? { id: record.id } : { name: record.name }));
  } else if (record.kind === 'quest' && record.id) {
    persistLivePlayHandoff(storage, `gm.liveQuestFocus.${campaignId}`, record.id);
  }
  return FINDER_KINDS[record.kind]?.liveTool;
}

/** Options for the Live Play tool: open the selected record without persisting it. */
export function toolOptionsFor(record) {
  if (record.kind === 'handout' && record.id) return { handoutId: record.id };
  return record.kind === 'encounter' && record.id ? { encounterId: record.id } : {};
}

/**
 * "Find in campaign" on the Live Play run screen: type part of a name and
 * open that NPC, place, quest, encounter or handout straight away. Records are only read.
 */
export default function LiveCampaignFinder(props) {
  const storageKey = pinKey(props.campaignId);
  return <Finder key={storageKey || props.campaignId} storageKey={storageKey} {...props} />;
}

function readPinState(storageKey) {
  try { return { pins: readPins(storageKey) }; }
  catch { return { pins: [], pinError: 'Could not read pins on this device.' }; }
}

function Finder({ campaignId, onOpenTool, storageKey }) {
  const [preview, setPreview] = useState(null);
  const [limit, setLimit] = useState(6);
  const [query, setQuery] = useState('');
  const [pinState, setPinState] = useState(() => readPinState(storageKey));
  const { pins, pinError } = pinState;
  const inputRef = React.useRef(null);
  const searching = query.trim().length >= 2;
  const pinnedKinds = useMemo(() => [...new Set(pins.map(pin => pin.kind))], [pins]);
  const { records, lists, pending, notice, retry } = useCampaignFinder(campaignId, searching ? ALL_KINDS : pinnedKinds);
  const found = useMemo(() => searching ? finderMatches(records, query, limit + 1) : [], [searching, records, query, limit]);
  const matches = found.slice(0, limit);
  const returnFocus = React.useRef(false);
  useEffect(() => {
    if (!preview && returnFocus.current) {
      inputRef.current?.focus();
      returnFocus.current = false;
    }
  }, [preview]);
  const shortcuts = useMemo(() => pins.flatMap(pin => {
    const rows = lists[pin.kind]?.rows;
    if (!rows) return [];
    return [rows.find(row => sameRecord(row, pin)) || { ...pin, unavailable: true, name: 'Unavailable' }];
  }), [pins, lists]);

  useEffect(() => {
    if (!storageKey) return undefined;
    const refresh = event => {
      if (event.key && event.key !== storageKey) return;
      setPinState(readPinState(storageKey));
    };
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [storageKey]);

  const togglePin = (record, pinned) => {
    try {
      setPinState({ pins: changePin(storageKey, campaignId, record, pinned) });
      if (searching && !pinned) setQuery('');
      if (!searching || !pinned) inputRef.current?.focus({ preventScroll: true });
    } catch {
      setPinState({ pins, pinError: 'Could not save pins on this device.' });
    }
  };

  const shown = searching ? matches : shortcuts;
  const open = (record) => {
    if (pinKey(campaignId) !== storageKey) return;
    if (record.preview) {
      returnFocus.current = true;
      setPreview(record);
      return;
    }
    let storage = null;
    try { storage = window.localStorage; } catch { /* private mode */ }
    const tool = handOffRecord(storage, campaignId, record);
    setQuery('');
    onOpenTool?.(tool, toolOptionsFor(record));
  };

  return (
    <section className="rqk-live-finder" aria-label="Find in campaign" data-testid="live-campaign-finder">
      {preview ? (
        <CampaignRecordPreview record={preview} offline={lists[preview.kind]?.offline} onBack={() => setPreview(null)} />
      ) : <>
      <label className="rqk-live-finder__search">
        <Search size={17} aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={event => { setQuery(event.target.value); setLimit(6); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') setQuery('');
            if (event.key === 'Enter' && matches[0] && !pending) { event.preventDefault(); open(matches[0]); }
          }}
          placeholder="Find in campaign"
          aria-label="Find in campaign"
          autoComplete="off"
        />
      </label>
      {pinError && <p role="alert" className="rqk-live-finder__note">{pinError}</p>}
      {(searching || pins.length > 0) && (
        <>
          {!searching && <strong className="rqk-live-finder__note">Pinned on this device</strong>}
          {notice && (
            <div className="rqk-live-finder__notice" role="status">
              <span>{notice}</span>
              <button type="button" onClick={retry}>Retry</button>
            </div>
          )}
          <div className="rqk-live-finder__results" data-pinned={!searching} aria-live="polite">
            {shown.map(record => {
              const Icon = RECORD_ICONS[record.kind];
              const pinned = pins.some(pin => sameRecord(pin, record));
              const PinIcon = pinned ? PinOff : Pin;
              const kind = FINDER_KINDS[record.kind];
              const action = pinned ? 'Unpin' : 'Pin';
              const duplicates = shown.filter(item => item.kind === record.kind && item.name === record.name);
              const label = duplicates.length > 1
                ? `${kind.label} ${duplicates.indexOf(record) + 1} of ${duplicates.length}`
                : kind.label;
              return (
                <div key={JSON.stringify([record.kind, record.id || record.name])} className="rqk-live-finder__row">
                  <button
                    type="button"
                    className="rqk-live-finder__result"
                    onClick={() => open(record)}
                    disabled={record.unavailable}
                    data-testid={`live-find-${record.kind}-${record.kind === 'note' ? record.id : record.name}`}
                  >
                    <Icon size={16} aria-hidden="true" />
                    <strong>{record.name}</strong>
                    <small>{label}</small>
                    <ArrowRight size={15} aria-hidden="true" />
                  </button>
                  {storageKey && canPin(record) && (
                    <button
                      type="button"
                      className="rqk-live-finder__pin"
                      data-active={pinned}
                      aria-label={`${action} ${record.name} (${label})`}
                      title={pinned ? 'Unpin' : 'Pin on this device'}
                      onClick={() => togglePin(record, pinned)}
                    >
                      <PinIcon size={16} aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {found.length > limit && <button type="button" className="campaign-button" style={{ minHeight: 44 }}
            onClick={() => setLimit(value => value + 6)}>Show more matches</button>}
          {pending && <p role="status" className="rqk-live-finder__note">Looking up campaign records…</p>}
          {searching && !pending && !notice && !matches.length && (
            <p role="status" className="rqk-live-finder__note">Nothing in this campaign matches “{query.trim()}”.</p>
          )}
        </>
      )}
      </>}
    </section>
  );
}
