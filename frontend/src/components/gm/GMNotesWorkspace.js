import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, FileText, RefreshCw, Send, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import { campaignOwner, useCampaignOwner } from './campaignOwner';
import useNoteDraft from './useNoteDraft';
import { MENTION_KINDS, buildMentionIndex, splitMentions } from '@/lib/mentions';
import { requestPrepFocus } from '@/lib/prepFocus';
import MentionTextarea from '@/components/gm/MentionTextarea';
import { groupNotesByDay, recapText } from '@/lib/noteDays';

const rq = {
  bg: 'var(--rq-bg-main)', panel: 'var(--rq-bg-panel)', card: 'var(--rq-card)',
  pink: 'var(--rq-accent-primary)', blue: 'var(--rq-secondary)', red: 'var(--rq-accent-primary)',
  text: 'var(--rq-text-primary)', soft: 'var(--rq-text-primary)', muted: 'var(--rq-text-primary)', line: 'var(--rq-border-default)',
};
const fontStack = 'var(--rq-body-font, Manrope, Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif)';

export default function GMNotesWorkspace(props) {
  const owner = useCampaignOwner();
  return <CampaignNotes key={JSON.stringify([owner, props.campaignId])} {...props} owner={owner} />;
}

function CampaignNotes({ campaignId, owner, onOpenTab }) {
  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [denied, setDenied] = useState(false);
  const [applyingId, setApplyingId] = useState('');
  const [removing, setRemoving] = useState('');
  const { draft, setDraft, saveNote, saving, suggestions, setSuggestions, error, revision } =
    useNoteDraft(campaignId, owner, setNotes, !denied);
  const request = useRef(0);
  const deleting = useRef(false);
  const mounted = useRef(false);

  const load = useCallback(async () => {
    if (!campaignId) return;
    const read = ++request.current;
    const before = revision.current;
    const current = () => read === request.current && owner === campaignOwner();
    setLoading(true);
    setLoadError('');
    try {
      const response = await apiClient.get(`/campaigns/${campaignId}/ingame-notes`, { rqkExpectedAuthScope: owner.toLowerCase() });
      if (!current()) return;
      const records = response.data;
      if (!Array.isArray(records) || !records.every(note => typeof note?.id === 'string' && note.id.trim()
        && typeof note.content === 'string' && (!note.campaign_id || note.campaign_id === campaignId))) {
        throw new Error('Invalid campaign notes');
      }
      if (before === revision.current) setNotes(records);
      setLoadError(response.rqkOffline ? 'Offline. Showing previously saved notes.' : '');
      setDenied(false);
    } catch (failure) {
      if (!current()) return;
      if ([401, 403, 404].includes(failure?.response?.status)) {
        setNotes([]);
        setDenied(true);
      }
      setLoadError('Could not load campaign notes. Refresh to try again.');
    } finally {
      if (current()) setLoading(false);
    }
  }, [campaignId, owner, revision]);

  useEffect(() => {
    mounted.current = true;
    load();
    return () => { mounted.current = false; request.current += 1; };
  }, [load]);

  // NPCs, places and quests for @mentions. A section that fails to load just
  // has no suggestions; notes still work.
  const [library, setLibrary] = useState({ npcs: [], locations: [], quests: [] });
  useEffect(() => {
    if (!campaignId) return undefined;
    let live = true;
    const read = (path) => apiClient.get(`/campaigns/${campaignId}/${path}`)
      .then((response) => (Array.isArray(response.data) ? response.data : []))
      .catch(() => []);
    Promise.all([read('npcs'), read('locations'), read('quests')]).then(([npcs, locations, quests]) => {
      if (live) setLibrary({ npcs, locations, quests });
    });
    return () => { live = false; };
  }, [campaignId]);
  const mentionIndex = useMemo(() => buildMentionIndex(library), [library]);

  const days = useMemo(() => groupNotesByDay(notes), [notes]);
  const [copiedDay, setCopiedDay] = useState('');
  const copyRecap = async (day) => {
    try {
      await navigator.clipboard.writeText(recapText(day, mentionIndex));
      setCopiedDay(day.key);
      window.setTimeout(() => setCopiedDay((current) => (current === day.key ? '' : current)), 2500);
    } catch {
      toast.error('Copy was blocked by the browser.');
    }
  };

  const renderNoteText = (content) => splitMentions(content, mentionIndex).map((part, position) => {
    if (!part.mention) return <React.Fragment key={position}>{part.text}</React.Fragment>;
    const kind = MENTION_KINDS[part.mention.kind];
    if (typeof onOpenTab !== 'function') return <strong key={position} className="rq-mention-link" title={kind.label}>{part.text}</strong>;
    return (
      <button key={position} type="button" className="rq-mention-link" onClick={() => { requestPrepFocus(campaignId, part.mention); onOpenTab(kind.tab); }} aria-label={`Open ${kind.label}: ${part.mention.name}`}>
        {part.text}
      </button>
    );
  });

  const applySuggestion = async suggestion => {
    if (!suggestion?.npc_id) return;
    setApplyingId(suggestion.id);
    try {
      const stateRes = await apiClient.get(`/campaigns/${campaignId}/live-state`);
      const current = Array.isArray(stateRes.data?.companion_npc_ids) ? stateRes.data.companion_npc_ids : [];
      const next = suggestion.type === 'companion_add'
        ? [...new Set([...current, suggestion.npc_id])]
        : current.filter(id => id !== suggestion.npc_id);
      await apiClient.put(`/campaigns/${campaignId}/live-state`, { companion_npc_ids: next });
      setSuggestions(prev => prev.filter(item => item.id !== suggestion.id));
      toast.success(suggestion.type === 'companion_add'
        ? `${suggestion.npc_name} marked as travelling with the party`
        : `${suggestion.npc_name} removed from travelling party`);
    } catch (error) {
      toast.error(error?.response?.data?.detail || 'Could not apply Rookie suggestion');
    } finally {
      setApplyingId('');
    }
  };

  const removeNote = async noteId => {
    if (!owner || deleting.current || campaignOwner() !== owner || !window.confirm('Delete this note?')) return;
    deleting.current = true;
    setRemoving(noteId);
    try {
      const response = await apiClient.delete(`/campaigns/${campaignId}/ingame-notes/${encodeURIComponent(noteId)}`, {
        rqkExpectedAuthScope: owner.toLowerCase(),
      });
      if (!mounted.current || campaignOwner() !== owner) return;
      const expected = owner === 'preview' ? 'Deleted from the preview.' : 'Note deleted successfully';
      if (response.status !== 200 || response.data?.message !== expected) throw new Error();
      revision.current += 1;
      setNotes(prev => prev.filter(note => note.id !== noteId));
      toast.success('Note deleted');
    } catch {
      if (mounted.current && campaignOwner() === owner) toast.error('Could not confirm deletion. Refresh to check your notes.');
    } finally {
      deleting.current = false;
      if (mounted.current) setRemoving('');
    }
  };

  if (denied) return (
    <div role="alert" style={emptyStyle}>
      Check your campaign access to open these notes.
      <button type="button" disabled={loading} onClick={load} style={smallButtonStyle}>Retry</button>
    </div>
  );

  return (
    <section data-testid="gm-notes-workspace" style={shellStyle}>
      <div style={composerStyle}>
        <MentionTextarea
          value={draft}
          onChange={setDraft}
          index={mentionIndex}
          aria-label="New note"
          data-testid="gm-note-input"
          onKeyDown={event => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
              event.preventDefault();
              saveNote();
            }
          }}
          placeholder="What happened? Decisions, clues, NPC changes, rulings, loose ideas… Type @ to link an NPC, place or quest."
          style={textareaStyle}
        />
        {error && <p role="alert">{error}</p>}
        <div style={composerFooterStyle}>
          <span style={hintStyle}>Type @ to link · Ctrl/Cmd + Enter to save</span>
          <button type="button" onClick={saveNote} disabled={saving || !draft.trim()} style={primaryButtonStyle}><Send size={14} /> {saving ? 'Saving…' : 'Save Note'}</button>
        </div>
      </div>

      {suggestions.length > 0 && (
        <section style={suggestionListStyle}>
          <strong style={sectionLabelStyle}>Rookie noticed</strong>
          {suggestions.map(suggestion => (
            <article key={suggestion.id} style={suggestionStyle}>
              <span style={{ minWidth: 0, flex: 1 }}>
                <strong style={suggestionTitleStyle}>{suggestion.title}</strong>
                {(suggestion.affected_quest_titles?.length > 0 || suggestion.affected_encounter_ids?.length > 0) && (
                  <small style={suggestionMetaStyle}>
                    {suggestion.affected_quest_titles?.length || 0} open quest{suggestion.affected_quest_titles?.length === 1 ? '' : 's'} · {suggestion.affected_encounter_ids?.length || 0} linked encounter{suggestion.affected_encounter_ids?.length === 1 ? '' : 's'}
                  </small>
                )}
              </span>
              <button type="button" disabled={applyingId === suggestion.id} onClick={() => applySuggestion(suggestion)} style={applyButtonStyle}><Check size={13} /> Apply</button>
              <button type="button" onClick={() => setSuggestions(prev => prev.filter(item => item.id !== suggestion.id))} style={iconButtonStyle} title="Ignore"><X size={13} /></button>
            </article>
          ))}
        </section>
      )}

      <div style={listHeaderStyle}>
        <span style={listTitleStyle}><FileText size={14} /> Notes {!loading && !loadError && <small>{notes.length}</small>}</span>
        <button type="button" onClick={load} disabled={loading} style={smallButtonStyle}><RefreshCw size={13} /> Refresh</button>
      </div>

      {loadError && <div role="alert" style={emptyStyle}>{loadError}</div>}
      {!notes.length && !loadError && <div style={emptyStyle}>{loading ? 'Loading notes…' : 'No notes yet.'}</div>}
      {notes.length > 0 && (
        <div style={notesStyle} data-testid="gm-notes-days">
          {days.map(day => (
            <section key={day.key} style={dayStyle} aria-label={`Notes from ${day.label}`} data-testid={`gm-notes-day-${day.key}`}>
              <div style={dayHeaderStyle}>
                <h3 style={dayTitleStyle}>{day.label} <small style={dayCountStyle}>{day.notes.length} note{day.notes.length === 1 ? '' : 's'}</small></h3>
                <button type="button" onClick={() => copyRecap(day)} style={copyButtonStyle} aria-label={`Copy recap for ${day.label}`}>
                  {copiedDay === day.key ? <Check size={14} /> : <Copy size={14} />} {copiedDay === day.key ? 'Copied' : 'Copy recap'}
                </button>
              </div>
              {day.notes.map(note => (
                <article key={note.id} style={noteStyle}>
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <small style={dateStyle}>{note.created_at ? new Date(note.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</small>
                    <p style={noteTextStyle}>{renderNoteText(note.content)}</p>
                  </span>
                  <button type="button" disabled={!!removing} onClick={() => removeNote(note.id)} style={deleteButtonStyle} title="Delete note"><Trash2 size={13} /></button>
                </article>
              ))}
            </section>
          ))}
        </div>
      )}
    </section>
  );
}

