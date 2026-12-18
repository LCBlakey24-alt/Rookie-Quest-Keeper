import React, { useMemo, useState } from 'react';
import { CheckCircle2, Dice6, Send, Users } from 'lucide-react';
import { toast } from 'sonner';
import { createDisplayState, publishCampaignDisplayState } from '@/lib/liveDisplayBus';

const fontStack = 'var(--rq-body-font, Manrope, Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif)';

const theme = {
  bg: 'var(--rq-bg-main)',
  panel: 'var(--rq-bg-panel)',
  card: 'var(--rq-card)',
  pink: 'var(--rq-accent-primary)',
  blue: 'var(--rq-secondary)',
  red: 'var(--rq-accent-primary)',
  text: 'var(--rq-text-primary)',
  soft: 'var(--rq-text-primary)',
  muted: 'var(--rq-text-primary)',
  line: 'var(--rq-border-default)',
  lineStrong: 'var(--rq-border-strong)',
};

const QUICK_CHECKS = [
  { id: 'persuasion', label: 'Persuasion', ability: 'Charisma' },
  { id: 'perception', label: 'Perception', ability: 'Wisdom' },
  { id: 'investigation', label: 'Investigation', ability: 'Intelligence' },
  { id: 'stealth', label: 'Stealth', ability: 'Dexterity' },
  { id: 'athletics', label: 'Athletics', ability: 'Strength' },
  { id: 'acrobatics', label: 'Acrobatics', ability: 'Dexterity' },
  { id: 'insight', label: 'Insight', ability: 'Wisdom' },
  { id: 'deception', label: 'Deception', ability: 'Charisma' },
  { id: 'intimidation', label: 'Intimidation', ability: 'Charisma' },
  { id: 'survival', label: 'Survival', ability: 'Wisdom' },
  { id: 'arcana', label: 'Arcana', ability: 'Intelligence' },
  { id: 'medicine', label: 'Medicine', ability: 'Wisdom' },
];

function playerId(player = {}, index = 0) {
  return String(player.id || player.character_id || player.player_id || player.user_id || player.name || `player-${index}`);
}

function playerName(player = {}) {
  return player.name || player.character_name || player.display_name || player.player_name || 'Unnamed Hero';
}

function normalisePlayer(player = {}, index = 0) {
  return {
    id: playerId(player, index),
    name: playerName(player),
    playerName: player.playerName || player.player_name || player.owner_name || '',
    className: player.className || player.class_name || player.character_class || player.class || '',
    imageUrl: player.imageUrl || player.image_url || player.avatar_url || player.portrait_url || player.character_image || '',
    status: 'pending',
  };
}

