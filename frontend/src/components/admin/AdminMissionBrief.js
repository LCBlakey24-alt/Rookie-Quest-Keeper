import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, ClipboardList, FlaskConical, Megaphone, MessageSquare, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import { adminRows } from './adminData';

const rq = {
  panel: 'var(--guild-bg)',
  card: 'var(--guild-panel)',
  input: 'var(--guild-bg-deep)',
  border: 'var(--guild-line-hot)',
  borderDefault: 'var(--guild-line)',
  accent: 'var(--guild-hi)',
  accentHover: 'var(--guild-hi)',
  accentSoft: 'var(--guild-select)',
  text: 'var(--guild-text)',
  textSecondary: 'var(--guild-text)',
  muted: 'var(--guild-muted)',
  radius: '14px',
  radiusSm: '10px',
};

export default function AdminMissionBrief({ onOpenTab }) {
  const [loading, setLoading] = useState(true);
  const [lists, setLists] = useState([]);
  const latest = useRef(0);
  const [feedback, testingNotes, updates, audit] = lists;
  const unavailable = lists.some(items => !items);

  const load = async () => {
    const request = ++latest.current;
    setLoading(true);
    const next = await Promise.all([
      adminRows('/admin/feedback', { status_filter: 'new', kind: 'feedback' }),
      adminRows('/admin/feedback', { status_filter: 'new', kind: 'testing' }),
      adminRows('/admin/site-updates', { include_archived: true }),
      adminRows('/admin/audit-log', { limit: 5 }),
    ].map(read => read.catch(() => null)));
    if (latest.current === request) {
      setLists(next);
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    return () => { latest.current += 1; };
  }, []);

  const updateCounts = useMemo(() => updates && ({
    published: updates.filter(update => update.is_published && !update.is_archived).length,
    drafts: updates.filter(update => !update.is_published && !update.is_archived).length,
    archived: updates.filter(update => update.is_archived).length,
  }), [updates]);

  const topFeedback = feedback?.slice(0, 3);
  const topTesting = testingNotes?.slice(0, 3);
  const draftUpdates = updates?.filter(update => !update.is_published && !update.is_archived).slice(0, 3);
  return (
    <section style={wrapStyle} aria-label="Admin mission brief" data-testid="admin-mission-brief">
      <div style={headerStyle}>
        <div style={{ minWidth: 0 }}>
          <p style={eyebrowStyle}>Mission brief</p>
          <h2 style={titleStyle}><Sparkles size={20} /> What needs your attention?</h2>
          <p style={subtitleStyle}>Fresh feedback, testing notes, draft updates, archive clean-up, and recent admin actions in one quick scan.</p>
        </div>
        <button type="button" onClick={load} disabled={loading} aria-busy={loading} style={buttonStyle}><RefreshCw size={14} /> Refresh brief</button>
      </div>

      {!loading && unavailable && <p role="alert" style={quietStyle}>Some sections could not be checked. Refresh the brief to try again.</p>}
      {loading ? (
        <div role="status" style={emptyStyle}>Loading mission brief…</div>
      ) : (
        <div style={gridStyle}>
          <article style={cardStyle}>
            <div style={cardHeaderStyle}>
              <span style={cardTitleStyle}><MessageSquare size={16} /> Feedback queue</span>
              <strong style={countStyle}>{feedback?.length ?? '—'}</strong>
            </div>
            {!topFeedback ? <p style={quietStyle}>Feedback unavailable.</p> : topFeedback.length === 0 ? (
              <p style={quietStyle}>No new feedback.</p>
            ) : (
              <div style={listStyle}>
                {topFeedback.map(item => <BriefLine key={item.id} label={item.title || 'Untitled feedback'} meta={item.username || item.area || 'New feedback'} />)}
              </div>
            )}
            <button type="button" onClick={() => onOpenTab?.('feedback')} style={miniButtonStyle}>Open feedback</button>
          </article>

          <article style={cardStyle}>
            <div style={cardHeaderStyle}>
              <span style={cardTitleStyle}><FlaskConical size={16} /> Testing queue</span>
              <strong style={countStyle}>{testingNotes?.length ?? '—'}</strong>
            </div>
            {!topTesting ? <p style={quietStyle}>Testing notes unavailable.</p> : topTesting.length === 0 ? (
              <p style={quietStyle}>No new testing notes.</p>
            ) : (
              <div style={listStyle}>
                {topTesting.map(item => <BriefLine key={item.id} label={item.title || 'Untitled test note'} meta={item.area || item.priority || 'Testing note'} />)}
              </div>
            )}
            <button type="button" onClick={() => onOpenTab?.('testing')} style={miniButtonStyle}>Open testing</button>
          </article>

          <article style={cardStyle}>
            <div style={cardHeaderStyle}>
              <span style={cardTitleStyle}><Megaphone size={16} /> Update health</span>
              <strong style={countStyle}>{updateCounts?.published ?? '—'}</strong>
            </div>
            {!updates ? <p style={quietStyle}>Site updates unavailable.</p> : <>
              <div style={pillGridStyle}>
                <MiniMetric icon={Megaphone} label="Published" value={updateCounts.published} />
                <MiniMetric icon={ClipboardList} label="Drafts" value={updateCounts.drafts} hot={updateCounts.drafts > 0} />
                <MiniMetric icon={Archive} label="Archived" value={updateCounts.archived} />
              </div>
              {draftUpdates.length > 0 ? <div style={listStyle}>{draftUpdates.map(update => <BriefLine key={update.id} label={update.title} meta="Draft update" />)}</div> : null}
            </>}
            <button type="button" onClick={() => onOpenTab?.('updates')} style={miniButtonStyle}>Open updates</button>
          </article>

          <article style={cardStyle}>
            <div style={cardHeaderStyle}>
              <span style={cardTitleStyle}><ShieldCheck size={16} /> Recent activity</span>
              <strong style={countStyle}>{audit?.length ?? '—'}</strong>
            </div>
            {!audit ? <p style={quietStyle}>Recent activity unavailable.</p> : audit.length === 0 ? (
              <p style={quietStyle}>No recent admin actions.</p>
            ) : (
              <div style={listStyle}>
                {audit.map(entry => <BriefLine key={entry.id} label={entry.action || 'Admin action'} meta={formatDate(entry.created_at)} />)}
              </div>
            )}
            <button type="button" onClick={() => onOpenTab?.('audit')} style={miniButtonStyle}>Open audit log</button>
          </article>
        </div>
      )}

    </section>
  );
}

