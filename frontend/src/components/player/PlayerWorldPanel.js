import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MapPin, RefreshCw, Users } from 'lucide-react';
import apiClient from '@/lib/apiClient';
import './PlayerQuestsPanel.css';
import './PlayerWorldPanel.css';

// The server already reduces these to player-safe fields; keep only those here
// too, so a misbehaving or older backend can never put GM text on screen.
function safeNpc(item) {
  return {
    id: String(item?.id || ''),
    name: typeof item?.name === 'string' && item.name ? item.name : 'Unnamed NPC',
    portrait_url: typeof item?.portrait_url === 'string' ? item.portrait_url : '',
    player_summary: typeof item?.player_summary === 'string' ? item.player_summary : '',
  };
}

function safeLocation(item) {
  return {
    id: String(item?.id || ''),
    name: typeof item?.name === 'string' && item.name ? item.name : 'Unnamed place',
    location_type: typeof item?.location_type === 'string' ? item.location_type : '',
    player_summary: typeof item?.player_summary === 'string' ? item.player_summary : '',
  };
}

function nice(value = '') {
  return String(value || '').replace(/_/g, ' ').replace(/\b\w/g, char => char.toUpperCase());
}

async function loadList(path, normalise) {
  const response = await apiClient.get(path);
  if (!Array.isArray(response.data)) throw new Error('Unexpected response');
  return response.data.filter(item => item && typeof item === 'object').map(normalise);
}

export default function PlayerWorldPanel({ campaignId }) {
  const requestRef = useRef(0);
  const [npcs, setNpcs] = useState(null);
  const [locations, setLocations] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState([]);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    setLoading(true);
    const [npcResult, locationResult] = await Promise.allSettled([
      loadList(`/player/campaign/${campaignId}/npcs`, safeNpc),
      loadList(`/player/campaign/${campaignId}/locations`, safeLocation),
    ]);
    if (request !== requestRef.current) return;
    const failures = [];
    if (npcResult.status === 'fulfilled') setNpcs(npcResult.value); else failures.push('people');
    if (locationResult.status === 'fulfilled') setLocations(locationResult.value); else failures.push('places');
    setFailed(failures);
    setLoading(false);
  }, [campaignId]);

  useEffect(() => {
    load();
    return () => { requestRef.current += 1; };
  }, [load]);

  if (loading && npcs === null && locations === null) {
    return <section className="player-quests-panel"><p className="player-quests-empty">Loading people and places…</p></section>;
  }

  return (
    <section className="player-quests-panel" aria-label="People and places the party knows">
      <header className="player-quests-header">
        <div>
          <span>What the party knows</span>
          <h2>People &amp; places</h2>
          <p>Characters and places your GM has introduced to the party.</p>
        </div>
        <button type="button" onClick={load} disabled={loading} className="player-quests-refresh">
          <RefreshCw size={15} aria-hidden="true" /> {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </header>

      {failed.length > 0 && <div role="status" className="player-quests-warning">
        Could not load {failed.join(' or ')}. Previously loaded entries remain visible where available.
      </div>}

      <section className="player-quests-group" aria-label="People">
        <h3>People</h3>
        {npcs === null ? null : npcs.length === 0
          ? <EmptyState icon={Users} title="No one has been introduced yet." hint="When your GM introduces someone, they will appear here." />
          : <div className="player-world-list">{npcs.map(npc => <NpcCard key={npc.id || npc.name} npc={npc} />)}</div>}
      </section>

      <section className="player-quests-group" aria-label="Places">
        <h3>Places</h3>
        {locations === null ? null : locations.length === 0
          ? <EmptyState icon={MapPin} title="No places have been revealed yet." hint="When your GM reveals a place, it will appear here." />
          : <div className="player-world-list">{locations.map(location => <LocationCard key={location.id || location.name} location={location} />)}</div>}
      </section>
    </section>
  );
}

function EmptyState({ icon: Icon, title, hint }) {
  return (
    <div className="player-quests-empty">
      <Icon size={22} aria-hidden="true" />
      <strong>{title}</strong>
      <span>{hint}</span>
    </div>
  );
}

function NpcCard({ npc }) {
  return (
    <article className="player-world-card">
      {npc.portrait_url
        ? <img className="player-world-portrait" src={npc.portrait_url} alt="" loading="lazy" />
        : <span className="player-world-portrait is-placeholder" aria-hidden="true"><Users size={18} /></span>}
      <div className="player-world-copy">
        <h4>{npc.name}</h4>
        {npc.player_summary && <p>{npc.player_summary}</p>}
      </div>
    </article>
  );
}

function LocationCard({ location }) {
  return (
    <article className="player-world-card">
      <span className="player-world-portrait is-placeholder" aria-hidden="true"><MapPin size={18} /></span>
      <div className="player-world-copy">
        <h4>{location.name}</h4>
        {location.location_type && <span className="player-world-type">{nice(location.location_type)}</span>}
        {location.player_summary && <p>{location.player_summary}</p>}
      </div>
    </article>
  );
}
