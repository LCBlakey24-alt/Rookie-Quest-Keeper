import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, FileText, MapPin, ScrollText, Search, Swords, UserRound } from 'lucide-react';
import { FINDER_KINDS, loadCampaignRecords } from '@/lib/campaignRecords';
import { persistLivePlayHandoff } from '@/lib/livePlayHandoffs';
import { mentionMatches } from '@/lib/mentions';
import './LiveCampaignFinder.css';

const ICONS = { npc: UserRound, location: MapPin, quest: ScrollText, encounter: Swords, handout: FileText };

/**
 * Tell the Live Play tool which record to open, using the hand-offs those
 * tools already read once on load. Only the GM's own view changes.
 */
export function handOffRecord(storage, campaignId, record) {
  if (record.kind === 'npc') {
    persistLivePlayHandoff(storage, `gm.liveNpcSearch.${campaignId}`, record.name);
    persistLivePlayHandoff(storage, `gm.liveNpcFocus.${campaignId}`, record.id || '');
  } else if (record.kind === 'location') {
    persistLivePlayHandoff(storage, `gm.liveLocationFocus.${campaignId}`, JSON.stringify({ id: record.id || '', name: record.name }));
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
export default function LiveCampaignFinder({ campaignId, onOpenTool }) {
  const [query, setQuery] = useState('');
  const [records, setRecords] = useState(null);
  const searching = query.trim().length >= 2;

  useEffect(() => {
    if (!searching || records || !campaignId) return undefined;
    let live = true;
    loadCampaignRecords(campaignId).then((index) => { if (live) setRecords(index); });
    return () => { live = false; };
  }, [searching, records, campaignId]);

  const matches = useMemo(() => (searching && records ? mentionMatches(records, query, 6) : []), [searching, records, query]);

  const open = (record) => {
    let storage = null;
    try { storage = window.localStorage; } catch { /* private mode */ }
    const tool = handOffRecord(storage, campaignId, record);
    setQuery('');
    onOpenTool?.(tool, toolOptionsFor(record));
  };

  return (
    <section className="rqk-live-finder" aria-label="Find in campaign" data-testid="live-campaign-finder">
      <label className="rqk-live-finder__search">
        <Search size={17} aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && matches[0]) { event.preventDefault(); open(matches[0]); } }}
          placeholder="Find an NPC, place, quest or encounter"
          aria-label="Find in campaign"
          autoComplete="off"
        />
      </label>
      {searching && (
        <div className="rqk-live-finder__results" role="status" aria-live="polite">
          {!records ? <p className="rqk-live-finder__note">Looking…</p>
            : matches.length === 0 ? <p className="rqk-live-finder__note">Nothing in this campaign matches “{query.trim()}”.</p>
              : matches.map((record) => {
                const Icon = ICONS[record.kind];
                return (
                  <button
                    key={`${record.kind}-${record.id || record.name}`}
                    type="button"
                    className="rqk-live-finder__result"
                    onClick={() => open(record)}
                    data-testid={`live-find-${record.kind}-${record.name}`}
                  >
                    <Icon size={16} aria-hidden="true" />
                    <strong>{record.name}</strong>
                    <small>{FINDER_KINDS[record.kind].label}</small>
                    <ArrowRight size={15} aria-hidden="true" />
                  </button>
                );
              })}
        </div>
      )}
    </section>
  );
}