const shellStyle = { display: 'grid', gap: 8, minWidth: 0, color: rq.text, fontFamily: fontStack };
const composerStyle = { background: rq.panel, border: `1px solid ${rq.line}`, borderLeft: `1px solid ${rq.pink}`, padding: 8 };
const textareaStyle = { width: '100%', minHeight: 120, boxSizing: 'border-box', resize: 'vertical', background: rq.bg, border: `1px solid ${rq.line}`, color: rq.text, padding: 9, fontFamily: fontStack, fontSize: 12, lineHeight: 1.45, outline: 0 };
const composerFooterStyle = { marginTop: 5, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' };
const hintStyle = { color: rq.muted, fontSize: 9 };
const primaryButtonStyle = { minHeight: 34, border: `1px solid ${rq.pink}`, background: rq.card, color: '#FFFFFF', padding: '0 9px', display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 950, cursor: 'pointer' };
const suggestionListStyle = { display: 'grid', gap: 5 };
const sectionLabelStyle = { color: rq.muted, fontSize: 9, textTransform: 'uppercase', letterSpacing: '0.09em' };
const suggestionStyle = { display: 'flex', alignItems: 'center', gap: 6, background: rq.card, border: `1px solid ${rq.line}`, borderLeft: `1px solid ${rq.pink}`, padding: 7 };
const suggestionTitleStyle = { display: 'block', fontSize: 11 };
const suggestionMetaStyle = { display: 'block', color: rq.muted, marginTop: 2, fontSize: 9 };
const applyButtonStyle = { minHeight: 30, border: `1px solid ${rq.pink}`, background: rq.card, color: '#FFFFFF', padding: '0 7px', display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer', fontSize: 10, fontWeight: 900 };
const iconButtonStyle = { width: 30, height: 30, border: `1px solid ${rq.line}`, background: rq.bg, color: rq.soft, display: 'grid', placeItems: 'center', cursor: 'pointer' };
const listHeaderStyle = { minHeight: 40, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, background: rq.panel, border: `1px solid ${rq.line}`, padding: '0 8px' };
const listTitleStyle = { display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 950 };
const smallButtonStyle = { minHeight: 28, border: `1px solid ${rq.line}`, background: rq.card, color: rq.soft, padding: '0 7px', display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer', fontSize: 9, fontWeight: 850 };
const notesStyle = { display: 'grid', gap: 10 };
const dayStyle = { display: 'grid', gap: 4, minWidth: 0 };
const dayHeaderStyle = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' };
const dayTitleStyle = { margin: 0, fontSize: 13, fontWeight: 800, color: rq.text };
const dayCountStyle = { color: rq.muted, fontSize: 11, fontWeight: 600, marginLeft: 4 };
const copyButtonStyle = { minHeight: 44, border: `1px solid ${rq.line}`, background: rq.card, color: rq.soft, padding: '0 12px', display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 12, fontWeight: 800 };
const noteStyle = { display: 'flex', alignItems: 'flex-start', gap: 7, background: rq.card, border: `1px solid ${rq.line}`, padding: 8 };
const dateStyle = { display: 'block', color: rq.muted, fontSize: 8, marginBottom: 3 };
const noteTextStyle = { margin: 0, color: rq.soft, fontSize: 11, lineHeight: 1.4, whiteSpace: 'pre-wrap' };
const deleteButtonStyle = { width: 29, height: 29, flex: '0 0 29px', border: `1px solid ${rq.line}`, background: rq.bg, color: rq.muted, display: 'grid', placeItems: 'center', cursor: 'pointer' };
const emptyStyle = { minHeight: 80, display: 'grid', placeItems: 'center', background: rq.panel, border: `1px solid ${rq.line}`, color: rq.muted, fontSize: 10 };
