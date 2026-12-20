import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dice6, HeartPulse, Maximize2, Minimize2, Monitor, Shield, ShieldCheck, Skull, Sparkles, Swords, Table2, Users, Zap } from 'lucide-react';
import { useParams, useSearchParams } from 'react-router-dom';
import apiClient from '@/lib/apiClient';
import { currentDisplayAccount, isOfflineResponse, loadDisplayState, subscribeDisplayState, subscribeRemoteDisplayState } from '@/lib/liveDisplayBus';
import { AUTH_TOKEN_KEY } from '@/lib/auth';
import { normalizeCampaignCharacter } from '@/data/campaignCharacterBridge';
import GroupCheckDisplay from '@/components/gm/GroupCheckDisplay';
import DisplayHexPortrait from '@/components/gm/DisplayHexPortrait';
import HexBackdrop from '@/components/guild-motif/HexBackdrop';
import { getContainedMapRect } from '@/data/containedMapGeometry';
import { getPlayerDisplayTarget } from '@/data/playerDisplayTarget';
import { rollActorDisplayName } from '@/lib/rollActorLabels';
import { clampMapPercent, getCombatTokenMapPosition, isPlayerVisibleCombatToken } from '@/data/playerDisplayCombatTokens';
import { GENERIC_COMBAT_TERRAINS, genericCombatBackdropStyle } from '@/data/genericCombatTerrain';
import PaintedTerrainBackdrop, { readPaintedTerrainGrid } from '@/components/gm/PaintedTerrainBackdrop';
import { useTvDisplay } from './useTvDisplay';
import useDisplayReceipt from './useDisplayReceipt';
import './PlayerDisplayPage.css';

const fontStack = 'var(--rq-body-font, Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif)';
const titleFont = 'var(--rq-font-display, Inter, system-ui, sans-serif)';
const theme = {
  bg: 'var(--rq-bg-main, #111214)',
  panel: 'var(--rq-bg-panel, #1A1B1F)',
  card: 'var(--rq-card, #1F2024)',
  // Compatibility alias: historical code calls the brand accent 'red'.
  red: 'var(--rq-primary, #F2994A)',
  danger: 'var(--rq-danger, #B94A4F)',
  text: 'var(--rq-text-primary, #EDEDEF)',
  soft: 'var(--rq-text-secondary, rgba(255, 255, 255,0.78))',
  muted: 'var(--rq-text-muted, rgba(255, 255, 255,0.60))',
  line: 'var(--rq-line, rgba(156, 156, 163,0.14))',
  lineStrong: 'var(--rq-line-strong, rgba(var(--guild-c1-rgb), 0.30))',
};

function normaliseTarget(target) { return target === 'virtual-table' ? 'virtual-table' : 'standing-tv'; }
function displayTargetFor(state, urlTarget) { return getPlayerDisplayTarget(urlTarget, state?.payload?.display_target); }
function isTable(target) { return target === 'virtual-table'; }
function signed(value = 0) { return Number(value || 0) >= 0 ? `+${Number(value || 0)}` : `${value}`; }
function modeLabel(mode) {
  if (mode === 'title') return 'Scene title';
  if (mode === 'table-result') return 'Roll table';
  if (mode === 'image') return 'Map / image';
  if (mode === 'npc-grid') return 'NPC reveal';
  if (mode === 'shop') return 'Shop catalog';
  if (mode === 'combat') return 'Combat HUD';
  if (mode === 'battle-start') return 'Battle Starting';
  if (mode === 'group-check') return 'Group check';
  if (mode === 'end-session-stats') return 'Session recap';
  return 'Ready screen';
}

function pickImage(value = {}) {
  const character = value.character || value.raw?.character || value.raw || value;
  return character.image_url || character.avatar_url || character.portrait_url || character.character_image || character.character_portrait || character.token_url || character.thumbnail_url || value.image_url || value.avatar_url || value.portrait_url || value.portraitUrl || value.imageUrl || value.token_url || '';
}

// Directory entries are public summaries, not combat sheets. Never turn
// missing stats into a zero-HP or first-level character on the shared screen.
function directoryMember(row) {
  const text = value => typeof value === 'string' ? value.trim() : '';
  const name = text(row?.character_name) || text(row?.name);
  if (!name) return null;
  const level = Number(row.level);
  return {
    id: text(row.id) || name,
    name,
    level: Number.isInteger(level) && level > 0 ? level : null,
    className: text(row.character_class) || text(row.class_name),
    summaryOnly: true,
  };
}

function normalisePartyMember(value = {}) {
  const base = normalizeCampaignCharacter(value);
  const raw = base.raw || value;
  return {
    ...base,
    id: base.id || raw.id || raw.player_id || raw.user_id || base.name,
    imageUrl: base.imageUrl || base.portraitUrl || pickImage(raw) || pickImage(base),
    ac: base.ac || base.armorClass || raw.ac || raw.armor_class || 0,
    hp: base.hp ?? base.currentHp ?? raw.hp ?? raw.current_hp ?? raw.current_hit_points ?? base.maxHp ?? 0,
    maxHp: base.maxHp || raw.max_hp || raw.max_hit_points || raw.hp || 0,
    hpPercent: Number.isFinite(Number(base.hpPercent)) ? base.hpPercent : 0,
    hpStatus: base.hpStatus || 'healthy',
    speed: base.speed || raw.speed || 30,
    initiative: base.initiative ?? raw.initiative ?? raw.initiative_bonus ?? 0,
    initiativeLabel: value.initiativeLabel === '—' ? '—' : base.initiativeLabel || signed(base.initiative ?? raw.initiative),
    passivePerception: base.passivePerception || raw.passive_perception || raw.passivePerception || 10,
  };
}

function normaliseCombatToken(token = {}, index = 0) {
  const id = String(token.id || token.combatant_id || token.monster_id || token.npc_id || token.name || `combatant-${index}`);
  const type = String(token.type || token.kind || token.role || 'enemy').toLowerCase().includes('npc') ? 'npc' : String(token.type || token.kind || '').toLowerCase().includes('player') ? 'player' : 'enemy';
  const name = token.name || token.monster_name || token.display_name || token.creature_name || 'Visible Creature';
  const maxHp = Number(token.max_hp ?? token.maxHp ?? token.hp_max ?? 0) || 0;
  const hp = Number(token.current_hp ?? token.currentHp ?? token.hp ?? maxHp) || 0;
  const hpPercent = maxHp ? Math.max(0, Math.min(100, Math.round((hp / maxHp) * 100))) : 0;
  const position = getCombatTokenMapPosition(token);
  return {
    id,
    type,
    name,
    imageUrl: pickImage(token),
    image_url: pickImage(token),
    x: position?.x ?? null,
    y: position?.y ?? null,
    ac: Number(token.ac ?? token.armor_class ?? 0) || 0,
    hp,
    maxHp,
    hpPercent,
    hpStatus: maxHp && hp <= 0 ? 'down' : hpPercent <= 33 ? 'bloodied' : hpPercent <= 66 ? 'hurt' : 'healthy',
    initiative: Number(token.initiative ?? token.initiative_bonus ?? token.init ?? 0) || 0,
    initiativeLabel: signed(token.initiative ?? token.initiative_bonus ?? token.init ?? 0),
    speed: Number(token.speed ?? 0) || 0,
    passivePerception: Number(token.passive_perception ?? token.passivePerception ?? 0) || 0,
    hidden: token.hidden === true,
  };
}

function buildCombatRoster(partyMembers = [], tokens = []) {
  const players = partyMembers.map((member, index) => ({ ...member, rawId: String(member.id || index), id: `player-${member.id || index}`, type: 'player', subtitle: `${member.className || 'Adventurer'}${member.race ? ` · ${member.race}` : ''}` }));
  const creatures = tokens.filter(isPlayerVisibleCombatToken);
  const score = row => row.initiativeLabel === '—' ? -Infinity : Number(row.initiative || 0);
  return [...players, ...creatures].sort((a, b) => score(b) - score(a));
}

// Live Play names a player's turn "player-<id>"; the combat page uses the
// combatant's own id. Either should light up the same card.
function isActiveCombatant(item, activeId) {
  if (!activeId) return false;
  return String(item.id) === activeId || (item.rawId !== undefined && String(item.rawId) === activeId);
}

/**
 * The player display. With `tvCode` it is the TV link: no sign-in, it
 * reads the campaign's public display by code every few seconds.
 */
