import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Dices, RefreshCw, Swords } from 'lucide-react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import { rollInitiative } from '@/data/initiativeRules';

const ACTIVE_POLL_MS = 4000;
const IDLE_POLL_MS = 15000;

const theme = {
  bg: 'var(--guild-bg-deep)',
  panel: 'var(--guild-bg)',
  card: 'var(--guild-panel)',
  cardHover: 'var(--guild-panel)',
  input: 'var(--guild-bg-deep)',
  text: '#F7F1E7',
  line: 'rgba(var(--guild-c1-rgb), .18)',
  lineStrong: 'var(--guild-c1)',
  blue: 'var(--guild-h3)',
  blueSoft: 'rgba(var(--guild-c2-rgb), .10)',
};

export default function CombatInitiativeSubmitter(props) {
  return <BattleInitiative key={props.campaignId} {...props} />;
}

function BattleInitiative({ campaignId, compact = false }) {
  const revision = useRef(0);
  const battle = useRef('');
  const busy = useRef(false);
  const editing = useRef(false);
  useEffect(() => () => { revision.current += 1; }, []);
  const [state, setState] = useState(null);
  const [value, setValue] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState('');
  const combatActive = Boolean(state?.combat_active);

  const load = useCallback(async () => {
    if (!campaignId || busy.current) return false;
    const request = ++revision.current;
    try {
      const response = await apiClient.get(`/campaigns/${campaignId}/combat-initiative/mine`);
      if (request !== revision.current) return false;
      const next = response.data;
      if (typeof next?.combat_active !== 'boolean' || (next.combat_active && !next.combat_id)) {
        throw new Error('Invalid initiative status');
      }
      if (next.combat_id !== battle.current) editing.current = false;
      battle.current = next.combat_id;
      setState(next);
      setLoadError('');
      if (!editing.current) setValue(String(next.submission?.initiative ?? ''));
      return true;
    } catch (error) {
      if (request !== revision.current) return false;
      setLoadError(error?.response?.data?.detail || 'Could not check initiative status.');
      return false;
    } finally {
      if (request === revision.current) setLoading(false);
    }
  }, [campaignId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!campaignId) return undefined;

    const pollMs = combatActive ? ACTIVE_POLL_MS : IDLE_POLL_MS;
    const refreshIfVisible = () => {
      if (document.visibilityState !== 'hidden') load();
    };
    const timer = window.setInterval(refreshIfVisible, pollMs);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') load();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [campaignId, combatActive, load]);

  const character = state?.character || null;
  const active = Boolean(combatActive && character);
  const bonus = Number(character?.initiative_bonus || 0);
  const submitted = state?.submission || null;

  const statusText = useMemo(() => {
    if (!active) return '';
    if (submitted) return `${character.name} submitted ${submitted.initiative}${submitted.method === 'rolled' ? ' (rolled)' : ''}`;
    return `${character.name} has not submitted initiative yet.`;
  }, [active, character, submitted]);

  if (loading && state === null && !loadError) return null;

  if (!active) {
    if (!loadError) return null;
    return (
      <section
        data-testid="player-combat-initiative-unavailable"
        role="status"
        style={{ ...shellStyle, ...unavailableShellStyle, padding: compact ? 9 : 11 }}
      >
        <header style={headerStyle}>
          <span style={warningIconWrapStyle}><AlertTriangle size={16} color={theme.blue} /></span>
          <span style={{ minWidth: 0, flex: 1 }}>
            <strong style={titleStyle}>Initiative status unavailable</strong>
            <small style={subtitleStyle}>This screen cannot confirm whether combat is active right now.</small>
          </span>
          <button type="button" onClick={load} style={iconButtonStyle} title="Retry initiative status">
            <RefreshCw size={13} color={theme.blue} />
          </button>
        </header>
        <span style={statusStyle}>{loadError} Retry before assuming no initiative is needed.</span>
      </section>
    );
  }

  const submit = async (initiative, method = 'manual') => {
    if (busy.current || !active || !String(initiative ?? '').trim()) return;
    const numeric = Number(initiative);
    if (!Number.isInteger(numeric)) {
      toast.error('Enter a whole-number initiative total');
      return;
    }
    busy.current = true;
    const request = ++revision.current;
    setSubmitting(true);
    try {
      const response = await apiClient.post(`/campaigns/${campaignId}/combat-initiative/submit`, {
        combat_id: state.combat_id,
        initiative: numeric,
        method,
      });
      if (request !== revision.current) return;
      if (response.data?.combat_id !== state.combat_id || response.data?.initiative !== numeric) {
        throw new Error('Could not confirm submission');
      }
      editing.current = false;
      setLoadError('');
      setState(current => ({ ...(current || {}), combat_active: true, submission: response.data }));
      setValue(String(numeric));
      toast.success(`Initiative ${numeric} submitted`);
    } catch (error) {
      if (request !== revision.current) return;
      toast.error(error?.response?.data?.detail || 'Could not submit initiative');
    } finally {
      busy.current = false;
      if (request === revision.current) setSubmitting(false);
    }
  };

  const roll = () => {
    const { natural, total } = rollInitiative(bonus);
    toast.info(`${character.name} rolled ${natural}${bonus ? ` ${bonus >= 0 ? '+' : ''}${bonus}` : ''} = ${total}`);
    submit(total, 'rolled');
  };

  return (
    <section data-testid="player-combat-initiative" style={{ ...shellStyle, padding: compact ? 9 : 11 }}>
      {loadError && (
        <div data-testid="player-combat-initiative-warning" role="status" style={inlineWarningStyle}>
          <AlertTriangle size={14} color={theme.blue} />
          <span>Initiative refresh failed. Showing the last confirmed combat state.</span>
        </div>
      )}
      <header style={headerStyle}>
        <span style={iconWrapStyle}><Swords size={16} color={theme.blue} /></span>
        <span style={{ minWidth: 0, flex: 1 }}>
          <strong style={titleStyle}>Initiative</strong>
          <small style={subtitleStyle}>Combat is active · enter your total or roll here</small>
        </span>
        <button type="button" onClick={load} style={iconButtonStyle} title="Refresh initiative status"><RefreshCw size={13} color={theme.blue} /></button>
      </header>

      <div style={controlsStyle}>
        <label style={fieldStyle}>Final total
          <input
            type="number"
            inputMode="numeric"
            value={value}
            disabled={submitting}
            onChange={event => { editing.current = true; setValue(event.target.value); }}
            onKeyDown={event => { if (event.key === 'Enter') submit(value, 'manual'); }}
            placeholder="e.g. 17"
            style={inputStyle}
          />
        </label>
        <button type="button" onClick={() => submit(value, 'manual')} disabled={submitting || String(value).trim() === ''} style={submitStyle}>
          <Check size={14} color={theme.blue} /> Submit
        </button>
        <button type="button" onClick={roll} disabled={submitting} style={rollStyle}>
          <Dices size={14} color={theme.blue} /> Roll {bonus ? `(${bonus >= 0 ? '+' : ''}${bonus})` : ''}
        </button>
      </div>
      <span style={statusStyle}>{statusText}</span>
    </section>
  );
}

const shellStyle = {
  background: theme.panel,
  backgroundImage: 'none',
  border: `1px solid ${theme.line}`,
  borderLeft: `1px solid ${theme.lineStrong}`,
  borderRadius: 7,
  color: theme.text,
  display: 'grid',
  gap: 8,
  boxShadow: 'none',
};
const unavailableShellStyle = { borderLeft: `1px solid ${theme.blue}` };
const headerStyle = { display: 'flex', gap: 8, alignItems: 'center' };
const iconWrapStyle = { width: 32, height: 32, background: theme.blueSoft, border: `1px solid ${theme.line}`, borderRadius: 5, display: 'grid', placeItems: 'center', flex: '0 0 32px' };
const warningIconWrapStyle = { ...iconWrapStyle, border: '1px solid rgba(var(--guild-c2-rgb), .34)' };
const titleStyle = { display: 'block', color: theme.text, fontSize: 13, fontWeight: 900 };
const subtitleStyle = { display: 'block', marginTop: 1, color: theme.text, fontSize: 11, lineHeight: 1.3 };
const iconButtonStyle = { width: 32, height: 32, border: `1px solid ${theme.line}`, borderRadius: 5, background: theme.card, color: theme.text, display: 'grid', placeItems: 'center', cursor: 'pointer', boxShadow: 'none' };
const inlineWarningStyle = { display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px', background: theme.blueSoft, border: '1px solid rgba(var(--guild-c2-rgb), .24)', borderRadius: 5, color: theme.text, fontSize: 10, fontWeight: 800 };
const controlsStyle = { display: 'grid', gridTemplateColumns: 'minmax(72px, 1fr) auto auto', gap: 5, alignItems: 'end' };
const fieldStyle = { display: 'grid', gap: 3, color: theme.text, fontSize: 9, fontWeight: 900, letterSpacing: '.06em', textTransform: 'uppercase' };
const inputStyle = { width: '100%', minWidth: 0, height: 38, boxSizing: 'border-box', background: theme.input, border: `1px solid ${theme.line}`, borderRadius: 5, color: theme.text, padding: '0 8px', fontSize: 13, outline: 'none', boxShadow: 'none' };
const submitStyle = { height: 38, border: `1px solid ${theme.lineStrong}`, borderRadius: 5, background: theme.card, color: theme.text, padding: '0 9px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5, cursor: 'pointer', fontSize: 11, fontWeight: 900, boxShadow: 'none' };
const rollStyle = { height: 38, border: `1px solid ${theme.line}`, borderRadius: 5, background: theme.card, color: theme.text, padding: '0 9px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5, cursor: 'pointer', fontSize: 11, fontWeight: 850, boxShadow: 'none' };
const statusStyle = { color: theme.text, fontSize: 11, lineHeight: 1.35 };