function makeRequestId() {
  return `group-check-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function GroupCheckRequestPanel({ campaignId, players = [] }) {
  const party = useMemo(() => players.map(normalisePlayer).filter(player => player.name), [players]);
  const [selectedCheckId, setSelectedCheckId] = useState('persuasion');
  const [dc, setDc] = useState('15');
  const [targetMode, setTargetMode] = useState('all');
  const [selectedPlayerIds, setSelectedPlayerIds] = useState([]);

  const selectedCheck = QUICK_CHECKS.find(check => check.id === selectedCheckId) || QUICK_CHECKS[0];
  const selectedParty = targetMode === 'all' ? party : party.filter(player => selectedPlayerIds.includes(player.id));
  const selectedCount = selectedParty.length;
  // One normalised DC for both the summary and the payload, so the summary
  // never shows a DC (0, text) that the display will not receive.
  const parsedDc = Number(dc);
  const effectiveDc = Number.isFinite(parsedDc) && parsedDc > 0 ? parsedDc : null;

  const togglePlayer = (id) => {
    setSelectedPlayerIds(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
  };

  const sendGroupCheck = () => {
    if (!campaignId) return;
    if (!selectedCount) {
      toast.error('No players selected', { description: 'Choose all players or select at least one hero for the check.' });
      return;
    }

    const requestId = makeRequestId();
    const payload = {
      id: requestId,
      group_check_id: requestId,
      eyebrow: 'Group Check Requested',
      title: `${selectedCheck.label} Check`,
      subtitle: `GM requests ${selectedCount === party.length ? 'the party' : `${selectedCount} player${selectedCount === 1 ? '' : 's'}`} to roll ${selectedCheck.label}.`,
      check_name: selectedCheck.label,
      ability: selectedCheck.ability,
      notation: '1d20',
      dc: effectiveDc,
      status: 'collecting',
      requested_at: new Date().toISOString(),
      party: selectedParty.map(player => ({ ...player, status: 'pending' })),
      results: [],
      display_target: 'standing-tv',
    };

    publishCampaignDisplayState(campaignId, createDisplayState('group-check', payload));
    toast.success(`${selectedCheck.label} check requested`, {
      description: `${selectedCount} player${selectedCount === 1 ? '' : 's'} queued on the extended display${payload.dc ? ` · DC ${payload.dc}` : ''}.`,
    });
  };

  return (
    <section style={shellStyle} data-testid="group-check-request-panel">
      <div style={headerStyle}>
        <div style={titleBlockStyle}>
          <span style={iconStyle}><Dice6 size={17} /></span>
          <div>
            <p style={eyebrowStyle}>Group checks</p>
            <h2 style={titleStyle}>Request a party roll</h2>
            <p style={selectionStyle} data-testid="group-check-selection">
              {selectedCheck.label} ({selectedCheck.ability}){effectiveDc ? ` · DC ${effectiveDc}` : ''}
            </p>
          </div>
        </div>
        <button type="button" onClick={sendGroupCheck} style={primaryButtonStyle} data-testid="send-group-check-request">
          <Send size={15} /> Request Roll
        </button>
      </div>

      <div style={bodyStyle}>
        {/* Label-only chips: the ability is in the title above and the tooltip,
            so twelve checks wrap into two or three short rows. */}
        <div style={checkGridStyle} role="group" aria-label="Check">
          {QUICK_CHECKS.map(check => (
            <button
              key={check.id}
              type="button"
              onClick={() => setSelectedCheckId(check.id)}
              aria-pressed={check.id === selectedCheckId}
              title={`${check.label} (${check.ability})`}
              style={checkButtonStyle(check.id === selectedCheckId)}
            >
              {check.label}
            </button>
          ))}
        </div>

        <div style={controlRowStyle}>
          <label style={fieldStyle}>
            <span>DC</span>
            <input value={dc} onChange={(event) => setDc(event.target.value)} inputMode="numeric" placeholder="Optional" aria-label="Difficulty DC" style={inputStyle} data-testid="group-check-dc-input" />
          </label>
          <label style={fieldStyle}>
            <span>Targets</span>
            <select value={targetMode} onChange={(event) => setTargetMode(event.target.value)} style={inputStyle} data-testid="group-check-target-mode">
              <option value="all">All players</option>
              <option value="selected">Selected players</option>
            </select>
          </label>
          <div style={summaryStyle}>
            <Users size={15} />
            <strong>{selectedCount}</strong>
            <span>queued</span>
          </div>
        </div>

        {targetMode === 'selected' && (
          <div style={playerGridStyle} data-testid="group-check-player-selector">
            {party.map(player => (
              <button key={player.id} type="button" onClick={() => togglePlayer(player.id)} style={playerPillStyle(selectedPlayerIds.includes(player.id))}>
                {selectedPlayerIds.includes(player.id) && <CheckCircle2 size={13} />}
                <span>{player.name}</span>
              </button>
            ))}
            {party.length === 0 && <p style={mutedStyle}>No linked campaign players found yet.</p>}
          </div>
        )}
      </div>
    </section>
  );
}

const shellStyle = { background: theme.panel, border: `1px solid ${theme.line}`, borderLeft: `1px solid ${theme.pink}`, color: theme.text, padding: 10, display: 'grid', gap: 10, fontFamily: fontStack, boxShadow: 'none' };
const headerStyle = { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' };
const titleBlockStyle = { display: 'flex', alignItems: 'flex-start', gap: 10, minWidth: 0 };
const iconStyle = { width: 36, height: 36, display: 'grid', placeItems: 'center', background: theme.card, color: theme.blue, border: `1px solid ${theme.line}`, boxShadow: 'none' };
const eyebrowStyle = { margin: 0, color: theme.muted, fontSize: 10, fontWeight: 950, letterSpacing: '0.1em', textTransform: 'uppercase' };
const titleStyle = { margin: '1px 0 3px', color: theme.text, fontSize: 18, fontWeight: 950, lineHeight: 1.08 };
const bodyStyle = { display: 'grid', gap: 9 };
const selectionStyle = { margin: 0, color: theme.soft, fontSize: 12, fontWeight: 700 };
const checkGridStyle = { display: 'flex', flexWrap: 'wrap', gap: 6 };
const checkButtonStyle = (active) => ({ minHeight: 44, fontSize: 13, fontWeight: active ? 900 : 700, border: `1px solid ${active ? theme.pink : theme.line}`, background: active ? 'rgba(var(--guild-h3-rgb),0.10)' : theme.card, color: theme.text, padding: '0 11px', cursor: 'pointer', fontFamily: fontStack, boxShadow: 'none' });
// DC, targets and the queued count stay on one row at every width.
const controlRowStyle = { display: 'grid', gridTemplateColumns: '72px minmax(0, 1fr) auto', gap: 7, alignItems: 'end' };
const fieldStyle = { display: 'grid', gap: 4, color: theme.muted, fontSize: 10, fontWeight: 950, textTransform: 'uppercase', letterSpacing: '0.08em' };
const inputStyle = { minWidth: 0, minHeight: 44, background: theme.bg, color: theme.text, border: `1px solid ${theme.lineStrong}`, padding: '0 8px', outline: 'none', fontFamily: fontStack };
const primaryButtonStyle = { minHeight: 44, border: `1px solid ${theme.pink}`, background: theme.card, color: theme.text, padding: '0 11px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 7, fontWeight: 950, cursor: 'pointer', fontFamily: fontStack };
const summaryStyle = { minHeight: 44, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '0 10px', background: theme.bg, border: `1px solid ${theme.line}`, color: theme.text, fontSize: 12, fontWeight: 950, textTransform: 'uppercase' };
const playerGridStyle = { display: 'flex', gap: 6, flexWrap: 'wrap', maxHeight: 116, overflowY: 'auto', padding: 8, background: theme.bg, border: `1px solid ${theme.line}` };
const playerPillStyle = (active) => ({ minHeight: 44, display: 'inline-flex', alignItems: 'center', gap: 6, border: `1px solid ${active ? theme.pink : theme.line}`, background: active ? 'rgba(var(--guild-h3-rgb),0.10)' : theme.bg, color: theme.text, padding: '0 9px', fontSize: 12, fontWeight: 900, cursor: 'pointer', fontFamily: fontStack });
const mutedStyle = { margin: 0, color: theme.muted, fontSize: 12 };

if (typeof document !== 'undefined' && !document.getElementById('rqk-group-check-request-css')) {
  const style = document.createElement('style');
  style.id = 'rqk-group-check-request-css';
  style.textContent = `
    [data-testid="group-check-request-panel"] button { transition: transform 160ms ease, filter 160ms ease, border-color 160ms ease; }
    [data-testid="group-check-request-panel"] button:hover { transform: translateY(-1px); filter: brightness(1.08); }
    [data-testid="group-check-request-panel"] button span { color: #FFFFFF; font-size: 11px; }
  `;
  document.head.appendChild(style);
}