function BriefLine({ label, meta }) {
  return (
    <div style={lineStyle}>
      <span style={lineLabelStyle}>{label}</span>
      <span style={lineMetaStyle}>{meta}</span>
    </div>
  );
}

function MiniMetric({ icon: Icon, label, value, hot = false }) {
  return (
    <div style={{ ...miniMetricStyle, borderColor: hot ? rq.accent : rq.borderDefault, background: hot ? rq.accentSoft : rq.input }}>
      <Icon size={14} color={rq.accentHover} />
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function formatDate(value) {
  if (!value) return 'No date';
  try { return new Date(value).toLocaleString(); } catch { return value; }
}

const wrapStyle = { background: rq.panel, border: `1px solid ${rq.border}`, borderRadius: rq.radius, padding: 'clamp(14px, 3vw, 20px)', display: 'grid', gap: 14 };
const headerStyle = { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' };
const eyebrowStyle = { color: rq.accentHover, fontSize: 11, fontWeight: 950, letterSpacing: '0.1em', textTransform: 'uppercase', margin: '0 0 6px' };
const titleStyle = { color: rq.text, fontSize: 'clamp(18px, 3vw, 24px)', fontWeight: 950, display: 'flex', alignItems: 'center', gap: 8, margin: 0 };
const subtitleStyle = { color: rq.muted, fontSize: 13, lineHeight: 1.5, margin: '6px 0 0' };
const buttonStyle = { minHeight: 44, display: 'inline-flex', alignItems: 'center', gap: 8, background: rq.accentSoft, border: `1px solid ${rq.border}`, color: rq.text, padding: '9px 12px', borderRadius: rq.radiusSm, fontWeight: 900, cursor: 'pointer' };
const gridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(250px, 100%), 1fr))', gap: 12 };
const cardStyle = { minWidth: 0, overflowWrap: 'anywhere', background: rq.card, border: `1px solid ${rq.borderDefault}`, borderRadius: rq.radiusSm, padding: 14, display: 'grid', gap: 10, alignContent: 'start' };
const cardHeaderStyle = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 };
const cardTitleStyle = { color: rq.text, display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 950 };
const countStyle = { color: rq.text, background: rq.input, border: `1px solid ${rq.borderDefault}`, borderRadius: 999, minWidth: 34, textAlign: 'center', padding: '4px 9px' };
const listStyle = { display: 'grid', gap: 8 };
const lineStyle = { background: rq.input, border: `1px solid ${rq.borderDefault}`, borderRadius: rq.radiusSm, padding: 10, display: 'grid', gap: 3 };
const lineLabelStyle = { color: rq.textSecondary, fontSize: 13, fontWeight: 900, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const lineMetaStyle = { color: rq.muted, fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const quietStyle = { color: rq.muted, fontSize: 13, lineHeight: 1.45, margin: 0 };
const emptyStyle = { color: rq.muted, textAlign: 'center', padding: 24, background: rq.input, border: `1px dashed ${rq.borderDefault}`, borderRadius: rq.radiusSm };
const miniButtonStyle = { minHeight: 44, justifySelf: 'start', background: rq.accentSoft, color: rq.text, border: `1px solid ${rq.border}`, borderRadius: rq.radiusSm, padding: '8px 10px', fontWeight: 900, cursor: 'pointer' };
const pillGridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(88px, 1fr))', gap: 8 };
const miniMetricStyle = { color: rq.textSecondary, border: `1px solid ${rq.borderDefault}`, borderRadius: rq.radiusSm, padding: 9, display: 'grid', gap: 4, fontSize: 11, textAlign: 'center' };
