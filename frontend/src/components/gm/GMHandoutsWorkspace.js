import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Edit3, FileText, Image as ImageIcon, Plus, Search, Trash2, Upload, Volume2, X } from 'lucide-react';
import { HandoutFileButton } from './useHandoutAttachment';
import { useHandoutEditor, HandoutEditStatus } from './useHandoutEditor';

import GMHandoutAudience, { knownRecipients } from './GMHandoutAudience';
import { useCampaignOwner } from './campaignOwner';
import { useGMHandouts, GMHandoutStatus } from './useGMHandouts';

const rq = {
  bg: 'var(--rq-bg-main)', panel: 'var(--rq-bg-panel)', card: 'var(--rq-card)',
  pink: 'var(--rq-accent-primary)', blue: 'var(--rq-secondary)', red: 'var(--rq-accent-primary)', good: 'var(--rq-secondary)',
  text: 'var(--rq-text-primary)', soft: 'var(--rq-text-primary)', muted: 'var(--rq-text-primary)', line: 'var(--rq-border-default)',
};
const fontStack = 'var(--rq-body-font, Manrope, Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif)';
const CATEGORIES = ['lore', 'secret', 'clue', 'letter', 'map', 'item', 'recap', 'other'];

const nice = value => String(value || 'Other').replace(/_/g, ' ').replace(/\b\w/g, char => char.toUpperCase());
const attachmentUrl = item => item?.attachment_url || item?.image_url || '';
const attachmentType = item => item?.attachment_type || (item?.image_url ? 'image/upload' : '');

export default function GMHandoutsWorkspace({ campaignId }) {
  const owner = useCampaignOwner();
  return <PrepHandouts key={JSON.stringify([owner, campaignId])} campaignId={campaignId} owner={owner} />;
}