export default function PlayerDisplayPage({ tvCode = '' }) {
  const { campaignId } = useParams();
  const [accountId, setAccountId] = useState(() => currentDisplayAccount());
  useEffect(() => {
    const refresh = () => setAccountId(currentDisplayAccount());
    const onStorage = event => { if (event.key === null || event.key === AUTH_TOKEN_KEY) refresh(); };
    window.addEventListener('rqk:auth-scope-changed', refresh);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('rqk:auth-scope-changed', refresh);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Remount before painting a different account's first frame, including the
  // roster and any previous access state. TV links have their own identity.
  if (tvCode) return <DisplayScreen key={`tv:${tvCode}`} tvCode={tvCode} />;
  return <DisplayScreen key={JSON.stringify([campaignId, accountId])} routeCampaignId={campaignId} accountId={accountId} />;
}

function DisplayScreen({ tvCode, routeCampaignId, accountId = '' }) {
  const tvMode = Boolean(tvCode);
  const [tvCampaignId, setTvCampaignId] = useState('');
  const campaignId = tvMode ? tvCampaignId : routeCampaignId;
  const [searchParams] = useSearchParams();
  const urlTarget = searchParams.get('target');
  // Opened for the TV (Live Play's Open TV, or the TV link): offer one big
  // fullscreen button, since browsers only go fullscreen after a tap there.
  const [presentPrompt, setPresentPrompt] = useState(() => searchParams.get('present') === '1' || Boolean(tvCode));
  const [state, setState] = useState(() => loadDisplayState(campaignId, accountId));
  // 'checking' | 'synced' | 'offline' | 'denied' | 'signed-out'
  const [syncStatus, setSyncStatus] = useState(() => (tvMode || accountId ? 'checking' : 'signed-out'));
  const [remoteVersion, setRemoteVersion] = useState(null);
  const [party, setParty] = useState([]);
  const [partyRefreshFailed, setPartyRefreshFailed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  // The fixed fullscreen control sits over the status bar; its real width
  // (global button styles enlarge it on desktop) decides how much room the
  // bar keeps clear so status text such as "Party sync unavailable" shows.
  const fullscreenButtonRef = useRef(null);
  const [fullscreenClearance, setFullscreenClearance] = useState(FULLSCREEN_CLEARANCE);
  useEffect(() => {
    const measure = () => {
      const width = fullscreenButtonRef.current?.getBoundingClientRect().width || 0;
      if (width) setFullscreenClearance(Math.ceil(width) + 28);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [fullscreen]);
  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      // Browser denied a fullscreen request; the player display remains usable.
    }
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFullscreenChange);
    onFullscreenChange();
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  const showTvScene = useCallback((scene, players) => {
    setTvCampaignId(scene.campaign_id || '');
    setState(scene);
    setParty(players.map(directoryMember).filter(Boolean));
  }, []);
  useTvDisplay(tvCode, showTvScene, setSyncStatus);

  useEffect(() => {
    if (tvMode) return undefined;
    // Switching campaign or account starts from that pair's own last-known
    // state (or blank) -- never from what was on screen a moment ago.
    setRemoteVersion(null);
    setState(loadDisplayState(campaignId, accountId));
    if (!accountId) {
      setSyncStatus('signed-out');
      return undefined;
    }
    setSyncStatus('checking');
    const unsubscribeLocal = subscribeDisplayState(campaignId, setState, accountId);
    const unsubscribeRemote = subscribeRemoteDisplayState(campaignId, scene => {
      setRemoteVersion({ accountId, syncId: scene.sync_id, updatedAt: scene.updated_at });
      setState(scene);
    }, { account: accountId, onStatus: setSyncStatus });
    return () => { unsubscribeLocal(); unsubscribeRemote(); };
  }, [campaignId, accountId, tvMode]);

  const restricted = syncStatus === 'denied' || syncStatus === 'signed-out';

  useEffect(() => {
    const onKeyDown = (event) => {
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target?.tagName) || event.target?.isContentEditable;
      if (event.key?.toLowerCase() === 'f' && !typing && !event.repeat &&
          !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleFullscreen]);

  const target = displayTargetFor(state, urlTarget);
  const mode = state?.mode || 'blank';
  const payload = state?.payload || {};
  const canShowSidebar = !restricted && !isTable(target) && !['combat', 'battle-start', 'group-check'].includes(mode);
  const needsDirectory = !tvMode && canShowSidebar
    && !(Array.isArray(payload.party) && payload.party.length);
  useEffect(() => {
    // The TV link brings its own public roster. A battle only ever uses
    // its revealed combatants, even on an old scene with no party field.
    if (tvMode) return undefined;
    setParty([]);
    setPartyRefreshFailed(false);
    if (!needsDirectory || !accountId || !campaignId) return undefined;
    let cancelled = false;
    let issued = 0;
    let settled = 0;
    const fetchParty = async () => {
      const request = ++issued;
      const current = () => !cancelled && request > settled && currentDisplayAccount() === accountId;
      try {
        const response = await apiClient.get(`/player/campaign/${encodeURIComponent(campaignId)}`, {
          rqkExpectedAuthScope: `user:${accountId}`,
        });
        if (!current()) return;
        const data = response?.data;
        if (isOfflineResponse(response) || data?.id !== campaignId || !Array.isArray(data.party)) {
          throw new Error('Unconfirmed party response');
        }
        const members = data.party.map(directoryMember);
        if (members.some(member => !member)) throw new Error('Invalid roster');
        settled = request;
        setParty(members);
        setPartyRefreshFailed(false);
      } catch (error) {
        if (!current()) return;
        settled = request;
        // Access loss must clear the directory immediately. Only a transient
        // failure can keep this account's last confirmed roster on screen.
        if ([401, 403, 404].includes(error?.response?.status)) setParty([]);
        setPartyRefreshFailed(true);
      }
    };
    fetchParty();
    const timer = window.setInterval(fetchParty, 15000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [campaignId, accountId, tvMode, needsDirectory]);

  const updatedLabel = useMemo(() => {
    if (!state?.updated_at) return '';
    try { return new Date(state.updated_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
    catch { return ''; }
  }, [state]);

  const showPrompt = presentPrompt && !fullscreen && !restricted;
  // Same-device broadcasts can arrive before a write succeeds. Only a
  // matching remote revision may be confirmed to the GM.
  const fromServer = tvMode || (remoteVersion?.accountId === accountId
    && remoteVersion.syncId === state?.sync_id && remoteVersion.updatedAt === state?.updated_at);
  const displayStatus = syncStatus === 'synced' && !fromServer ? 'local' : syncStatus;
  useDisplayReceipt({
    tvCode, campaignId, account: accountId, state, target,
    visible: displayStatus === 'synced' && !showPrompt,
  });
  const partyMembers = useMemo(() => {
    // Apply visibility to old cached states as well. Never refill an explicit
    // combat roster from the campaign directory, even when everyone is hidden.
    if (mode === 'group-check') return []; // The request supplies its own eligible characters.
    if (mode === 'combat') {
      if (!Array.isArray(payload.party)) return [];
      return payload.party.filter(isPlayerVisibleCombatToken).map(normalisePartyMember).filter(member => member?.name);
    }
    const fromPayload = Array.isArray(payload.party) ? payload.party.map(normalisePartyMember) : [];
    return (fromPayload.length ? fromPayload : party).filter(member => member?.name).slice(0, 10);
  }, [payload.party, party, mode]);
  const showPartySidebar = canShowSidebar && partyMembers.length > 0;
  const syncLabel = syncLabelFor(displayStatus, updatedLabel, mode);

  return (
    <main className="rqk-player-display" style={pageStyle(target)} data-testid="player-display-page" data-display-target={target} data-display-mode={mode}>
      {/* The site's slowly turning hexagons, behind the whole display. */}
      <HexBackdrop />
      {showPrompt && (
        <div className="rqk-player-display__present" role="dialog" aria-label="Show on this screen">
          <button type="button" className="rqk-player-display__present-go" onClick={toggleFullscreen} data-testid="present-fullscreen">
            <Maximize2 size={28} aria-hidden="true" /> Show fullscreen
          </button>
          <p>Tap once on the TV screen. Press F any time to switch.</p>
          <button type="button" className="rqk-player-display__present-skip" onClick={() => setPresentPrompt(false)}>Not now</button>
        </div>
      )}
      <button type="button" ref={fullscreenButtonRef} className="rqk-player-display__fullscreen" onClick={toggleFullscreen} style={fullscreenButtonStyle}
        aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
        title={fullscreen ? 'Exit fullscreen (F or Esc)' : 'Enter fullscreen (F)'}>
        {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        {fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
      </button>
      <div className="rqk-player-display__frame" style={chromeFrameStyle(target)}>
        <header className="rqk-player-display__status" style={{ ...displayStatusBarStyle(target), '--rqk-fullscreen-clearance': `${fullscreenClearance}px` }}>
          <span style={brandMarkStyle}><Sparkles size={14} /> Rookie Quest Keeper</span>
          <span style={statusPillStyle(target)}>{isTable(target) ? <Table2 size={13} /> : <Monitor size={13} />} {isTable(target) ? 'Virtual Table' : 'Standing TV'}</span>
          <span style={statusPillStyle(target)}><ShieldCheck size={13} /> Player-safe</span>
          <span style={modeChipStyle}>{modeLabel(mode)}</span>
          {needsDirectory && partyRefreshFailed && <span role="status" style={partyWarningStyle}>Party sync unavailable{partyMembers.length ? ' · last-known roster shown' : ''}</span>}
        </header>
        <div className="rqk-player-display__stage" style={displayGridStyle(target, showPartySidebar)}>
          {showPartySidebar && <PartySidebar members={partyMembers} />}
          {restricted
            ? <AccessNotice status={syncStatus} tvMode={tvMode} />
            : <DisplayContent state={state} target={target} hasPartySidebar={showPartySidebar} partyMembers={partyMembers} />}
        </div>
        {!restricted && <PlayerBanner banner={payload.banner} target={target} />}
      </div>
      <footer className="rqk-player-display__footer" style={footerStyle(target)}>
        <span>{isTable(target) ? <Table2 size={13} /> : <Monitor size={13} />} {isTable(target) ? 'Map-first table display' : 'Cinematic player display'}</span>
        <span data-testid="player-display-sync-status" data-sync-status={displayStatus}>{syncLabel} · {fullscreen ? 'F or Esc to exit fullscreen' : 'Press F for fullscreen'}</span>
      </footer>
    </main>
  );
}

function DisplayContent({ state, target, hasPartySidebar = false, partyMembers = [] }) {
  const mode = state?.mode || 'blank';
  const payload = state?.payload || {};
  const key = `${mode}-${state?.updated_at || 'empty'}-${target}`;
  if (mode === 'title') return <TitleDisplay key={key} payload={payload} target={target} hasPartySidebar={hasPartySidebar} />;
  if (mode === 'table-result') return <TableResultDisplay key={key} payload={payload} target={target} />;
  if (mode === 'image') return <ImageDisplay key={key} payload={payload} target={target} hasPartySidebar={hasPartySidebar} />;
  if (mode === 'npc-grid') return <NPCGridDisplay key={key} payload={payload} target={target} />;
  if (mode === 'shop') return <ShopDisplay key={key} payload={payload} target={target} />;
  if (mode === 'battle-start') return <BattleStartDisplay target={target} />;
  // A turn, move or phone submission changes updated_at. Keep the same
  // mounted map and warning until the actual fight or display target changes.
  if (mode === 'combat') return <CombatDisplay key={`${target}-${payload.combat_id || payload.battle_started_at || 'current'}`} payload={payload} target={target} partyMembers={partyMembers} />;
  if (mode === 'group-check') return <GroupCheckDisplay key={key} payload={payload} target={target} />;
  if (mode === 'end-session-stats') return <EndSessionStatsDisplay key={key} payload={payload} target={target} />;
  return <BlankDisplay key={key} payload={payload} target={target} />;
}

function ShopDisplay({ payload, target }) {
  const items = Array.isArray(payload.items) ? payload.items : [];
  return (
    <section data-testid="player-display-shop" className="rqk-player-display__shop" style={{
      display: 'grid', alignContent: isTable(target) ? 'start' : 'center', gap: isTable(target) ? 12 : 24,
      padding: isTable(target) ? 16 : 'clamp(20px, 4vw, 60px)',
      height: '100%', minHeight: 0, overflowY: 'auto', background: theme.bg,
    }}>
      <header className="rqk-player-display__shop-head" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 20, flexWrap: 'wrap' }}>
        <div>
          <p style={{ color: theme.red, fontSize: 14, fontWeight: 800, textTransform: 'uppercase' }}>Shop & Supplies</p>
          <h1 style={{ color: theme.text, fontSize: 'clamp(28px, 4vw, 58px)', margin: 0 }}>{payload.title || 'Shop'}</h1>
          {payload.subtitle && <p style={{ color: theme.soft }}>{payload.subtitle}</p>}
        </div>
        {payload.image_url && <img src={payload.image_url} alt="Shop" style={{ maxWidth: isTable(target) ? 110 : 220, maxHeight: isTable(target) ? 95 : 160, objectFit: 'cover' }} />}
      </header>
      <div className="rqk-player-display__shop-board" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 10 }}>
        {items.map((item, index) => <React.Fragment key={String(index) + '-' + String(item.name)}>
          <div style={{ display: 'grid', gap: 3, padding: '12px 0', borderBottom: '1px solid ' + theme.line }}>
            <strong style={{ fontSize: isTable(target) ? 16 : 23 }}>{item.name || 'Item'}</strong>
            {item.quantity !== null && item.quantity !== undefined && <small style={{ color: theme.soft }}>{item.quantity === 0 ? 'Out of stock' : 'In stock: ' + item.quantity}</small>}
          </div>
          <strong style={{ alignSelf: 'center', textAlign: 'right', fontSize: isTable(target) ? 16 : 23 }}>{item.price || 'Price unavailable'}</strong>
        </React.Fragment>)}
      </div>
      {!items.length && <p>No priced stock has been revealed.</p>}
    </section>
  );
}

function PartySidebar({ members }) {
  return (
    <aside className="rqk-player-display__party" style={partySidebarStyle} data-testid="standing-tv-party-sidebar">
      <div style={partyHeaderStyle}><p style={partyEyebrowStyle}>Party Status</p><strong>{members.length} Player{members.length === 1 ? '' : 's'}</strong></div>
      <div style={partyListStyle}>{members.map(member => <PartyCard key={member.id || member.name} member={member} />)}</div>
    </aside>
  );
}

function PartyCard({ member }) {
  if (member.summaryOnly) return (
    <article className="rqk-display-card" style={partyCardStyle()}>
      <DisplayHexPortrait name={member.name} tone="cool" size={52} />
      <div style={partyInfoStyle}>
        <div style={partyNameRowStyle}><strong>{member.name}</strong>{member.level && <span>Lv {member.level}</span>}</div>
        {member.className && <p style={partySubStyle}>{member.className}</p>}
      </div>
    </article>
  );
  const hpPercent = Number.isFinite(Number(member.hpPercent)) ? Number(member.hpPercent) : member.maxHp ? Math.max(0, Math.min(100, Math.round((Number(member.hp || 0) / Number(member.maxHp || 1)) * 100))) : 0;
  const initLabel = member.initiativeLabel || signed(member.initiative);
  return (
    <article className="rqk-display-card" data-health={member.hpStatus || 'healthy'} style={partyCardStyle(member.hpStatus)}>
      <DisplayHexPortrait imageUrl={member.imageUrl} name={member.name} tone="cool" size={52} hpPercent={hpPercent} hpStatus={member.hpStatus} />
      <div style={partyInfoStyle}>
        <div style={partyNameRowStyle}><strong>{member.name || 'Unknown Hero'}</strong><span>Lv {member.level || 1}</span></div>
        <p style={partySubStyle}>{member.className || 'Adventurer'}{member.race ? ` · ${member.race}` : ''}</p>
        <div style={hpBarShellStyle}><span style={hpBarFillStyle(hpPercent, member.hpStatus)} /></div>
        <div style={miniStatsGridStyle}>
          <StatPill icon={<HeartPulse size={12} />} label="HP" value={`${member.hp || 0}/${member.maxHp || 0}`} />
          <StatPill icon={<Shield size={12} />} label="AC" value={member.ac || '-'} />
          <StatPill icon={<Zap size={12} />} label="INIT" value={initLabel} />
          
        </div>
      </div>
    </article>
  );
}

function StatPill({ icon, label, value }) { return <span style={statPillStyle}>{icon}<em>{label}</em><strong>{value}</strong></span>; }

function PlayerBanner({ banner, target }) {
  if (!banner?.text && !banner?.title) return null;
  return <aside key={banner.id || banner.text || banner.title} style={bannerOverlayStyle(target, banner.tone)}><div style={bannerIconStyle(target)}><Sparkles size={isTable(target) ? 16 : 22} /></div><div style={{ minWidth: 0 }}><p style={bannerEyebrowStyle(target)}>{banner.eyebrow || 'Announcement'}</p><strong style={bannerTextStyle(target)}>{banner.text || banner.title}</strong>{banner.subtitle && <span style={bannerSubTextStyle(target)}>{banner.subtitle}</span>}</div></aside>;
}

function BlankDisplay({ payload, target }) { return <section style={blankStyle(target)}><div style={sigilStyle(target)}><Monitor size={isTable(target) ? 34 : 54} /></div><p style={eyebrowStyle(target)}>{isTable(target) ? 'Virtual table ready' : 'Player screen ready'}</p><h1 style={blankTitleStyle(target)}>{payload?.title || 'Waiting for the GM'}</h1><p style={blankTextStyle(target)}>{payload?.subtitle || 'Scenes, maps, handouts, NPCs, combat reveals, and table results will appear here.'}</p><div style={readyGridStyle(target)}><span>Clean player view</span><span>No GM notes</span><span>Live synced</span></div></section>; }
function TitleDisplay({ payload, target, hasPartySidebar }) { return <section style={titleDisplayStyle(target, hasPartySidebar)}><div className="rqk-player-display__title-plate" style={titlePlateStyle(target)}><p style={eyebrowStyle(target)}>{payload.eyebrow || 'Scene'}</p><h1 style={sceneTitleStyle(target, hasPartySidebar)}>{payload.title || 'Untitled Scene'}</h1>{payload.subtitle && <p style={sceneSubtitleStyle(target)}>{payload.subtitle}</p>}</div></section>; }
function TableResultDisplay({ payload, target }) { return <section style={tableResultShellStyle(target)}><div style={diceSealStyle(target)}><Dice6 size={isTable(target) ? 32 : 54} /></div><p style={eyebrowStyle(target)}>{payload.eyebrow || 'Table Roll'}</p><h1 style={tableResultTitleStyle(target)}>{payload.title || 'Roll Table'}</h1><strong style={tableRollNumberStyle(target)}>{payload.die || 'd20'} → {payload.roll || '?'}</strong><p style={tableResultTextStyle(target)}>{payload.result || 'No result sent yet.'}</p></section>; }
function DisplayArtwork({ src, alt, target, style, unavailable, onLoad, onError }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div style={missingImageStyle(target)}>
        <div className="rqk-display-artwork-error">
          <span role="status" aria-label="Artwork">{unavailable}</span>
          <button type="button" onClick={() => setFailed(false)}>Retry image</button>
        </div>
      </div>
    );
  }
  return <img src={src} alt={alt} style={style} onLoad={onLoad} onError={() => {
    setFailed(true);
    onError?.();
  }} />;
}

function ImageDisplay({ payload, target, hasPartySidebar }) {
  return (
    <section style={imageShellStyle(target, hasPartySidebar)}>
      <div style={imageStageStyle(target)}>
        {payload.image_url
          ? <DisplayArtwork key={payload.image_url} src={payload.image_url} alt={payload.title || 'Player display image'}
              target={target} style={mainImageStyle(target)} unavailable="Scene image unavailable" />
          : <div style={missingImageStyle(target)}>No image selected</div>}
      </div>
      {(payload.title || payload.caption) && (
        <div style={imageCaptionPanelStyle(target)}>
          {payload.title && <h1 style={imageTitleStyle(target)}>{payload.title}</h1>}
          {payload.caption && <p style={captionStyle(target)}>{payload.caption}</p>}
        </div>
      )}
    </section>
  );
}

function NPCGridDisplay({ payload, target }) {
  const npcs = Array.isArray(payload.npcs) ? payload.npcs : [];
  const pageSize = isTable(target) ? 10 : 8;
  const pageCount = Math.max(1, Math.ceil(npcs.length / pageSize));
  const [pageIndex, setPageIndex] = useState(0);

  // Large scenes rotate gently so every selected person can be seen without
  // squeezing dozens of unreadable portraits into a single TV frame.
  useEffect(() => {
    const reduceMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Keep manual paging available, but never auto-advance for reduced motion.
    if (pageCount <= 1 || reduceMotion) return undefined;
    const timer = window.setInterval(() => {
      setPageIndex(previous => (previous + 1) % pageCount);
    }, 10000);
    return () => window.clearInterval(timer);
  }, [pageCount]);

  const safePage = Math.min(pageIndex, pageCount - 1);
  const first = safePage * pageSize;
  const currentNpcs = npcs.slice(first, first + pageSize);

  return (
    <section className="rqk-player-display__npc-shell" style={npcShellStyle(target)}>
      <div className="rqk-player-display__npc-heading" style={displayHeaderStyle(target)}>
        <Users size={isTable(target) ? 18 : 24} aria-hidden="true" />
        <div>
          <p style={eyebrowStyle(target)}>{payload.eyebrow || 'People in the scene'}</p>
          <h1 style={displayTitleStyle(target)}>{payload.title || 'Who you can see'}</h1>
        </div>
        {pageCount > 1 && (
          <div className="rqk-player-display__npc-pages" role="group" aria-label="NPC gallery pages">
            <button type="button" aria-label="Previous NPC page" onClick={() => setPageIndex(previous => (previous - 1 + pageCount) % pageCount)}>Previous</button>
            <span role="status" aria-live="polite">Page {safePage + 1} of {pageCount} · {npcs.length} NPCs</span>
            <button type="button" aria-label="Next NPC page" onClick={() => setPageIndex(previous => (previous + 1) % pageCount)}>Next</button>
          </div>
        )}
      </div>
      <div className="rqk-player-display__npc-grid" style={npcGridStyle(target, currentNpcs.length)}>
        {currentNpcs.map(npc => <NPCCard key={npc.id || npc.name} npc={npc} target={target} compact={currentNpcs.length > 4} />)}
        {npcs.length === 0 && <p style={blankTextStyle(target)}>No NPCs selected.</p>}
      </div>
    </section>
  );
}
function NPCCard({ npc, target, compact = false }) {
  return (
    <article className="rqk-player-display__npc-card" style={npcCardStyle(target)}>
      <div className="rqk-player-display__npc-portrait" aria-label={npc.name || 'NPC portrait'}>
        <DisplayHexPortrait
          imageUrl={npc.image_url}
          name={npc.name || 'Unknown Figure'}
          tone="cool"
          size={isTable(target) ? (compact ? 72 : 112) : (compact ? 125 : 205)}
          animated
        />
      </div>
      <div className="rqk-player-display__npc-info" style={npcInfoStyle(target)}>
        <h2 style={npcNameStyle(target)}>{npc.name || 'Unknown Figure'}</h2>
        {npc.subtitle && <p style={npcSubStyle(target)}>{npc.subtitle}</p>}
        {npc.description && !isTable(target) && !compact && <p className="rqk-player-display__npc-desc" style={npcDescriptionStyle}>{npc.description}</p>}
      </div>
    </article>
  );
}

function BattleStartDisplay({ target }) {
  return (
    <section className="rqk-battle-start" role="status" aria-live="polite" data-testid="battle-start-announcement">
      <div className="rqk-battle-start__frame">
        <div className="rqk-battle-start__crest" aria-hidden="true">
          <Swords size={isTable(target) ? 56 : 80} />
        </div>
        <p>Prepare for combat</p>
        <h1>BATTLE STARTING</h1>
        <strong><Skull size={20} aria-hidden="true" /> ROLL INITIATIVE <Skull size={20} aria-hidden="true" /></strong>
      </div>
    </section>
  );
}

const INTRO_MS = 5200;

function BattleIntro({ startedAt, target }) {
  // Time left is sampled once per start, never extended by repeat updates
  // or by a fast clock on the GM's device.
  const [duration] = useState(() => {
    if (!Number.isSafeInteger(startedAt) || startedAt <= 0) return 0;
    const age = Date.now() - startedAt;
    return age < -INTRO_MS ? 0 : Math.max(0, INTRO_MS - Math.max(0, age));
  });
  const [visible, setVisible] = useState(duration > 0);
  useEffect(() => {
    if (!duration) return undefined;
    const timer = window.setTimeout(() => setVisible(false), duration);
    return () => window.clearTimeout(timer);
  }, [duration]);

  if (!visible) return null;
  return (
    <div className="rqk-battle-start__overlay" style={{ '--intro-duration': `${duration}ms` }}>
      <BattleStartDisplay target={target} />
    </div>
  );
}

function CombatDisplay({ payload, target, partyMembers = [] }) {
  const start = Number(payload.battle_started_at);
  const battleIntro = <BattleIntro key={start} startedAt={start} target={target} />;
  // Filter the display payload itself, not just the combat roster. Otherwise
  // a hidden enemy can still leak via map pins or the unpositioned token shelf.
  const tokens = Array.isArray(payload.tokens)
    ? payload.tokens.filter(isPlayerVisibleCombatToken).map(normaliseCombatToken)
    : [];
  const roster = buildCombatRoster(partyMembers, tokens);
  // Heroes the GM has placed stand on the map too (the roster still lists everyone).
  const heroPins = (Array.isArray(payload.party) ? payload.party : [])
    .filter(isPlayerVisibleCombatToken)
    .map((member, index) => ({ member, position: getCombatTokenMapPosition(member), index }))
    .filter(({ position }) => position)
    .map(({ member, position, index }) => ({
      id: `player-${member.id || member.character_id || index}`,
      type: 'player',
      name: member.name || member.character_name || 'Hero',
      image_url: pickImage(member),
      x: position.x,
      y: position.y,
    }));
  const positionedTokens = [...heroPins, ...tokens.filter(token => token.x !== null && token.y !== null)];
  const unpositionedTokens = tokens.filter(token => token.x === null || token.y === null);
  // A map painted in the Map Builder: its own squares set the grid's shape.
  const painted = readPaintedTerrainGrid(payload.terrain_grid);
  const battlefield = {
    terrainType: KNOWN_TERRAINS.has(String(payload.terrain_type || '')) ? payload.terrain_type : '',
    painted,
    cols: painted?.cols || Number(payload.grid_cols) || 30,
    rows: painted?.rows || Number(payload.grid_rows) || 20,
  };
  // An empty id is deliberate while a hidden combatant acts.
  const activeId = String(payload.active_id ?? payload.activeCombatantId ?? payload.turn_id ?? payload.current_turn_id ?? '');
  const round = payload.round || payload.round_number || payload.turn_round || '';

  if (isTable(target)) {
    return (
      <section className="rqk-player-display__table-combat" style={tableCombatShellStyle} data-testid="virtual-table-combat-hud">
        <div style={tableMapStyle}>
          <CombatMapArtwork mapUrl={payload.map_url} title={payload.title} target={target} tokens={positionedTokens} battlefield={battlefield} />
          <div style={tableMapLabelStyle}><strong>{payload.title || 'Combat'}</strong>{payload.caption && <span>{payload.caption}</span>}{round && <em>Round {round}</em>}</div>
          <div style={tableCombatRailStyle}>{roster.slice(0, 12).map(item => <CombatRailPill key={item.id || item.name} item={item} active={isActiveCombatant(item, activeId)} />)}</div>
          {unpositionedTokens.length > 0 && <div style={tableTokenShelfStyle}>{unpositionedTokens.map(token => <VisibleCreatureCard key={token.id || token.name} token={token} compact target={target} />)}</div>}
          {battleIntro}
        </div>
      </section>
    );
  }

  return (
    <section className="rqk-player-display__combat" style={combatHudShellStyle} data-testid="standing-tv-combat-hud">
      <aside className="rqk-player-display__combat-roster" style={combatRosterPanelStyle}>
        <div style={combatRosterHeaderStyle}>
          <p style={partyEyebrowStyle}>Combat Roster</p>
          <strong>{roster.length} Actor{roster.length === 1 ? '' : 's'}</strong>
          {round && <span>Round {round}</span>}
        </div>
        <div style={combatRosterListStyle}>
          {roster.map(item => <CombatRosterCard key={item.id || item.name} item={item} active={isActiveCombatant(item, activeId)} />)}
          {roster.length === 0 && <p style={blankTextStyle(target)}>No combatants sent yet.</p>}
        </div>
      </aside>
      <div style={combatMapStageStyle}>
        <CombatMapArtwork mapUrl={payload.map_url} title={payload.title} target={target} tokens={positionedTokens} battlefield={battlefield} />
        {unpositionedTokens.length > 0 && <div style={combatTokenShelfStyle}>{unpositionedTokens.map(token => <VisibleCreatureCard key={token.id || token.name} token={token} compact target={target} />)}</div>}
        <div className="rqk-player-display__encounter-plate" style={combatMapInfoStyle}>
          <p style={eyebrowStyle(target)}>Encounter</p>
          <h1>{payload.title || 'Combat'}</h1>
          {payload.caption && <span>{payload.caption}</span>}
        </div>
      </div>
      {battleIntro}
    </section>
  );
}

function CombatRosterCard({ item, active }) {
  const isPlayer = item.type === 'player';
  const hpText = item.maxHp ? `${item.hp || 0}/${item.maxHp}` : item.hp ? `${item.hp}` : '—';
  return (
    <article className={`rqk-display-card rqk-display-card--${item.type || 'enemy'}${active ? ' is-active' : ''}`} style={combatRosterCardStyle(item.type, active)}>
      <DisplayHexPortrait
        imageUrl={item.imageUrl || item.image_url}
        name={item.name}
        tone={active ? 'hot' : isPlayer ? 'cool' : item.type === 'npc' ? 'cool' : 'danger'}
        size={50}
        hpPercent={isPlayer ? (item.hpPercent || 0) : null}
        hpStatus={item.hpStatus}
      />
      <div style={{ minWidth: 0 }}>
        <div style={combatNameRowStyle}><strong>{item.name || 'Combatant'}</strong><span>{isPlayer ? 'Player' : item.type === 'npc' ? 'NPC' : 'Enemy'}</span></div>
        {(() => {
          const badge = isPlayer ? 'player' : item.type === 'npc' ? 'npc' : 'enemy';
          const sub = item.subtitle && String(item.subtitle).toLowerCase() !== badge ? item.subtitle : (isPlayer ? item.className : '');
          return sub ? <p style={partySubStyle}>{sub}</p> : null;
        })()}
        {isPlayer && <div style={hpBarShellStyle}><span style={hpBarFillStyle(item.hpPercent || 0, item.hpStatus)} /></div>}
        <div style={combatMiniGridStyle}>
          <StatPill icon={<Zap size={12} />} label="INIT" value={item.initiativeLabel || signed(item.initiative)} />
          {isPlayer && <StatPill icon={<HeartPulse size={12} />} label="HP" value={hpText} />}
        </div>
      </div>
    </article>
  );
}

function CombatRailPill({ item, active }) { return <span style={combatRailPillStyle(item.type, active)}><strong>{item.initiativeLabel || signed(item.initiative)}</strong>{item.name}{item.type === 'player' && <em>HP {item.hp ?? 0}/{item.maxHp ?? 0}</em>}</span>; }

function EndSessionStatsDisplay({ payload, target }) {
  const session = payload.session || {};
  const allTime = payload.allTime || {};
  const awards = Array.isArray(session.awards) ? session.awards : [];
  const actors = Array.isArray(session.actors) ? session.actors.slice(0, isTable(target) ? 4 : 6) : [];
  const pages = [{ id: 'intro', eyebrow: 'End of Session', title: payload.campaignName || 'Session Recap', subtitle: 'Player dice recap incoming...' }, { id: 'crit', eyebrow: 'Critical Glory', title: `${session.nat20s || 0}`, subtitle: `Nat 20${session.nat20s === 1 ? '' : 's'} from player rolls tonight` }, { id: 'fumble', eyebrow: 'Dice Betrayal', title: `${session.nat1s || 0}`, subtitle: `Nat 1${session.nat1s === 1 ? '' : 's'} from player rolls tonight` }, { id: 'awards', eyebrow: 'Table Awards', title: 'Tonight\'s Titles', awards }, { id: 'board', eyebrow: 'Roller Board', title: 'Player Roll Leaders', actors }, { id: 'alltime', eyebrow: 'Campaign Totals', title: `${allTime.totalRolls || 0}`, subtitle: `${allTime.nat20s || 0} all-time Nat 20s · ${allTime.nat1s || 0} all-time Nat 1s` }];
  const [pageIndex, setPageIndex] = useState(0);
  useEffect(() => { setPageIndex(0); const timer = window.setInterval(() => setPageIndex(prev => (prev + 1) % pages.length), isTable(target) ? 6500 : 5200); return () => window.clearInterval(timer); }, [payload.generated_at, target, pages.length]);
  const page = pages[pageIndex];
  return <section style={statsShowStyle(target)}><div key={`${payload.generated_at}-${page.id}-${pageIndex}-${target}`} style={statsSlideStyle(target)}><p style={eyebrowStyle(target)}>{page.eyebrow}</p>{renderStatsPage(page, session, allTime, target)}<div style={progressDotsStyle}>{pages.map((item, index) => <span key={item.id} style={progressDotStyle(index === pageIndex)} />)}</div></div></section>;
}

function renderStatsPage(page, session, allTime, target) {
  if (page.id === 'awards') return <><h1 style={statsTitleStyle(target)}>{page.title}</h1><div style={awardGridStyle(target)}>{page.awards.length ? page.awards.slice(0, isTable(target) ? 3 : 4).map(award => <AwardCard key={`${award.title}-${award.character_id || award.name}`} award={award} actors={session.actors || []} />) : <p style={statsSubtitleStyle(target)}>No awards yet. The dice were suspiciously quiet.</p>}</div></>;
  if (page.id === 'board') return <><h1 style={statsTitleStyle(target)}>{page.title}</h1><div style={actorListStyle}>{page.actors.length ? page.actors.map((actor, index) => <ActorRow key={actor.character_id || `${actor.name}-${index}`} actor={actor} actors={session.actors || []} />) : <p style={statsSubtitleStyle(target)}>No player rolls captured this session.</p>}</div></>;
  if (page.id === 'alltime') return <><h1 style={megaNumberStyle(target)}>{page.title}</h1><p style={statsSubtitleStyle(target)}>{page.subtitle}</p><div style={miniStatGridStyle(target)}><StatNumber label="Player Rolls Tonight" value={session.playerRolls ?? session.totalRolls ?? 0} /><StatNumber label="All-Time Dice" value={allTime.totalDice || 0} /><StatNumber label="GM/Table Rolls Hidden" value={session.gmRolls || 0} /></div></>;
  return <><h1 style={page.id === 'intro' ? statsTitleStyle(target) : megaNumberStyle(target)}>{page.title}</h1><p style={statsSubtitleStyle(target)}>{page.subtitle}</p>{page.id === 'intro' && <div style={miniStatGridStyle(target)}><StatNumber label="Player Rolls" value={session.playerRolls ?? session.totalRolls ?? 0} hot /><StatNumber label="Dice Rolled" value={session.totalDice || 0} /><StatNumber label="Awards" value={session.awards?.length || 0} /></div>}</>;
}

function StatNumber({ label, value, hot = false }) { return <article style={statNumberStyle(hot)}><strong style={{ fontSize: 'clamp(32px, 3.4vw, 60px)', lineHeight: 1, letterSpacing: 0 }}>{value}</strong><span>{label}</span></article>; }
function AwardCard({ award, actors }) { return <article style={awardCardStyle}><strong>{award.title}</strong><span>{rollActorDisplayName(award, actors)}</span><em>{award.value}</em></article>; }
function ActorRow({ actor, actors }) { return <div style={actorRowStyle}><strong>{rollActorDisplayName(actor, actors)}</strong><span>{actor.rolls} rolls · {actor.nat20s} Nat 20s · {actor.nat1s} Nat 1s</span></div>; }
const KNOWN_TERRAINS = new Set(GENERIC_COMBAT_TERRAINS.map(item => item.id));

function CombatMapArtwork({ mapUrl, title, target, tokens, battlefield = {} }) {
  const layerRef = useRef(null);
  const [container, setContainer] = useState({ width: 0, height: 0 });
  const [loadedImage, setLoadedImage] = useState(null);

  useEffect(() => {
    const element = layerRef.current;
    if (!element) return undefined;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      setContainer(previous => previous.width === width && previous.height === height
        ? previous : { width, height });
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  // Do not paint tokens over a stale image when the GM switches maps.
  const imageReady = Boolean(mapUrl && loadedImage && loadedImage.url === mapUrl);
  // No picture: draw the painted squares or the generic terrain at the
  // grid's own shape, so token percentages land on the same squares.
  const painted = !mapUrl ? battlefield.painted : null;
  const terrainType = !mapUrl && !painted ? battlefield.terrainType : '';
  const bounds = imageReady
    ? getContainedMapRect(container.width, container.height, loadedImage.width, loadedImage.height)
    : ((painted || terrainType) && container.width > 0 && container.height > 0
      ? getContainedMapRect(container.width, container.height, battlefield.cols, battlefield.rows)
      : null);
  return (
    <div ref={layerRef} style={{ position: 'absolute', inset: 0, overflow: 'hidden' }} data-testid="combat-map-artwork">
      {mapUrl
        ? <DisplayArtwork key={mapUrl} target={target} unavailable="Battle map unavailable" src={mapUrl} alt={title || 'Battle map'} style={combatMapImageStyle(target)}
            onLoad={event => setLoadedImage({
              url: mapUrl,
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight,
            })}
            onError={() => setLoadedImage(null)} />
        : painted
          ? (bounds && <PaintedTerrainBackdrop grid={painted} style={{
              position: 'absolute', left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height,
            }} />)
        : terrainType
          ? (bounds && <div data-testid="combat-terrain-backdrop" data-terrain={terrainType} data-rq-texture="" aria-hidden="true" style={{
              position: 'absolute', left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height,
              ...genericCombatBackdropStyle(terrainType, battlefield.cols, battlefield.rows),
            }} />)
          : <div style={missingImageStyle(target)}>Battle map waiting</div>}
      {((!mapUrl && container.width > 0 && container.height > 0) || bounds) && (
        <div data-testid="combat-map-token-overlay" style={{
          ...tokenOverlayStyle,
          inset: 'auto',
          left: bounds?.left ?? 0,
          top: bounds?.top ?? 0,
          width: bounds?.width ?? container.width,
          height: bounds?.height ?? container.height,
        }}>
          {tokens.map(token => <MapToken key={token.id || token.name} token={token} target={target} />)}
        </div>
      )}
    </div>
  );
}

// Two letters, like the roster portraits, so "Bandit" and "Bandit captain"
// are not both "B" on the map.
function tokenInitials(name) {
  return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2)
    .map(word => word[0].toUpperCase()).join('') || '?';
}

function MapToken({ token, target }) {
  const left = clampMapPercent(token.x);
  const top = clampMapPercent(token.y);
  // At 0% / 100%, keep the entire token inside the map instead of clipping
  // half of its portrait outside the picture.
  const horizontal = left <= 3 ? '0%' : left >= 97 ? '-100%' : '-50%';
  const vertical = top <= 3 ? '0%' : top >= 97 ? '-100%' : '-50%';
  return (
    <div data-testid={`combat-map-token-${token.id}`} style={{
      ...mapTokenStyle(target, token.type),
      left: `${left}%`,
      top: `${top}%`,
      transform: `translate(${horizontal}, ${vertical})`,
    }}>
      {token.image_url
        ? <img src={token.image_url} alt={token.name} style={tokenImageStyle} />
        : <span>{tokenInitials(token.name)}</span>}
    </div>
  );
}
function VisibleCreatureCard({ token, compact = false, target }) { return <article style={compact ? tokenShelfCardStyle(target) : visibleCreatureCardStyle}>{token.image_url ? <img src={token.image_url} alt={token.name} style={creatureImageStyle(compact, target)} /> : <div style={creatureInitialStyle(compact, target)}>{String(token.name || '?').slice(0, 1).toUpperCase()}</div>}<div style={{ minWidth: 0 }}><strong>{token.name || 'Visible Enemy'}</strong>{!compact && <span>Visible to players</span>}</div></article>; }

const pageStyle = (target) => ({ height: '100dvh', maxHeight: '100dvh', minHeight: 0, width: '100%', maxWidth: '100vw', boxSizing: 'border-box', background: `${theme.bg}`, color: theme.text, fontFamily: fontStack, display: 'grid', gridTemplateRows: 'minmax(0, 1fr) auto', position: 'relative', overflow: 'hidden' });
const chromeFrameStyle = (target) => ({ minHeight: 0, height: '100%', display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr)', padding: isTable(target) ? 8 : 'clamp(12px, 1.8vw, 24px)', background: isTable(target) ? 'var(--rq-bg-deep, #141517)' : theme.bg, boxShadow: 'inset 0 0 120px rgba(0,0,0,0.9)', position: 'relative', overflow: 'hidden' });
const displayGridStyle = (target, showParty) => ({ minHeight: 0, height: '100%', display: 'grid', gridTemplateColumns: !isTable(target) && showParty ? 'minmax(155px, 205px) minmax(0, 1fr)' : 'minmax(0, 1fr)', gap: !isTable(target) && showParty ? 12 : 0, paddingTop: !isTable(target) && showParty ? 12 : 0 });
/**
 * What the footer may honestly claim. "Synced" only after a successful
 * response for this account; an outage shows the last-known time as such.
 */
function syncLabelFor(status, updatedLabel, mode) {
  if (status === 'synced') return updatedLabel ? `Synced ${updatedLabel}` : 'Synced';
  if (status === 'offline') {
    return mode !== 'blank' && updatedLabel ? `Not synced · last known ${updatedLabel}` : 'Not synced · reconnecting';
  }
  if (status === 'local') return 'Local view · awaiting sync';
  if (status === 'denied') return 'No access';
  if (status === 'signed-out') return 'Signed out';
  return 'Connecting…';
}

function AccessNotice({ status, tvMode = false }) {
  const signedOut = status === 'signed-out';
  if (tvMode) {
    return (
      <section role="alert" data-testid="player-display-access" style={accessNoticeStyle}>
        <strong style={accessTitleStyle}>This TV code is not active</strong>
        <span style={accessBodyStyle}>Ask your GM for the current TV code.</span>
        <a href="/tv" className="rqk-player-display__new-code">Enter a new code</a>
      </section>
    );
  }
  return (
    <section role="alert" data-testid="player-display-access" style={accessNoticeStyle}>
      <strong style={accessTitleStyle}>{signedOut ? 'Sign in to view this display' : 'This display is not available to your account'}</strong>
      <span style={accessBodyStyle}>
        {signedOut
          ? 'Your session has ended, so nothing from this campaign is shown here.'
          : 'Only the campaign\'s GM and its active players can see this campaign\'s player display.'}
      </span>
    </section>
  );
}

const accessNoticeStyle = { gridColumn: '1 / -1', alignSelf: 'center', justifySelf: 'center', maxWidth: 560, display: 'grid', gap: 10, padding: '24px 22px', background: 'var(--rq-bg-panel, #1A1B1F)', border: '1px solid var(--rq-secondary, #3C92E0)', color: 'var(--rq-text-primary, #EDEDEF)', textAlign: 'center' };
const accessTitleStyle = { fontSize: 20, fontWeight: 900 };
const accessBodyStyle = { fontSize: 14, lineHeight: 1.5, color: 'var(--rq-text-secondary, rgba(255, 255, 255,.78))' };
// The fullscreen control is fixed top-right over the status bar. The bar
// reserves room for it (PlayerDisplayPage.css reads this as
// --rqk-fullscreen-clearance) so status text such as party-sync warnings is
// never hidden. This is the value used before the real width is measured.
const FULLSCREEN_CLEARANCE = 168;
const fullscreenButtonStyle = { position: 'fixed', top: 12, right: 12, zIndex: 20, minHeight: 44, border: `1px solid ${theme.lineStrong}`, background: 'rgba(18,18,18,0.72)', backdropFilter: 'blur(12px)', color: theme.text, padding: '0 11px', display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 900, fontFamily: fontStack, cursor: 'pointer' };
const displayStatusBarStyle = (target) => ({ minHeight: isTable(target) ? 34 : 42, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: isTable(target) ? '4px 6px' : '7px 10px', background: 'rgba(0,0,0,0.5)', border: `1px solid ${theme.line}`, borderLeft: `${isTable(target) ? 4 : 6}px solid ${theme.red}`, color: theme.soft, fontSize: isTable(target) ? 10 : 12, letterSpacing: '0.03em', textTransform: 'uppercase', fontWeight: 950, zIndex: 3 });
const brandMarkStyle = { display: 'inline-flex', alignItems: 'center', gap: 6, color: theme.text, marginRight: 'auto' };
const partyWarningStyle = { color: 'var(--rq-warning, #D39A43)', fontSize: 11, fontWeight: 750 };
const statusPillStyle = (target) => ({ display: 'inline-flex', alignItems: 'center', gap: 5, minHeight: isTable(target) ? 22 : 26, padding: isTable(target) ? '0 6px' : '0 8px', background: 'rgba(255,255,255,0.07)', border: `1px solid ${theme.line}`, color: theme.soft });
const modeChipStyle = { display: 'inline-flex', alignItems: 'center', minHeight: 26, padding: '0 9px', background: theme.card, color: theme.text, border: `1px solid ${theme.red}` };
// The right padding keeps the sync status clear of the app's floating
// Feedback button, which sits over the bottom-right corner.
const footerStyle = (target) => ({ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: isTable(target) ? '5px 156px 5px 9px' : '8px 156px 8px 12px', color: theme.muted, fontSize: isTable(target) ? 10 : 11, borderTop: `1px solid ${theme.line}`, background: theme.bg });
const partySidebarStyle = { minHeight: 0, height: '100%', display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr)', gap: 10, padding: 6, background: 'rgba(0,0,0,0.58)', border: `1px solid ${theme.line}`, borderLeft: `7px solid ${theme.red}`, boxShadow: '0 28px 90px rgba(0,0,0,0.38)', overflow: 'hidden', animation: 'rqkPartyReveal 620ms ease both' };
const partyHeaderStyle = { display: 'flex', alignItems: 'end', justifyContent: 'space-between', gap: 8, color: theme.text, textTransform: 'uppercase', letterSpacing: '0.06em' };
const partyEyebrowStyle = { margin: 0, color: theme.red, fontSize: 10, fontWeight: 950, letterSpacing: '0.14em', textTransform: 'uppercase' };
const partyListStyle = { minHeight: 0, overflowY: 'auto', display: 'grid', alignContent: 'start', gap: 5, paddingRight: 2 };
const partyCardStyle = (status) => ({ display: 'grid', gridTemplateColumns: '52px minmax(0, 1fr)', alignItems: 'center', gap: 5, padding: 5, background: theme.card, border: `1px solid ${theme.line}`, borderLeft: `5px solid ${status === 'down' || status === 'bloodied' ? theme.danger : theme.lineStrong}`, boxShadow: '0 12px 34px rgba(0,0,0,0.24)' });
const partyInfoStyle = { minWidth: 0, display: 'grid', gap: 4 };
const partyNameRowStyle = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 6, color: theme.text, fontSize: 13, fontWeight: 950 };
const partySubStyle = { margin: 0, color: theme.soft, fontSize: 10, lineHeight: 1.2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const hpBarShellStyle = { height: 5, background: 'rgba(255,255,255,0.1)', border: `1px solid ${theme.line}`, overflow: 'hidden' };
const hpBarFillStyle = (percent, status) => ({ display: 'block', width: `${Math.max(0, Math.min(100, Number(percent || 0)))}%`, height: '100%', background: status === 'down' || status === 'bloodied' ? theme.danger : 'var(--rq-success, #5FA67A)', boxShadow: 'none' });
const miniStatsGridStyle = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 4 };
const statPillStyle = { minHeight: 24, display: 'grid', gridTemplateColumns: '12px auto minmax(0, 1fr)', alignItems: 'center', gap: 4, background: 'rgba(0,0,0,0.36)', border: `1px solid ${theme.line}`, color: theme.text, padding: '2px 4px', fontSize: 9, fontWeight: 950, textTransform: 'uppercase' };
const bannerOverlayStyle = (target, tone) => ({ position: 'absolute', left: isTable(target) ? 12 : '50%', right: isTable(target) ? 12 : 'auto', bottom: isTable(target) ? 12 : 34, transform: isTable(target) ? 'none' : 'translateX(-50%)', zIndex: 12, width: isTable(target) ? 'auto' : 'min(1040px, calc(100% - 80px))', display: 'grid', gridTemplateColumns: `${isTable(target) ? 34 : 48}px minmax(0, 1fr)`, gap: isTable(target) ? 8 : 12, alignItems: 'center', padding: isTable(target) ? '8px 10px' : '13px 16px', background: tone === 'danger' ? 'rgba(12,0,0,0.92)' : 'rgba(0,0,0,0.82)', border: `1px solid ${tone === 'danger' ? theme.danger : theme.lineStrong}`, borderLeft: `${isTable(target) ? 5 : 8}px solid ${tone === 'danger' ? theme.danger : theme.red}`, boxShadow: '0 28px 110px rgba(0,0,0,0.66)', backdropFilter: 'blur(14px)', animation: 'rqkBannerPop 520ms ease both', pointerEvents: 'none' });
const bannerIconStyle = (target) => ({ width: isTable(target) ? 34 : 48, height: isTable(target) ? 34 : 48, display: 'grid', placeItems: 'center', background: theme.red, color: theme.text });
const bannerEyebrowStyle = (target) => ({ margin: 0, color: theme.red, fontSize: isTable(target) ? 9 : 11, fontWeight: 950, textTransform: 'uppercase', letterSpacing: '0.14em' });
const bannerTextStyle = (target) => ({ display: 'block', color: theme.text, fontSize: isTable(target) ? 'clamp(16px, 2.1vw, 28px)' : 'clamp(24px, 3vw, 46px)', lineHeight: 1.05, fontWeight: 950, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: isTable(target) ? 'nowrap' : 'normal' });
const bannerSubTextStyle = (target) => ({ display: 'block', marginTop: 3, color: theme.soft, fontSize: isTable(target) ? 11 : 15, lineHeight: 1.25 });
const blankStyle = (target) => ({ display: 'grid', placeItems: 'center', alignContent: 'center', gap: isTable(target) ? 8 : 14, textAlign: 'center', padding: isTable(target) ? 18 : 32, minHeight: 0, animation: 'rqkDisplayReveal 700ms ease both' });
const sigilStyle = (target) => ({ width: isTable(target) ? 68 : 106, height: isTable(target) ? 68 : 106, display: 'grid', placeItems: 'center', color: theme.text, background: theme.card, border: `2px solid ${theme.red}`, boxShadow: 'none' });
const blankTitleStyle = (target) => ({ margin: 0, fontFamily: titleFont, fontSize: isTable(target) ? 'clamp(28px, 5vw, 64px)' : 'clamp(42px, 8vw, 96px)', letterSpacing: '0.03em', color: theme.text, fontWeight: 900 });
const blankTextStyle = (target) => ({ margin: 0, color: theme.soft, fontSize: isTable(target) ? 'clamp(13px, 1.4vw, 18px)' : 'clamp(16px, 2vw, 24px)', lineHeight: 1.35, maxWidth: 980 });
const readyGridStyle = (target) => ({ display: 'flex', gap: isTable(target) ? 6 : 10, flexWrap: 'wrap', justifyContent: 'center', color: theme.text, fontSize: isTable(target) ? 10 : 12, fontWeight: 950, textTransform: 'uppercase', letterSpacing: '0.08em' });
const titleDisplayStyle = (target, hasPartySidebar) => ({ display: 'grid', placeItems: 'center', alignContent: 'center', textAlign: 'center', padding: isTable(target) ? '3vw' : hasPartySidebar ? '3vw' : '7vw', animation: 'rqkDisplayReveal 700ms ease both', minHeight: 0 });
const titlePlateStyle = (target) => ({ width: 'min(1260px, 100%)', display: 'grid', justifyItems: 'center', gap: isTable(target) ? 9 : 16, padding: isTable(target) ? 'clamp(18px, 3vw, 42px)' : 'clamp(30px, 6vw, 86px)', background: 'rgba(0,0,0,0.42)', border: `1px solid ${theme.line}`, borderTop: `${isTable(target) ? 5 : 8}px solid ${theme.red}`, boxShadow: '0 28px 120px rgba(0,0,0,0.55)' });
const eyebrowStyle = (target) => ({ margin: 0, color: theme.red, fontSize: isTable(target) ? 'clamp(10px, 1vw, 14px)' : 'clamp(12px, 1.4vw, 17px)', fontWeight: 950, textTransform: 'uppercase', letterSpacing: '0.16em' });
const sceneTitleStyle = (target, hasPartySidebar) => ({ margin: 0, fontFamily: titleFont, color: theme.text, fontSize: isTable(target) ? 'clamp(34px, 6vw, 86px)' : hasPartySidebar ? 'clamp(44px, 6.6vw, 106px)' : 'clamp(56px, 9vw, 130px)', lineHeight: 0.95, letterSpacing: '0.03em', textWrap: 'balance' });
const sceneSubtitleStyle = (target) => ({ margin: 0, color: theme.soft, fontSize: isTable(target) ? 'clamp(15px, 1.8vw, 24px)' : 'clamp(18px, 2.2vw, 32px)', maxWidth: 1100, lineHeight: 1.35 });
const tableResultShellStyle = (target) => ({ display: 'grid', placeItems: 'center', alignContent: 'center', gap: isTable(target) ? 10 : 18, textAlign: 'center', padding: isTable(target) ? '3vw' : '7vw', animation: 'rqkDisplayReveal 650ms ease both' });
const diceSealStyle = (target) => ({ display: 'grid', placeItems: 'center', width: isTable(target) ? 68 : 104, height: isTable(target) ? 68 : 104, color: theme.text, background: theme.card, border: `2px solid ${theme.red}`, boxShadow: 'none' });
const tableResultTitleStyle = (target) => ({ margin: 0, color: theme.text, fontFamily: titleFont, fontSize: isTable(target) ? 'clamp(34px, 5vw, 78px)' : 'clamp(54px, 8vw, 118px)', lineHeight: 0.95 });
const tableRollNumberStyle = (target) => ({ display: 'inline-grid', placeItems: 'center', minWidth: isTable(target) ? 130 : 190, minHeight: isTable(target) ? 72 : 108, background: theme.card, color: theme.text, padding: isTable(target) ? '8px 18px' : '12px 28px', fontSize: isTable(target) ? 'clamp(26px, 4vw, 62px)' : 'clamp(42px, 6vw, 86px)', fontWeight: 950, border: `2px solid ${theme.red}`, boxShadow: 'none' });
const tableResultTextStyle = (target) => ({ margin: 0, color: theme.text, fontSize: isTable(target) ? 'clamp(17px, 2.6vw, 36px)' : 'clamp(28px, 4vw, 58px)', lineHeight: 1.2, maxWidth: 1120, fontWeight: 850, textWrap: 'balance' });
const imageShellStyle = (target, hasPartySidebar) => ({ minHeight: 0, display: 'grid', gridTemplateRows: 'minmax(0, 1fr) auto', gap: isTable(target) ? 6 : 12, padding: isTable(target) ? 0 : hasPartySidebar ? 0 : 10, animation: 'rqkDisplayReveal 600ms ease both' });
const imageStageStyle = (target) => ({ minHeight: 0, display: 'grid', placeItems: 'center', background: '#000', border: `1px solid ${theme.line}`, boxShadow: isTable(target) ? 'none' : '0 30px 100px rgba(0,0,0,0.55)', overflow: 'hidden' });
const imageTitleStyle = (target) => ({ margin: 0, color: theme.text, fontFamily: titleFont, fontSize: isTable(target) ? 'clamp(20px, 2.6vw, 42px)' : 'clamp(30px, 4vw, 64px)', textAlign: 'center' });
const mainImageStyle = () => ({ width: '100%', height: '100%', objectFit: 'contain', minHeight: 0, background: '#000' });
const missingImageStyle = (target) => ({ display: 'grid', placeItems: 'center', minHeight: isTable(target) ? 180 : 280, width: '100%', height: '100%', background: theme.panel, border: `1px dashed ${theme.line}`, color: theme.muted, fontSize: isTable(target) ? 16 : 22 });
const imageCaptionPanelStyle = (target) => ({ display: 'grid', gap: 4, justifyItems: 'center', padding: isTable(target) ? '5px 8px' : '10px 16px', background: 'rgba(0,0,0,0.58)', border: `1px solid ${theme.line}`, borderLeft: `${isTable(target) ? 4 : 6}px solid ${theme.red}` });
const captionStyle = (target) => ({ margin: 0, color: theme.soft, fontSize: isTable(target) ? 'clamp(12px, 1.2vw, 16px)' : 'clamp(15px, 1.8vw, 22px)', textAlign: 'center', lineHeight: 1.35 });
const npcShellStyle = (target) => ({ display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr)', gap: isTable(target) ? 6 : 10, minHeight: 0, height: '100%', padding: isTable(target) ? 'clamp(6px, 1vw, 12px)' : 'clamp(8px, 1.4vw, 20px)', animation: 'rqkDisplayReveal 650ms ease both' });
const displayHeaderStyle = (target) => ({ display: 'flex', gap: 12, alignItems: 'center', justifyContent: isTable(target) ? 'flex-start' : 'center', textAlign: 'left', color: theme.text });
const displayTitleStyle = (target) => ({ margin: 0, color: theme.text, fontFamily: titleFont, fontSize: isTable(target) ? 'clamp(24px, 3.6vw, 52px)' : 'clamp(34px, 5vw, 72px)' });
const npcGridStyle = (target, count = 0) => {
  const columns = Math.max(1, Math.min(count, isTable(target) ? 5 : 4));
  const rows = Math.max(1, Math.ceil(count / columns));
  return { display: 'grid', gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`, gap: isTable(target) ? 5 : 9, minHeight: 0, height: '100%', overflow: 'hidden' };
};
const npcCardStyle = (target) => ({ background: theme.card, border: `1px solid ${theme.line}`, borderLeft: `${isTable(target) ? 5 : 8}px solid ${theme.red}`, minHeight: 0, minWidth: 0, display: 'grid', gridTemplateRows: 'minmax(0, 1fr) auto', overflow: 'hidden', boxShadow: '0 18px 58px rgba(0,0,0,0.28)' });
const npcImageStyle = (target) => ({ width: '100%', height: '100%', objectFit: 'contain', minHeight: 0, background: '#000' });
const npcInitialStyle = (target) => ({ display: 'grid', placeItems: 'center', background: theme.panel, color: theme.text, fontFamily: titleFont, fontSize: isTable(target) ? 32 : 48, minHeight: 0 });
const npcInfoStyle = (target) => ({ padding: isTable(target) ? 4 : 7, display: 'grid', gap: 2 });
const npcNameStyle = (target) => ({ margin: 0, color: theme.text, fontSize: isTable(target) ? 'clamp(14px, 1.1vw, 20px)' : 'clamp(12px, 1.2vw, 18px)' });
const npcSubStyle = (target) => ({ margin: 0, color: theme.soft, fontSize: isTable(target) ? 'clamp(12px, 0.9vw, 16px)' : 15 });
const npcDescriptionStyle = { margin: '5px 0 0', color: theme.muted, fontSize: 13, lineHeight: 1.35, maxHeight: 56, overflow: 'hidden' };
const combatHudShellStyle = { position: 'relative', minHeight: 0, height: '100%', display: 'grid', gridTemplateColumns: 'minmax(270px, 340px) minmax(0, 1fr)', gap: 12, animation: 'rqkDisplayReveal 600ms ease both' };
const combatRosterPanelStyle = { minHeight: 0, display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr)', gap: 10, padding: 10, background: 'rgba(0,0,0,0.62)', border: `1px solid ${theme.line}`, borderLeft: `7px solid ${theme.red}`, overflow: 'hidden', boxShadow: '0 28px 90px rgba(0,0,0,0.36)' };
const combatRosterHeaderStyle = { display: 'grid', gap: 3, color: theme.text, textTransform: 'uppercase', letterSpacing: '0.06em' };
const combatRosterListStyle = { minHeight: 0, overflowY: 'auto', display: 'grid', alignContent: 'start', gap: 8, paddingRight: 2 };
const combatRosterCardStyle = (type, active) => ({ display: 'grid', gridTemplateColumns: '50px minmax(0, 1fr)', alignItems: 'center', gap: 8, padding: 8, background: active ? 'var(--rq-accent-soft, rgba(var(--guild-c1-rgb), 0.12))' : theme.card, border: `1px solid ${active ? theme.red : theme.line}`, borderLeft: `5px solid ${type === 'player' ? 'rgba(255,255,255,0.78)' : theme.red}`, boxShadow: 'none' });
const combatNameRowStyle = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 6, color: theme.text, fontSize: 12, fontWeight: 950 };
const combatMiniGridStyle = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 4, marginTop: 4 };
const combatMapStageStyle = { minHeight: 0, display: 'grid', placeItems: 'center', background: '#000', border: `1px solid ${theme.line}`, position: 'relative', overflow: 'hidden', boxShadow: '0 30px 100px rgba(0,0,0,0.55)' };
const combatMapInfoStyle = { position: 'absolute', top: 14, left: 14, maxWidth: 'min(620px, calc(100% - 28px))', display: 'grid', gap: 4, background: 'rgba(0,0,0,0.68)', border: `1px solid ${theme.line}`, borderLeft: `7px solid ${theme.red}`, padding: '10px 13px', color: theme.text };
const tableCombatShellStyle = { minHeight: 0, height: '100%', background: '#000', padding: 0, overflow: 'hidden', animation: 'rqkDisplayReveal 600ms ease both' };
const tableMapStyle = { width: '100%', height: '100%', minHeight: 0, display: 'grid', placeItems: 'center', position: 'relative', overflow: 'hidden', background: '#000' };
const combatMapImageStyle = () => ({ width: '100%', height: '100%', objectFit: 'contain' });
const tokenOverlayStyle = { position: 'absolute', inset: 0, pointerEvents: 'none' };
const mapTokenStyle = (target, type) => ({ position: 'absolute', transform: 'translate(-50%, -50%)', width: isTable(target) ? 46 : 58, height: isTable(target) ? 46 : 58, border: `${isTable(target) ? 3 : 4}px solid ${type === 'player' ? 'rgba(255,255,255,0.82)' : theme.red}`, background: theme.card, color: theme.text, display: 'grid', placeItems: 'center', fontWeight: 950, fontSize: isTable(target) ? 18 : 24, boxShadow: '0 12px 34px rgba(0,0,0,0.55)' });
const tokenImageStyle = { width: '100%', height: '100%', objectFit: 'cover' };
const combatTokenShelfStyle = { position: 'absolute', left: 14, right: 14, bottom: 14, display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center', padding: 10, background: 'rgba(0,0,0,0.68)', border: `1px solid ${theme.line}` };
const tableTokenShelfStyle = { position: 'absolute', left: 8, right: 8, bottom: 58, display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center', padding: 7, background: 'rgba(0,0,0,0.58)', border: `1px solid ${theme.line}` };
const tableMapLabelStyle = { position: 'absolute', top: 8, left: 8, display: 'grid', gap: 2, maxWidth: 'min(520px, 70%)', background: 'rgba(0,0,0,0.62)', borderLeft: `5px solid ${theme.red}`, padding: '7px 10px', color: theme.text, fontSize: 13 };
const tableCombatRailStyle = { position: 'absolute', left: 8, right: 8, bottom: 8, display: 'flex', gap: 6, overflowX: 'auto', padding: 7, background: 'rgba(0,0,0,0.68)', border: `1px solid ${theme.line}` };
const combatRailPillStyle = (type, active) => ({ flex: '0 0 auto', minHeight: 30, display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0 9px', background: active ? 'var(--rq-accent-soft, rgba(var(--guild-c1-rgb), 0.12))' : theme.card, border: `1px solid ${active ? theme.red : theme.line}`, color: theme.text, fontSize: 11, fontWeight: 950, textTransform: 'uppercase' });
const visibleCreatureCardStyle = { display: 'grid', gridTemplateColumns: '48px minmax(0, 1fr)', gap: 10, alignItems: 'center', padding: '9px 10px', background: theme.card, borderLeft: `6px solid ${theme.red}`, color: theme.text, fontWeight: 900 };
const tokenShelfCardStyle = (target) => ({ display: 'grid', gridTemplateColumns: `${isTable(target) ? 28 : 34}px minmax(0, 1fr)`, gap: 7, alignItems: 'center', padding: isTable(target) ? '5px 7px' : '6px 8px', background: theme.card, borderLeft: `5px solid ${theme.red}`, color: theme.text, fontWeight: 900, maxWidth: isTable(target) ? 160 : 210, fontSize: isTable(target) ? 11 : 13 });
const creatureImageStyle = (compact, target) => ({ width: compact ? (isTable(target) ? 28 : 34) : 48, height: compact ? (isTable(target) ? 28 : 34) : 48, objectFit: 'cover', background: '#000' });
const creatureInitialStyle = (compact, target) => ({ width: compact ? (isTable(target) ? 28 : 34) : 48, height: compact ? (isTable(target) ? 28 : 34) : 48, display: 'grid', placeItems: 'center', background: theme.panel, color: theme.text, fontWeight: 950, fontSize: compact ? 15 : 22 });
const statsShowStyle = (target) => ({ display: 'grid', placeItems: 'center', minHeight: 0, padding: isTable(target) ? 'clamp(12px, 2.5vw, 36px)' : 'clamp(24px, 5vw, 70px)', textAlign: 'center', overflow: 'hidden' });
const statsSlideStyle = (target) => ({ width: 'min(1220px, 100%)', display: 'grid', gap: isTable(target) ? 12 : 24, alignContent: 'center', animation: 'rqkStatsReveal 900ms ease both' });
const statsTitleStyle = (target) => ({ margin: 0, fontFamily: titleFont, fontSize: isTable(target) ? 'clamp(36px, 6vw, 84px)' : 'clamp(58px, 9vw, 132px)', color: theme.text, lineHeight: 0.9 });
const megaNumberStyle = (target) => ({ margin: 0, fontFamily: titleFont, fontSize: isTable(target) ? 'clamp(78px, 15vw, 210px)' : 'clamp(120px, 22vw, 330px)', color: theme.text, lineHeight: 0.82 });
const statsSubtitleStyle = (target) => ({ margin: 0, color: theme.soft, fontSize: isTable(target) ? 'clamp(15px, 2vw, 28px)' : 'clamp(22px, 3vw, 42px)', lineHeight: 1.2 });
const miniStatGridStyle = (target) => ({ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: isTable(target) ? 8 : 12, marginTop: 8 });
const statNumberStyle = (hot) => ({ minHeight: 130, display: 'grid', alignContent: 'center', justifyItems: 'center', gap: 6, background: theme.card, border: `1px solid ${hot ? 'var(--guild-line-hot, #ff4fa3)' : theme.line}`, boxShadow: hot ? 'inset 0 0 30px var(--guild-box-glow-hot, rgba(255,79,163,0.35))' : 'none', borderRadius: 14, color: theme.text, textAlign: 'center', fontSize: 14, fontWeight: 950, textTransform: 'uppercase', letterSpacing: '0.06em' });
const awardGridStyle = (target) => ({ display: 'grid', gridTemplateColumns: isTable(target) ? 'repeat(3, minmax(0, 1fr))' : 'repeat(2, minmax(0, 1fr))', gap: isTable(target) ? 9 : 14 });
const awardCardStyle = { display: 'grid', gap: 6, background: theme.card, padding: 20, border: `1px solid ${theme.line}`, borderLeft: `8px solid ${theme.red}`, textAlign: 'left', fontSize: 'clamp(18px, 2vw, 28px)' };
const actorListStyle = { display: 'grid', gap: 10, width: 'min(820px, 100%)', justifySelf: 'center' };
const actorRowStyle = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 18, alignItems: 'center', background: theme.card, padding: '16px 20px', borderLeft: `8px solid ${theme.red}`, textAlign: 'left', fontSize: 'clamp(17px, 2vw, 26px)' };
const progressDotsStyle = { display: 'flex', gap: 8, justifyContent: 'center', marginTop: 10 };
const progressDotStyle = (active) => ({ width: active ? 32 : 10, height: 10, background: active ? theme.red : theme.card, border: `1px solid ${theme.line}`, transition: 'all 300ms ease' });

if (typeof document !== 'undefined' && !document.getElementById('rqk-player-display-polish-css')) {
  const style = document.createElement('style');
  style.id = 'rqk-player-display-polish-css';
  style.textContent = `
    @keyframes rqkDisplayReveal { from { opacity: 0; transform: translateY(18px) scale(0.985); filter: blur(5px); } to { opacity: 1; transform: translateY(0) scale(1); filter: blur(0); } }
    @keyframes rqkStatsReveal { from { opacity: 0; transform: translateY(24px) scale(0.98); filter: blur(5px); } to { opacity: 1; transform: translateY(0) scale(1); filter: blur(0); } }
    @keyframes rqkDisplayPulse { 0%, 100% { transform: translateY(0); box-shadow: 0 22px 80px rgba(208,0,0,0.2); } 50% { transform: translateY(-4px); box-shadow: 0 28px 100px rgba(208,0,0,0.38); } }
    @keyframes rqkBannerPop { from { opacity: 0; transform: translateY(28px) scale(0.98); filter: blur(7px); } to { opacity: 1; transform: translateY(0) scale(1); filter: blur(0); } }
    @keyframes rqkPartyReveal { from { opacity: 0; transform: translateX(-20px); filter: blur(5px); } to { opacity: 1; transform: translateX(0); filter: blur(0); } }
    [data-testid="player-display-page"]::before { content: ''; position: fixed; inset: 0; pointer-events: none; background: linear-gradient(rgba(255,255,255,0.025) 1px, transparent 1px); background-size: 100% 4px; mix-blend-mode: screen; opacity: 0.28; z-index: 2; }
    [data-testid="player-display-page"]::after { content: ''; position: fixed; inset: 0; pointer-events: none; box-shadow: inset 0 0 120px rgba(0,0,0,0.78); z-index: 2; }
    [data-testid="standing-tv-party-sidebar"]::-webkit-scrollbar, [data-testid="standing-tv-party-sidebar"] *::-webkit-scrollbar, [data-testid="standing-tv-combat-hud"] *::-webkit-scrollbar, [data-testid="virtual-table-combat-hud"] *::-webkit-scrollbar { width: 8px; height: 8px; }
    [data-testid="standing-tv-party-sidebar"]::-webkit-scrollbar-thumb, [data-testid="standing-tv-party-sidebar"] *::-webkit-scrollbar-thumb, [data-testid="standing-tv-combat-hud"] *::-webkit-scrollbar-thumb, [data-testid="virtual-table-combat-hud"] *::-webkit-scrollbar-thumb { background: rgba(208,0,0,0.55); }
    @media (max-width: 980px) { [data-testid="player-display-page"] [data-testid="standing-tv-party-sidebar"] { display: none !important; } }
    @media (max-width: 980px) and (orientation: portrait) { [data-testid="standing-tv-combat-hud"] { grid-template-columns: 1fr !important; grid-template-rows: auto minmax(0, 1fr) !important; } [data-testid="standing-tv-combat-hud"] > aside { max-height: 38vh; } }
    @media (orientation: landscape) and (max-height: 620px) { [data-testid="standing-tv-combat-hud"] { grid-template-columns: minmax(130px, 28%) minmax(0, 1fr) !important; } }
  `;
  document.head.appendChild(style);
}
