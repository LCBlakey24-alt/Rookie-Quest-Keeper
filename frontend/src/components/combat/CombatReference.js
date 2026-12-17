import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, FileText, Search, UserRound } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import NpcCompactStatBlock from '@/components/gm/NpcCompactStatBlock';
import apiClient from '@/lib/apiClient';
import { mentionMatches } from '@/lib/mentions';
import { currentCombatAccount } from './combatCheckpoint';
import '../gm/LiveCampaignFinder.css';
import './CombatReference.css';

const NPCS = { path: 'npcs', label: 'NPC', plural: 'NPCs', icon: UserRound };
const HANDOUTS = { path: 'handouts', label: 'Handout', plural: 'handouts', icon: FileText };

// Keep each list independent so the other one is usable while loading or offline.
function useRecords(campaignId, accountId, source) {
  const [attempt, setAttempt] = useState(0);
  const [list, setList] = useState(null);
  useEffect(() => {
    let active = true;
    async function read() {
      try {
        const response = await apiClient.get('/campaigns/' + campaignId + '/' + source.path);
        if (!active || currentCombatAccount() !== accountId) return;
        if (!Array.isArray(response.data)) throw new Error('Invalid campaign list');
        const entries = response.data.map(record => ({
          source, record, name: String(record.title || record.name || 'Untitled ' + source.label),
        }));
        setList({ entries, cached: response.rqkOffline });
      } catch {
        if (active) setList({ failed: true });
      }
    }
    read();
    return () => { active = false; };
  }, [campaignId, accountId, source, attempt]);
  return { ...list, source, retry: () => { setList(null); setAttempt(n => n + 1); } };
}

function Handout({ record, name }) {
  // Prep stores uploaded files as data URLs. Don't request arbitrary external
  // URLs or navigate to an attachment supplied by an imported record.
  const url = record.attachment_url || record.image_url;
  const label = record.attachment_name || name;
  return (
    <article>
      <h3>{name}</h3>
      {record.content && <p className="whitespace-pre-wrap">{record.content}</p>}
      {url && (/^data:image\/(png|jpe?g|gif|webp|avif);base64,/i.test(url)
        ? <img src={url} alt={label} />
        : /^data:audio\/[\w.+-]+;base64,/i.test(url)
          ? <audio controls preload="none" src={url} aria-label={label} />
          : /^data:application\/pdf;base64,/i.test(url)
            ? <a href={url} download={record.attachment_name || 'handout.pdf'}>Download PDF</a>
            : <p>Attachment preview unavailable here.</p>)}
      {!url && !record.content && <p>No text or attachment.</p>}
    </article>
  );
}

function ReferenceContents({ campaignId, accountId }) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(null);
  const npcs = useRecords(campaignId, accountId, NPCS);
  const handouts = useRecords(campaignId, accountId, HANDOUTS);
  const entries = [...(npcs.entries || []), ...(handouts.entries || [])];
  const matches = mentionMatches(entries, query, entries.length);

  if (selected) return (
    <>
      <button className="combat-reference__back" type="button" autoFocus onClick={() => setSelected(null)}>
        <ArrowLeft size={16} aria-hidden="true" /> Back to results
      </button>
      <div className="combat-reference__scroll" tabIndex={0}>
        {selected.source === NPCS
          ? <NpcCompactStatBlock npc={selected.record} allowRolls={false} />
          : <Handout {...selected} />}
      </div>
    </>
  );

  return (
    <>
      <label className="rqk-live-finder__search">
        <Search size={17} aria-hidden="true" />
        <input type="search" autoFocus autoComplete="off" aria-label="Search by name" placeholder="Search by name"
          value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <div className="combat-reference__scroll">
        {[npcs, handouts].map(({ source, entries: rows, cached, failed, retry }) => (
          <React.Fragment key={source.path}>
            {failed ? <p role="alert">Couldn’t load {source.plural}. <button type="button" onClick={retry}>Retry</button></p>
              : !rows ? <p role="status">Loading {source.plural}…</p>
                : cached && <p role="status">Showing offline {source.plural}.</p>}
          </React.Fragment>
        ))}
        {!matches.length && npcs.entries && handouts.entries && (
          <p role="status">{entries.length ? 'No matching names.' : 'No NPCs or handouts in this campaign yet.'}</p>
        )}
        {matches.map(entry => {
          const { source: { label, icon: Icon }, name, record } = entry;
          return (
            <button key={label + record.id} type="button" className="rqk-live-finder__result" onClick={() => setSelected(entry)}>
              <Icon size={16} aria-hidden="true" />
              <strong>{name}</strong><small>{label}</small>
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          );
        })}
      </div>
    </>
  );
}

// The lookup lives outside combat state and the Player Display. Closing it
// unmounts the records without navigating away or rebuilding the map.
export default function CombatReference({ campaignId, accountId }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const check = () => { if (currentCombatAccount() !== accountId) setOpen(false); };
    window.addEventListener('storage', check);
    return () => window.removeEventListener('storage', check);
  }, [open, accountId]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger type="button" aria-label="Find NPCs and handouts">
        <Search size={14} aria-hidden="true" /> Find
      </DialogTrigger>
      <DialogContent className="combat-reference">
        <header>
          <DialogTitle>NPCs &amp; handouts</DialogTitle>
          <DialogDescription>GM only · Nothing is shared with players.</DialogDescription>
        </header>
        {open && (accountId && currentCombatAccount() === accountId
          ? <ReferenceContents campaignId={campaignId} accountId={accountId} />
          : <p role="alert">Sign in again to view campaign records.</p>)}
      </DialogContent>
    </Dialog>
  );
}
