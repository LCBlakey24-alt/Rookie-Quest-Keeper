import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronRight, Flag, FileText, Grid, Map, MapPin, Search, Undo2, Users } from 'lucide-react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';

const rq = {
  bg: 'var(--rq-bg-main)', panel: 'var(--rq-bg-panel)', card: 'var(--rq-card)', red: 'var(--rq-accent-primary)',
  text: 'var(--rq-text-primary)', soft: 'var(--rq-text-primary)', muted: 'var(--rq-text-primary)', line: 'var(--rq-border-default)',
};
const safeArray = value => Array.isArray(value) ? value : [];
const norm = value => String(value || '').trim().toLowerCase();

// Visits use the timeline's own "Location Discovered" type, so they are
// labelled and filterable there like any other entry.
export const VISIT_EVENT_TYPE = 'location';

/** Location ids the party's timeline already records as visited. */
export function visitedLocationIds(events) {
  return new Set(safeArray(events)
    .filter(event => (event?.type || event?.event_type) === VISIT_EVENT_TYPE && event?.related_location_id)
    .map(event => event.related_location_id));
}

export default function LiveMapsPanel({ campaignId, focus, onOpenRoster, onNote }) {
  const [locations, setLocations] = useState([]);
  const [maps, setMaps] = useState([]);
  const [search, setSearch] = useState('');
  const [expandedLocationId, setExpandedLocationId] = useState('');
  const [focusedLocation, setFocusedLocation] = useState(null);
  const [missingFocus, setMissingFocus] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadErrors, setLoadErrors] = useState([]);
  // "Mark visited" adds a timeline entry the players can see, so it is
  // confirmed first and can be undone straight after.
  const [visited, setVisited] = useState(() => new Set());
  const [confirmVisitId, setConfirmVisitId] = useState('');
  const [lastVisit, setLastVisit] = useState(null);
  const [visitBusy, setVisitBusy] = useState(false);
  const currentCampaign = useRef(campaignId);
  currentCampaign.current = campaignId;

  useEffect(() => {
    setVisited(new Set());
    setConfirmVisitId('');
    setLastVisit(null);
    setVisitBusy(false);
    if (!campaignId) return undefined;
    let live = true;
    apiClient.get(`/campaigns/${campaignId}/timeline`, { params: { has_location: true } })
      .then(response => { if (live) setVisited(visitedLocationIds(response?.data?.events)); })
      .catch(() => { /* the Visited marks are a convenience; the list still works */ });
    return () => { live = false; };
  }, [campaignId]);

  const markVisited = async location => {
    const forCampaign = campaignId;
    setVisitBusy(true);
    try {
      const response = await apiClient.post(`/campaigns/${forCampaign}/timeline`, {
        type: VISIT_EVENT_TYPE,
        title: `Visited ${location.name || 'a location'}`,
        related_location_id: location.id,
      });
      if (currentCampaign.current !== forCampaign) return;
      setVisited(prev => new Set([...prev, location.id]));
      setLastVisit({ eventId: response?.data?.id || '', location });
      setConfirmVisitId('');
      toast.success(`${location.name || 'Location'} added to the party's timeline`);
    } catch (error) {
      if (currentCampaign.current === forCampaign) toast.error(error?.response?.data?.detail || 'Could not add it to the timeline. Nothing was changed.');
    } finally {
      if (currentCampaign.current === forCampaign) setVisitBusy(false);
    }
  };

  const undoVisit = async () => {
    if (!lastVisit?.eventId) return;
    const forCampaign = campaignId;
    const { eventId, location } = lastVisit;
    setVisitBusy(true);
    try {
      await apiClient.delete(`/campaigns/${forCampaign}/timeline/${eventId}`);
      if (currentCampaign.current !== forCampaign) return;
      setVisited(prev => { const next = new Set(prev); next.delete(location.id); return next; });
      setLastVisit(null);
      toast.success('Removed from the timeline');
    } catch (error) {
      if (currentCampaign.current === forCampaign) toast.error('Could not undo. The timeline entry is still there.');
    } finally {
      if (currentCampaign.current === forCampaign) setVisitBusy(false);
    }
  };

  useEffect(() => {
    if (!campaignId) return;
    let active = true;
    const load = async () => {
      setLoading(true);
      setSearch('');
      setExpandedLocationId('');
      setFocusedLocation(null);
      setMissingFocus(false);
      setLoadErrors([]);
      setLocations([]);
      setMaps([]);
      try {
        const [locationResult, mapResult] = await Promise.allSettled([
          apiClient.get(`/campaigns/${campaignId}/locations`),
          apiClient.get(`/campaigns/${campaignId}/maps`),
        ]);
        if (!active) return;
        const errors = [];
        const records = (result, label) => {
          const rows = result.value?.data;
          if (Array.isArray(rows) && rows.every(row => row?.id && (!row.campaign_id || row.campaign_id === campaignId))) return rows;
          errors.push(label + ' could not be loaded');
          return [];
        };
        const loadedLocations = records(locationResult, 'Locations');
        const loadedMaps = records(mapResult, 'Battle maps');
        setLocations(loadedLocations);
        setMaps(loadedMaps);
        setLoadErrors(errors);
        if (errors.length) toast.error(errors.join(' · '));

        if (focus?.id) {
          const match = loadedLocations.find(item => item.id === focus.id);
          if (match) {
            setFocusedLocation(match);
            setExpandedLocationId(match.id);
          } else if (Array.isArray(locationResult.value?.data)) {
            setMissingFocus(true);
          }
        } else if (focus?.name) {
          // Older links only have a name. Let the GM choose between duplicates.
          const matches = loadedLocations.filter(item => norm(item.name) === norm(focus.name));
          if (matches.length === 1) {
            setFocusedLocation(matches[0]);
            setExpandedLocationId(matches[0].id);
          } else {
            setSearch(focus.name);
          }
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => { active = false; };
  }, [campaignId, focus]);

  const filteredLocations = useMemo(() => {
    const term = norm(search);
    const sorted = [...locations].sort((a, b) => {
      if (focusedLocation?.id === a.id) return -1;
      if (focusedLocation?.id === b.id) return 1;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
    if (!term) return sorted;
    return sorted.filter(item => [item.name, item.location_type, item.type, item.description, item.notes].some(value => norm(value).includes(term)));
  }, [focusedLocation, locations, search]);

  const filteredMaps = useMemo(() => {
    const term = norm(search);
    if (!term) return maps;
    return maps.filter(item => [item.name, item.description].some(value => norm(value).includes(term)));
  }, [maps, search]);

  if (loading) return <div style={emptyStyle}>Loading locations and maps…</div>;

  return (
    <div data-testid="live-maps-panel" style={shellStyle}>
      {loadErrors.length > 0 && (
        <div data-testid="live-maps-load-warning" style={warningStyle}>
          <AlertTriangle size={15} />
          <span><strong>Some campaign data failed to load.</strong> {loadErrors.join(' · ')}. Empty lists below may be incomplete.</span>
        </div>
      )}
      {missingFocus && <p role="status">The selected location is unavailable. Choose another from the list.</p>}
      <label style={searchStyle}><Search size={15} /><input value={search} aria-label="Find a location or battle map" onChange={event => { setSearch(event.target.value); setFocusedLocation(null); setMissingFocus(false); }} placeholder="Find a location or battle map" style={searchInputStyle} /></label>

      <section style={sectionStyle}>
        <div style={sectionHeaderStyle}><span><MapPin size={14} /> Locations</span><strong>{filteredLocations.length}</strong></div>
        <div style={listStyle}>
          {filteredLocations.length === 0 && <div style={emptyStyle}>No matching locations.</div>}
          {filteredLocations.map(location => {
            const open = expandedLocationId === location.id;
            const focused = focusedLocation?.id === location.id;
            return (
              <article key={location.id} style={cardStyle(focused)}>
                <button type="button" onClick={() => setExpandedLocationId(open ? '' : location.id)} style={cardHeaderStyle}>
                  <span>{open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</span>
                  <span style={{ minWidth: 0, textAlign: 'left' }}><strong style={titleStyle}>{location.name || 'Unnamed Location'}</strong><span style={metaStyle}>{location.location_type || location.type || 'Location'}</span></span>
                  <span style={{ display: 'inline-flex', gap: 4 }}>
                    {visited.has(location.id) && <span style={visitedPillStyle} data-testid={`visited-pill-${location.id}`}><Check size={10} /> Visited</span>}
                    {focused && <span style={focusPillStyle}>Focused</span>}
                  </span>
                </button>
                {open && (
                  <div style={bodyStyle}>
                    {(location.description || location.notes) && <div style={detailStyle}>{location.description || location.notes}</div>}
                    <div style={actionsStyle}>
                      <button type="button" disabled={!onOpenRoster} onClick={() => onOpenRoster({ id: location.id, name: location.name })} style={actionStyle}><Users size={13} /> NPCs Here</button>
                      <button type="button" disabled={!onNote} onClick={() => onNote(`${location.name || 'Location'}: `)} style={actionStyle}><FileText size={13} /> Quick Note</button>
                      {!visited.has(location.id) && (
                        <button type="button" onClick={() => setConfirmVisitId(location.id)} style={actionStyle} data-testid={`mark-visited-${location.id}`} disabled={visitBusy}>
                          <Flag size={13} /> Mark Visited
                        </button>
                      )}
                    </div>
                    {confirmVisitId === location.id && (
                      <div role="group" aria-label="Confirm visited" style={confirmStyle} data-testid="visit-confirm">
                        <span>Add “Visited {location.name || 'this location'}” to the timeline your players can see?</span>
                        <span style={{ display: 'flex', gap: 4 }}>
                          <button type="button" onClick={() => markVisited(location)} disabled={visitBusy} style={actionStyle} data-testid="visit-confirm-yes">Add to timeline</button>
                          <button type="button" onClick={() => setConfirmVisitId('')} disabled={visitBusy} style={actionStyle}>Cancel</button>
                        </span>
                      </div>
                    )}
                    {lastVisit?.location?.id === location.id && lastVisit.eventId && (
                      <div style={confirmStyle} data-testid="visit-undo-row">
                        <span>Added to the party's timeline.</span>
                        <button type="button" onClick={undoVisit} disabled={visitBusy} style={actionStyle} data-testid="visit-undo"><Undo2 size={13} /> Undo</button>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>

      <details style={detailsStyle} open={filteredLocations.length === 0 && filteredMaps.length > 0 ? true : undefined}>
        <summary style={summaryStyle}><Map size={14} /> Battle Maps <span style={countStyle}>{filteredMaps.length}</span></summary>
        <div style={mapGridStyle}>
          {filteredMaps.length === 0 && <div style={emptyStyle}>No matching battle maps.</div>}
          {filteredMaps.map(map => (
            <article key={map.id} style={mapCardStyle}>
              <span style={mapIconStyle}><Grid size={17} /></span>
              <span style={{ minWidth: 0 }}><strong style={titleStyle}>{map.name || 'Untitled Map'}</strong><span style={metaStyle}>{map.width || 20}×{map.height || 15} · {safeArray(map.objects).length} objects · {safeArray(map.walls).length} walls</span></span>
            </article>
          ))}
        </div>
      </details>
    </div>
  );
}

const shellStyle = { display: 'grid', gap: 7, color: rq.text };
const warningStyle = { minHeight: 42, display: 'grid', gridTemplateColumns: '18px minmax(0,1fr)', alignItems: 'start', gap: 7, background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.45)', color: rq.soft, padding: 8, fontSize: 10, lineHeight: 1.4 };
const searchStyle = { minHeight: 40, display: 'flex', alignItems: 'center', gap: 7, background: rq.bg, border: `1px solid ${rq.line}`, color: rq.muted, padding: '0 9px' };
const searchInputStyle = { flex: 1, minWidth: 0, minHeight: 38, border: 0, outline: 0, background: 'transparent', color: rq.text, fontSize: 12 };
const sectionStyle = { display: 'grid', gap: 5 };
const sectionHeaderStyle = { minHeight: 30, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, color: rq.muted, fontSize: 9, textTransform: 'uppercase', letterSpacing: '0.08em' };
const listStyle = { display: 'grid', gap: 4 };
const cardStyle = focused => ({ background: rq.panel, border: `1px solid ${focused ? rq.red : rq.line}`, borderLeft: focused ? `4px solid ${rq.red}` : `1px solid ${rq.line}` });
const cardHeaderStyle = { width: '100%', minHeight: 46, border: 0, background: rq.card, color: rq.text, padding: '6px 8px', display: 'grid', gridTemplateColumns: '20px minmax(0,1fr) auto', alignItems: 'center', gap: 5, cursor: 'pointer' };
const titleStyle = { display: 'block', color: rq.text, fontSize: 11, fontWeight: 950, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const metaStyle = { display: 'block', color: rq.muted, fontSize: 9, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const focusPillStyle = { minHeight: 21, border: `1px solid ${rq.red}`, background: 'rgba(208,0,0,0.14)', color: rq.text, padding: '0 5px', display: 'inline-flex', alignItems: 'center', fontSize: 8, fontWeight: 950 };
const visitedPillStyle = { minHeight: 21, border: `1px solid ${rq.line}`, color: rq.text, padding: '0 5px', display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 8, fontWeight: 900 };
const confirmStyle = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6, background: rq.bg, border: `1px solid ${rq.line}`, padding: 7, fontSize: 10, lineHeight: 1.4 };
const bodyStyle = { display: 'grid', gap: 6, padding: 7, borderTop: `1px solid ${rq.line}` };
const detailStyle = { background: rq.bg, color: rq.soft, padding: 7, fontSize: 10, lineHeight: 1.4, maxHeight: 120, overflowY: 'auto' };
const actionsStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(110px,1fr))', gap: 4 };
const actionStyle = { minHeight: 44, border: `1px solid ${rq.line}`, background: rq.bg, color: rq.text, padding: '0 7px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5, cursor: 'pointer', fontSize: 9, fontWeight: 900 };
const detailsStyle = { background: rq.panel, border: `1px solid ${rq.line}` };
const summaryStyle = { minHeight: 38, padding: '0 9px', display: 'flex', alignItems: 'center', gap: 6, color: rq.soft, cursor: 'pointer', listStyle: 'none', fontSize: 10, fontWeight: 900 };
const countStyle = { marginLeft: 'auto', color: rq.muted, fontSize: 9 };
const mapGridStyle = { padding: 7, borderTop: `1px solid ${rq.line}`, display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: 4 };
const mapCardStyle = { minHeight: 43, background: rq.bg, border: `1px solid ${rq.line}`, padding: '5px 7px', display: 'grid', gridTemplateColumns: '28px minmax(0,1fr)', alignItems: 'center', gap: 6 };
const mapIconStyle = { width: 26, height: 26, display: 'grid', placeItems: 'center', background: rq.card, color: rq.red };
const emptyStyle = { minHeight: 65, display: 'grid', placeItems: 'center', background: rq.panel, border: `1px dashed ${rq.line}`, color: rq.muted, fontSize: 10, textAlign: 'center', padding: 10 };
