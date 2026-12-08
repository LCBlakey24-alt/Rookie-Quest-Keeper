import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Command, MapPin, ScrollText, Search, UserRound, X } from 'lucide-react';
import apiClient from '@/lib/apiClient';
import { buildMentionIndex, mentionMatches, MENTION_KINDS } from '@/lib/mentions';
import { findCampaignTools } from './campaignToolSearch';
import './CampaignToolFinder.css';

const RECORD_ICONS = { npc: UserRound, location: MapPin, quest: ScrollText };

/** Read-only: this campaign's NPCs, places and quests. A list that fails to load is just empty. */
async function loadCampaignRecords(campaignId) {
  const read = (path) => apiClient.get(`/campaigns/${campaignId}/${path}`)
    .then((response) => (Array.isArray(response.data) ? response.data : []))
    .catch(() => []);
  const [npcs, locations, quests] = await Promise.all([read('npcs'), read('locations'), read('quests')]);
  return buildMentionIndex({ npcs, locations, quests });
}

/**
 * One campaign-scoped doorway to every GM workspace, and to the NPCs, places
 * and quests in this campaign by name. Records are only read (once, when the
 * finder first opens); choosing one opens its existing tab.
 */
export default function CampaignToolFinder({ campaignId, campaignName, activeTab, onSelect }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const triggerRef = useRef(null);
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const [records, setRecords] = useState(null);
  const tools = useMemo(() => findCampaignTools(query), [query]);
  const recordMatches = useMemo(
    () => (records && query.trim().length >= 2 ? mentionMatches(records, query, 6) : []),
    [records, query],
  );
  const matches = useMemo(() => [
    ...tools.map((tab) => ({ key: `tool-${tab.id}`, tab: tab.id, tool: tab })),
    ...recordMatches.map((row) => ({ key: `record-${row.kind}-${row.id || row.name}`, tab: MENTION_KINDS[row.kind].tab, record: row })),
  ], [tools, recordMatches]);

  useEffect(() => {
    if (!open || records || !campaignId) return undefined;
    let live = true;
    loadCampaignRecords(campaignId).then((index) => { if (live) setRecords(index); });
    return () => { live = false; };
  }, [open, records, campaignId]);

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
    setActiveIndex(0);
    triggerRef.current?.focus();
  }, []);

  const select = item => {
    setOpen(false);
    setQuery('');
    setActiveIndex(0);
    onSelect(item.tab);
    triggerRef.current?.focus();
  };

  useEffect(() => {
    const onShortcut = event => {
      if (event.isComposing) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (open) close();
        else setOpen(true);
        return;
      }
      if (event.key === 'Escape' && open) {
        event.preventDefault();
        close();
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [open, close]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const trapFocus = event => {
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const controls = [...dialogRef.current.querySelectorAll('input:not([disabled]), button:not([disabled])')];
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', trapFocus);
    return () => window.removeEventListener('keydown', trapFocus);
  }, [open]);

  const onSearchKey = event => {
    if (!matches.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex(previous => (previous + 1) % matches.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex(previous => (previous - 1 + matches.length) % matches.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      select(matches[activeIndex] || matches[0]);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="campaign-button rqk-tool-finder-trigger"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Find a campaign tool"
        title="Find a GM tool (Ctrl+K)"
        data-testid="campaign-tool-finder-trigger"
      >
        <Search size={17} aria-hidden="true" />
        <span>Find a tool</span>
        <kbd aria-hidden="true">Ctrl K</kbd>
      </button>

      {open && createPortal(
        <div className="rqk-tool-finder-backdrop" role="presentation" onMouseDown={event => {
          if (event.target === event.currentTarget) close();
        }}>
          <section
            ref={dialogRef}
            className="rqk-tool-finder-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rqk-tool-finder-heading"
            aria-describedby="rqk-tool-finder-description"
            data-testid="campaign-tool-finder-dialog"
          >
            <header className="rqk-tool-finder-header">
              <div className="rqk-tool-finder-intro">
                <span className="rqk-tool-finder-eyebrow"><Command size={14} aria-hidden="true" /> GM QUICK ACCESS</span>
                <h2 id="rqk-tool-finder-heading">Find a workspace</h2>
                <p id="rqk-tool-finder-description">{campaignName || 'This campaign'} · Search tools, or NPCs, places and quests by name</p>
              </div>
              <button type="button" className="rqk-tool-finder-close" onClick={close} aria-label="Close tool finder"><X size={20}/></button>
            </header>

            <label className="rqk-tool-finder-search">
              <Search size={19} aria-hidden="true"/>
              <span className="sr-only">Search campaign tools</span>
              <input
                ref={inputRef}
                type="search"
                value={query}
                onChange={event => { setQuery(event.target.value); setActiveIndex(0); }}
                onKeyDown={onSearchKey}
                placeholder="A tool, or an NPC, place or quest name…"
                aria-label="Search campaign tools"
                autoComplete="off"
              />
            </label>

            <div className="rqk-tool-finder-section-title">
              <span>{query.trim() ? 'Matching workspaces' : 'Frequently used'}</span>
              <span>{tools.length} {tools.length === 1 ? 'tool' : 'tools'}</span>
            </div>
            <div className="rqk-tool-finder-results">
              {matches.length ? matches.map((item, index) => {
                const highlighted = index === activeIndex ? ' is-highlighted' : '';
                const heading = item.record && index === tools.length ? (
                  <div className="rqk-tool-finder-section-title rqk-tool-finder-section-title--inner" key="records-title">
                    <span>In this campaign</span>
                    <span>{recordMatches.length} {recordMatches.length === 1 ? 'record' : 'records'}</span>
                  </div>
                ) : null;
                if (item.record) {
                  const Icon = RECORD_ICONS[item.record.kind];
                  const kind = MENTION_KINDS[item.record.kind];
                  return (
                    <React.Fragment key={item.key}>
                      {heading}
                      <button
                        type="button"
                        className={`rqk-tool-finder-result${highlighted}`}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => select(item)}
                        data-testid={`finder-record-${item.record.kind}-${item.record.name}`}
                      >
                        <span className="rqk-tool-finder-result-icon"><Icon size={19} aria-hidden="true"/></span>
                        <span className="rqk-tool-finder-result-copy">
                          <strong>{item.record.name}</strong>
                          <small>{kind.label} · opens {kind.label === 'Place' ? 'Places' : `${kind.label}s`}</small>
                        </span>
                        <ArrowRight size={16} aria-hidden="true"/>
                      </button>
                    </React.Fragment>
                  );
                }
                const tab = item.tool;
                const Icon = tab.icon;
                return (
                  <button
                    type="button"
                    key={item.key}
                    className={`rqk-tool-finder-result${highlighted}`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => select(item)}
                    aria-current={activeTab === tab.id ? 'page' : undefined}
                    data-testid={`finder-tool-${tab.id}`}
                  >
                    <span className="rqk-tool-finder-result-icon"><Icon size={19} aria-hidden="true"/></span>
                    <span className="rqk-tool-finder-result-copy">
                      <strong>{tab.label}</strong>
                      <small>{tab.groupLabel}{activeTab === tab.id ? ' · Currently open' : ''}</small>
                    </span>
                    <ArrowRight size={16} aria-hidden="true"/>
                  </button>
                );
              }) : <p className="rqk-tool-finder-empty">No matching tool or record. Try “NPC”, “calendar”, “combat” or a name.</p>}
            </div>
            <footer className="rqk-tool-finder-footer">
              <span><kbd>↑</kbd> <kbd>↓</kbd> Choose</span>
              <span><kbd>Enter</kbd> Open</span>
              <span><kbd>Esc</kbd> Close</span>
            </footer>
          </section>
        </div>
      , document.body)}
    </>
  );
}