function PrepHandouts({ campaignId, owner }) {
  const workspace = useGMHandouts(campaignId, owner);
  const { handouts: items, loading, loadError } = workspace;
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [expandedId, setExpandedId] = useState('');
  const controls = useHandoutEditor(workspace);
  const { original: editor, draft, setDraft, saving, openCreate, openEdit, close: closeEditor, save, remove } = controls;

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter(item => {
      const category = item.category || 'other';
      if (filter !== 'all' && category !== filter) return false;
      return !q || [item.title, item.content, category, item.attachment_name].some(value => String(value || '').toLowerCase().includes(q));
    });
  }, [items, search, filter]);

  if (loading || loadError) return <GMHandoutStatus workspace={workspace} />;

  return (
    <section data-testid="gm-handouts-tab" style={shellStyle}>
      <GMHandoutStatus workspace={workspace} shown={visible.filter(item => item.id === expandedId).map(item => item.id)} />
      {!editor && <HandoutEditStatus editor={controls} />}
      <div style={toolbarStyle}>
        <label style={searchStyle}><Search size={14} /><input aria-label="Search handouts" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search handouts…" style={searchInputStyle} /></label>
        <select aria-label="Handout category" value={filter} onChange={event => setFilter(event.target.value)} style={selectStyle}>
          <option value="all">All</option>{CATEGORIES.map(category => <option key={category} value={category}>{nice(category)}</option>)}
        </select>
        <button type="button" disabled={!controls.canOpen} onClick={openCreate} style={primaryButtonStyle}><Plus size={14} /> New</button>
      </div>

      {editor && (
        <fieldset disabled={saving} style={editorStyle}>
          <header style={editorHeaderStyle}><strong>{editor.id ? 'Edit Handout' : 'New Handout'}</strong><button type="button" aria-label="Close editor" onClick={closeEditor} style={iconButtonStyle}><X size={14} /></button></header>
          <div style={formGridStyle}>
            <label style={fieldStyle}><span>Title</span><input value={draft.title} onChange={event => setDraft(prev => ({ ...prev, title: event.target.value }))} placeholder="Title" style={inputStyle} /></label>
            <label style={fieldStyle}><span>Category</span><select value={draft.category} onChange={event => setDraft(prev => ({ ...prev, category: event.target.value }))} style={inputStyle}>{CATEGORIES.map(category => <option key={category} value={category}>{nice(category)}</option>)}</select></label>
            <label style={{ ...fieldStyle, gridColumn: '1 / -1' }}><span>Content</span><textarea value={draft.content} onChange={event => setDraft(prev => ({ ...prev, content: event.target.value }))} placeholder="What will the players receive?" style={areaStyle} /></label>
          </div>
          <div style={attachmentRowStyle}>
            <HandoutFileButton style={uploadButtonStyle} attachment={controls.attachment}>
              <Upload size={14} /> {draft.attachment_name || 'Attach image / PDF / audio'}
            </HandoutFileButton>
            {draft.attachment_url && <button type="button" onClick={controls.attachment.clear} style={smallButtonStyle}><X size={12} /> Clear file</button>}
            <label style={shareToggleStyle}><input type="checkbox" checked={draft.allow_player_sharing !== false} onChange={event => setDraft(prev => ({ ...prev, allow_player_sharing: event.target.checked }))} /> Players may re-share</label>
          </div>
          <HandoutEditStatus editor={controls} />
          <div style={editorActionsStyle}><button type="button" onClick={closeEditor} style={secondaryButtonStyle}>Cancel</button><button type="button" onClick={save} disabled={!controls.canSave} style={primaryButtonStyle}>{saving ? 'Saving…' : 'Save'}</button></div>
        </fieldset>
      )}

      {visible.length === 0 ? <div style={emptyStyle}>{items.length ? 'No matching handouts.' : 'No handouts yet.'}</div> : (
        <div style={listStyle}>
          {visible.map(item => {
            const open = expandedId === item.id;
            const known = knownRecipients(item);
            return (
              <article key={item.id} style={cardStyle}>
                <button type="button" aria-expanded={open} onClick={() => setExpandedId(open ? '' : item.id)} style={cardToggleStyle}>
                  <span style={categoryStyle}>{nice(item.category || 'other')}</span>
                  <span style={{ minWidth: 0, flex: 1, textAlign: 'left' }}>
                    <strong style={titleStyle}>{item.title}</strong>
                    <small style={metaStyle}>{known.length ? `Known by ${known.length}` : 'Not revealed'}{item.unread_count ? ` · ${item.unread_count} unread` : ''}</small>
                  </span>
                  {attachmentUrl(item) && <AttachmentIcon item={item} />}
                  {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                </button>

                {open && (
                  <div style={detailsStyle}>
                    {item.content && <p style={contentStyle}>{item.content}</p>}
                    <AttachmentPreview item={item} />
                    <div style={actionRowStyle}>
                      <button type="button" disabled={!controls.canOpen} onClick={() => openEdit(item)} style={smallButtonStyle}><Edit3 size={12} /> Edit</button>
                      <button type="button" disabled={!controls.canOpen} onClick={() => remove(item)} style={deleteButtonStyle}><Trash2 size={12} /> Delete</button>
                    </div>

                    <GMHandoutAudience handout={item} workspace={workspace} editing={editor?.id === item.id} />
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function AttachmentIcon({ item }) {
  const type = attachmentType(item);
  if (type.startsWith('audio/')) return <Volume2 size={14} />;
  if (type === 'application/pdf') return <FileText size={14} />;
  return <ImageIcon size={14} />;
}
function AttachmentPreview({ item }) {
  const url = attachmentUrl(item); if (!url) return null;
  const type = attachmentType(item); const name = item.attachment_name || 'Attachment';
  if (type.startsWith('audio/')) return <audio controls src={url} style={{ width: '100%' }} />;
  if (type === 'application/pdf') return <a href={url} target="_blank" rel="noreferrer" style={fileLinkStyle}><FileText size={14} /> Open {name}</a>;
  return <img src={url} alt={name} style={imageStyle} />;
}

const shellStyle = { overflowWrap: 'anywhere', gridTemplateColumns: 'minmax(0,1fr)', display: 'grid', gap: 8, minWidth: 0, color: rq.text, fontFamily: fontStack };
const toolbarStyle = { display: 'flex', flexWrap: 'wrap', gap: 8 };
const searchStyle = { flex: '2 1 160px', minHeight: 44, display: 'flex', alignItems: 'center', gap: 6, background: rq.panel, border: `1px solid ${rq.line}`, padding: '0 8px', color: rq.muted, minWidth: 0 };
const searchInputStyle = { minWidth: 0, flex: 1, minHeight: 36, border: 0, outline: 0, background: 'transparent', color: rq.text, fontSize: 11 };
const selectStyle = { flex: '1 1 105px', minWidth: 0, minHeight: 44, background: rq.panel, border: `1px solid ${rq.line}`, color: rq.text, padding: '0 7px' };
const primaryButtonStyle = { minHeight: 44, border: `1px solid ${rq.pink}`, background: rq.card, color: '#FFFFFF', padding: '0 10px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5, cursor: 'pointer', fontWeight: 950, whiteSpace: 'nowrap' };
const secondaryButtonStyle = { minHeight: 44, border: `1px solid ${rq.line}`, background: rq.bg, color: rq.soft, padding: '0 9px', cursor: 'pointer', fontWeight: 850 };
const editorStyle = { margin: 0, minWidth: 0, gridTemplateColumns: 'minmax(0,1fr)', display: 'grid', gap: 7, background: rq.card, border: `1px solid ${rq.line}`, borderLeft: `1px solid ${rq.pink}`, padding: 8 };
const editorHeaderStyle = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 };
const formGridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))', gap: 6 };
const fieldStyle = { minWidth: 0, display: 'grid', gap: 3, color: rq.muted, fontSize: 12, fontWeight: 800, textTransform: 'uppercase' };
const inputStyle = { minWidth: 0, minHeight: 44, background: rq.bg, border: `1px solid ${rq.line}`, color: rq.text, padding: '0 7px', fontSize: 15 };
const areaStyle = { minWidth: 0, minHeight: 110, background: rq.bg, border: `1px solid ${rq.line}`, color: rq.text, padding: 8, resize: 'vertical', lineHeight: 1.4, fontSize: 15 };
const attachmentRowStyle = { display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' };
const uploadButtonStyle = { minHeight: 44, maxWidth: '100%', overflowWrap: 'anywhere', display: 'inline-flex', alignItems: 'center', gap: 5, border: `1px solid ${rq.line}`, background: rq.bg, color: rq.soft, padding: '0 8px', cursor: 'pointer', fontSize: 10, fontWeight: 850 };
const shareToggleStyle = { display: 'inline-flex', alignItems: 'center', gap: 5, color: rq.muted, fontSize: 10 };
const editorActionsStyle = { flexWrap: 'wrap', display: 'flex', justifyContent: 'flex-end', gap: 5 };
const iconButtonStyle = { width: 44, height: 44, border: `1px solid ${rq.line}`, background: rq.bg, color: rq.soft, display: 'grid', placeItems: 'center', cursor: 'pointer' };
const listStyle = { minWidth: 0, display: 'grid', gap: 4 };
const cardStyle = { minWidth: 0, background: rq.card, border: `1px solid ${rq.line}`, borderLeft: `1px solid ${rq.pink}` };
const cardToggleStyle = { width: '100%', minHeight: 50, border: 0, background: 'transparent', color: rq.text, padding: 7, display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer' };
const categoryStyle = { minWidth: 52, padding: '3px 5px', background: rq.bg, color: rq.muted, fontSize: 8, fontWeight: 950, textTransform: 'uppercase', textAlign: 'center' };
const titleStyle = { display: 'block', fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };
const metaStyle = { display: 'block', color: rq.muted, fontSize: 9, marginTop: 1 };
const detailsStyle = { gridTemplateColumns: 'minmax(0,1fr)', display: 'grid', gap: 7, padding: '0 8px 8px', borderTop: `1px solid ${rq.line}` };
const contentStyle = { margin: '7px 0 0', color: rq.soft, fontSize: 11, lineHeight: 1.45, whiteSpace: 'pre-wrap' };
const actionRowStyle = { display: 'flex', gap: 5, flexWrap: 'wrap' };
const smallButtonStyle = { minHeight: 44, border: `1px solid ${rq.line}`, background: rq.bg, color: rq.soft, padding: '0 7px', display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer', fontSize: 9, fontWeight: 850 };
const deleteButtonStyle = { ...smallButtonStyle, color: '#FFFFFF', borderColor: rq.pink };
const fileLinkStyle = { minHeight: 44, maxWidth: '100%', overflowWrap: 'anywhere', display: 'inline-flex', alignItems: 'center', gap: 5, color: rq.text, background: rq.bg, border: `1px solid ${rq.line}`, padding: '0 8px', fontSize: 10, textDecoration: 'none' };
const imageStyle = { width: '100%', maxHeight: 260, objectFit: 'contain', background: rq.bg, border: `1px solid ${rq.line}` };
const emptyStyle = { minHeight: 100, display: 'grid', placeItems: 'center', background: rq.panel, border: `1px solid ${rq.line}`, color: rq.muted, fontSize: 10 };
