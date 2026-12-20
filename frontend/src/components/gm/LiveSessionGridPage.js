import RouteLoadingScreen from '@/components/RouteLoadingScreen';
import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft, BookOpen, Dices, HelpCircle, LogOut, Monitor, MoreHorizontal, Sparkles, Sword } from 'lucide-react';
import PageHelpTour from '@/components/onboarding/PageHelpTour';
import { LIVE_PLAY_TOUR } from '@/components/onboarding/pageHelpTours';
import { Button } from '@/components/ui/button';
import apiClient from '@/lib/apiClient';
import DiceRollFlicker from '@/components/DiceRollFlicker';
import { getAnimationTarget, rollDiceNotation } from '@/data/diceRoller';
import { loadLiveSessionSections } from '@/data/livePlayLoaders';
import { recordRemoteRoll } from '@/lib/sessionRollStats';
import { generateCombatReadyNpc } from '@/lib/npcStatBlockFactory';
import LiveSessionGridMode from '@/components/gm/LiveSessionGridMode';
import { useCampaignOwner } from './campaignOwner';
import { useNoteSharing } from './NoteSharing';
import { campaignCreationRoute, campaignModeRoute } from '@/components/gm/dashboard/campaignModeNavigation';
import './LiveSessionGridPage.css';
import LiveStoryFocusPanel from '@/components/gm/LiveStoryFocusPanel';
import GroupCheckRequestPanel from '@/components/gm/GroupCheckRequestPanel';
import LiveDataWarning from '@/components/gm/LiveDataWarning';
import PlayerDisplayDeliveryStatus from '@/components/gm/PlayerDisplayDeliveryStatus';
import HexLoader from '@/components/guild-motif/HexLoader';

const LootGenerator = React.lazy(() => import('@/components/LootGenerator'));
const PartyLocationTracker = React.lazy(() => import('@/components/PartyLocationTracker'));
const CombatTab = React.lazy(() => import('@/components/gm/CombatTab'));
const NpcsTab = React.lazy(() => import('@/components/gm/NpcsTab'));
const PartyTab = React.lazy(() => import('@/components/gm/PartyTab'));
const NotesTab = React.lazy(() => import('@/components/gm/NotesTab'));
const MonstersTab = React.lazy(() => import('@/components/gm/MonstersTab'));
const Soundboard = React.lazy(() => import('@/components/gm/Soundboard'));
const StoryArcTracker = React.lazy(() => import('@/components/gm/StoryArcTracker'));
const NPCRelationshipMap = React.lazy(() => import('@/components/gm/NPCRelationshipMap'));
const AISessionPlanner = React.lazy(() => import('@/components/gm/AISessionPlanner'));
const EventSystem = React.lazy(() => import('@/components/gm/EventSystem'));
const UnifiedReferenceCenter = React.lazy(() => import('@/components/gm/UnifiedReferenceCenter'));
const EnvironmentControl = React.lazy(() => import('@/components/gm/EnvironmentControl'));
const LivePlayerDisplayControls = React.lazy(() => import('@/components/gm/LivePlayerDisplayControls'));
const EndSessionReviewModal = React.lazy(() => import('@/components/gm/EndSessionReviewModal'));
const LiveRollTablesPanel = React.lazy(() => import('@/components/gm/LiveRollTablesPanel'));
const MapsTab = React.lazy(() => import('@/components/tabs/MapsTab'));
const GMHandoutsTab = React.lazy(() => import('@/components/tabs/HandoutsTab').then((module) => ({ default: module.GMHandoutsTab })));

const fontStack = 'var(--rq-body-font, Manrope, Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif)';
const theme = {
  bg: { primary: 'var(--rq-bg-main)', surface: 'var(--rq-bg-panel)', elevated: 'var(--rq-bg-elevated)', panel: 'var(--rq-bg-panel)', card: 'var(--rq-card)', hover: 'var(--rq-card-hover)' },
  accent: { primary: 'var(--rq-accent-primary)', secondary: 'var(--rq-secondary)', gold: 'var(--rq-secondary)', orange: 'var(--rq-accent-primary)', hover: 'var(--rq-accent-primary)', subtle: 'var(--rq-accent-soft)', glow: 'none', gm: 'var(--rq-accent-primary)', gmSubtle: 'var(--rq-accent-soft)' },
  text: { primary: 'var(--rq-text-primary)', secondary: 'var(--rq-text-secondary)', muted: 'var(--rq-text-muted)' },
  border: 'var(--rq-border-default)',
  gradient: 'var(--rq-card)',
};

export default function LiveSessionGridPage({ frame = React.Fragment }) {
  const { campaignId } = useParams();
  const [attempt, setAttempt] = useState(0);
  const owner = useCampaignOwner();
  // Never reuse a previous campaign's local drafts, dialogs or pending replies
  // after routing to another campaign or retrying a refused workspace.
  return <LiveSession key={JSON.stringify([owner, campaignId, attempt])} campaignId={campaignId}
    owner={owner} Frame={frame} retry={() => setAttempt(value => value + 1)} />;
}

function LiveSession({ campaignId, owner, Frame, retry }) {
  const sharing = useNoteSharing(campaignId, owner);
  const navigate = useNavigate();
  const [campaign, setCampaign] = useState(null);
  const [showHelp, setShowHelp] = useState(false);
  // Phones show D20, Ask Rook and Help; the rest sits behind More.
  const [moreOpen, setMoreOpen] = useState(false);
  const [players, setPlayers] = useState([]);
  const [scenarios, setScenarios] = useState([]);
  const [conditions, setConditions] = useState(null);
  const conditionsRequest = useRef(0);
  const showConfirmedScene = useCallback(scene => {
    conditionsRequest.current += 1;
    setConditions(previous => ({
      calendar: previous?.calendar,
      forecast: scene.forecast,
      weather: scene.weather,
    }));
  }, []);
  const [sessionNotes, setSessionNotes] = useState([]);
  const [loadErrors, setLoadErrors] = useState([]);
  const [quickNote, setQuickNote] = useState('');
  const [processingNote, setProcessingNote] = useState(false);
  const [selectedScenario, setSelectedScenario] = useState(null);
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);
  const [offline, setOffline] = useState(false);
  const latestRead = useRef(0);
  const [generatedName, setGeneratedName] = useState(null);
  const [nameRace, setNameRace] = useState('human');
  const [nameGender, setNameGender] = useState('any');
  const [savingNPC, setSavingNPC] = useState(false);
  const [savedNames, setSavedNames] = useState([]);
  const [showDiceFlicker, setShowDiceFlicker] = useState(false);
  const [diceRolls, setDiceRolls] = useState([]);
  const [diceLabel, setDiceLabel] = useState('');
  const [diceModifier, setDiceModifier] = useState(0);
  const [diceTotal, setDiceTotal] = useState(0);
  const [diceAnimationValue, setDiceAnimationValue] = useState(0);
  const [diceCrit, setDiceCrit] = useState(false);
  const [diceFumble, setDiceFumble] = useState(false);
  const [sessionRefreshKey, setSessionRefreshKey] = useState(0);
  const [showEndSessionReview, setShowEndSessionReview] = useState(false);
  const [explodingDiceEnabled, setExplodingDiceEnabled] = useState(() => {
    try { return localStorage.getItem(`gm.explodingDice.${campaignId}`) === 'true'; } catch { return false; }
  });

  const fetchAllData = useCallback(async () => {
    const request = ++latestRead.current;
    const conditionsVersion = conditionsRequest.current;
    try {
      const result = await loadLiveSessionSections(apiClient, campaignId);
      if (request !== latestRead.current) return;
      const { sections, errors } = result;
      setLoadErrors(errors);
      if (result.accessDenied) {
        setAccessDenied(true);
        return;
      }
      if (!sections.campaign.ok) return;
      setOffline(Boolean(result.offline));
      setCampaign(sections.campaign.data);
      if (sections.players.ok) setPlayers(sections.players.data);
      if (sections.scenarios.ok) setScenarios(sections.scenarios.data);
      if (conditionsVersion === conditionsRequest.current && sections.calendar.ok) {
        const calendar = sections.calendar.data;
        const forecast = calendar?.seasonal_forecast;
        const scene = sections.campaign.data?.campaign_environment;
        const seasonal = calendar?.custom_months?.[calendar.current_month - 1]?.weather_pattern;
        setConditions({
          calendar, forecast,
          weather: seasonal ? forecast?.current_weather : scene?.weather,
        });
      }
      if (sections.notes.ok) setSessionNotes(sections.notes.data.slice(0, 30));
    } catch {
      if (request === latestRead.current) setLoadErrors([{ key: 'campaign', label: 'campaign' }]);
    } finally {
      if (request === latestRead.current) setLoading(false);
    }
  }, [campaignId]);

  useEffect(() => {
    fetchAllData();
    return () => { latestRead.current += 1; };
  }, [fetchAllData]);

  useEffect(() => {
    try { localStorage.setItem(`gm.explodingDice.${campaignId}`, String(explodingDiceEnabled)); } catch { /* ignore */ }
  }, [campaignId, explodingDiceEnabled]);

  useEffect(() => {
    if (!campaign) return;
    try {
      if (localStorage.getItem(`gm.explodingDice.${campaignId}`) === null) setExplodingDiceEnabled(Boolean(campaign.allow_exploding_dice));
    } catch {
      setExplodingDiceEnabled(Boolean(campaign.allow_exploding_dice));
    }
  }, [campaign, campaignId]);

  const rollQuickDice = (notation, label = '', rollType = 'normal') => {
    const result = rollDiceNotation(notation, { rollType, exploding: explodingDiceEnabled });
    if (!result.rolls.length) return;
    const displayLabel = label || notation;
    setDiceRolls(result.rolls);
    setDiceLabel(displayLabel);
    setDiceModifier(result.modifier);
    setDiceTotal(result.total);
    setDiceAnimationValue(getAnimationTarget(result));
    setDiceCrit(result.isCrit);
    setDiceFumble(result.isFumble);
    setShowDiceFlicker(true);
    recordRemoteRoll(campaignId, { actor: 'GM / Table', actor_type: 'gm', label: displayLabel, notation, ...result });
    if (result.explosionCount > 0) {
      toast.success(`Exploding dice! +${result.explosionCount} extra roll${result.explosionCount === 1 ? '' : 's'}`, {
        description: `${displayLabel} kept rolling because a die hit its maximum.`,
      });
    }
  };

  /**
   * Saving a note saves the note. That is all it does.
   *
   * This used to call the world-sync endpoint straight afterwards, which
   * applied whatever the deterministic parser inferred: writing "Rina died"
   * into the live log set a real player character's hit points to zero,
   * marked them dead and rewrote their notes, and a note about an NPC
   * travelling created a campaign location. None of it was reviewed. Rook and
   * detection suggest; the GM decides.
   *
   * The endpoint still exists and now previews instead of applying, so a
   * reviewed suggest-and-approve flow can be built on it. Until that UI
   * exists nothing here calls it, because an unreviewed write is worse than
   * no suggestion.
   */
  const handleSubmitNote = async () => {
    if (!quickNote.trim()) return;
    setProcessingNote(true);
    const noteContent = quickNote.trim();
    try {
      const noteRes = await apiClient.post(`/campaigns/${campaignId}/ingame-notes`, { content: noteContent });
      setSessionNotes(prev => [{ ...noteRes.data, content: noteContent }, ...prev]);
      setQuickNote('');
      toast.success('Note saved', {
        description: 'Campaign records are unchanged. Update characters, NPCs or locations yourself when you are ready.',
      });
    } catch (error) {
      // The note itself failed, so say that rather than blaming a sync step
      // that no longer runs.
      toast.error(error?.response?.data?.detail || 'Could not save that note. Your text has been kept.');
    } finally {
      setProcessingNote(false);
    }
  };

  const addLiveResultToNotes = (text) => {
    setSessionNotes(prev => [{ id: Date.now().toString(), content: text, created_at: new Date().toISOString() }, ...prev]);
    toast.success('Added to live notes', { description: 'Open Notes to edit or save it into the campaign log.' });
  };

  const launchCombat = (scenario) => navigate(`/combat/${campaignId}`, { state: { scenario, campaignName: campaign?.name } });
  const resumeCombat = () => navigate(`/combat/${campaignId}`);

  const quickStartCombat = () => {
    if (loadErrors.some(item => item.key === 'players' || item.key === 'campaign')) {
      toast.error('Party data is unavailable. Retry Live Play data before starting Quick Combat so no characters are accidentally omitted.');
      return;
    }
    const quickScenario = {
      id: 'quick-combat',
      name: 'Quick Combat',
      participants: players.map(p => ({
        id: p.id,
        name: p.name,
        type: 'player',
        hp: p.hp || p.max_hp || 10,
        maxHp: p.max_hp || p.hp || 10,
        ac: p.ac || 10,
        initiativeMod: Math.floor(((p.stats?.dexterity || 10) - 10) / 2),
        conditions: [],
        tokenColor: '#d00000',
        tokenSize: 40,
      })),
      show_grid: true,
      grid_size: 40,
    };
    launchCombat(quickScenario);
  };

  const generateRandomName = () => {
    const first = ['Aldric', 'Brynn', 'Cedric', 'Elowen', 'Kael', 'Mira'][Math.floor(Math.random() * 6)];
    const last = ['Blackwood', 'Stormwind', 'Ironfoot', 'Dawntracker', 'Ravencroft', 'Oakenshade'][Math.floor(Math.random() * 6)];
    setGeneratedName({ firstName: first, surname: last, fullName: `${first} ${last}`, race: nameRace, gender: nameGender });
  };

  const saveNameAsNPC = async () => {
    if (!generatedName) return;
    setSavingNPC(true);
    try {
      const npcPayload = generateCombatReadyNpc({ presetId: 'commoner', race: generatedName.race, name: generatedName.fullName, role: 'Civilian' });
      npcPayload.notes = `${npcPayload.notes} Created from Live Play Mode on ${new Date().toLocaleDateString()}.`;
      const response = await apiClient.post(`/campaigns/${campaignId}/npcs`, npcPayload);
      toast.success(`${generatedName.fullName} saved as combat-ready NPC!`);
      setSavedNames(prev => [...prev, { ...generatedName, id: response.data.id, combat_ready: true }]);
    } catch (error) {
      toast.error(error?.response?.data?.detail || 'Failed to save NPC');
    } finally {
      setSavingNPC(false);
    }
  };

  const handleLiveToolOpen = (toolId) => {
    if (toolId === 'combat') fetchAllData();
  };

  const openMonsterEncounterInCombat = (encounter, openEncounterReview) => {
    if (encounter?.id) {
      setScenarios(prev => prev.some(item => item.id === encounter.id) ? prev.map(item => item.id === encounter.id ? encounter : item) : [encounter, ...prev]);
      setSelectedScenario(encounter);
    }
    setSessionRefreshKey(prev => prev + 1);
    // A phone's closed drawer has no combat button in the DOM. Navigate
    // through the Live Play state contract, passing the saved encounter ID.
    openEncounterReview?.(encounter?.id || '');
    fetchAllData();
  };

  const renderTool = (toolId, { openEncounterReview, handoutId, onShowAllHandouts } = {}) => {
    const lazyTool = (content) => (
      <Suspense fallback={<div style={toolLoadingStyle}><HexLoader size="sm" label="Loading tool…" /></div>}>
        {content}
      </Suspense>
    );

    switch (toolId) {
      case 'combat': return lazyTool(<CombatTab theme={theme} campaignId={campaignId} scenarios={scenarios} selectedScenario={selectedScenario} setSelectedScenario={setSelectedScenario} launchCombat={launchCombat} quickStartCombat={quickStartCombat} players={players} setShowQuickCombat={() => {}} onScenarioSaved={updated => setScenarios(prev => prev.map(item => item.id === updated.id ? updated : item))} />);
      case 'party': return lazyTool(<PartyTab theme={theme} players={players} />);
      case 'notes': return lazyTool(<NotesTab theme={theme} sharing={sharing} campaignId={campaignId} quickNote={quickNote} setQuickNote={setQuickNote} processingNote={processingNote} handleSubmitNote={handleSubmitNote} sessionNotes={sessionNotes} setSessionNotes={setSessionNotes} />);
      case 'handouts': return lazyTool(<GMHandoutsTab campaignId={campaignId} handoutId={handoutId} onShowAll={onShowAllHandouts} />);
      case 'player-display': return lazyTool(<LivePlayerDisplayControls campaignId={campaignId} campaignName={campaign?.name || 'Campaign'} />);
      case 'maps': return lazyTool(<MapsTab campaignId={campaignId} />);
      case 'npcs': return lazyTool(<NpcsTab theme={theme} campaignId={campaignId} nameRace={nameRace} setNameRace={setNameRace} nameGender={nameGender} setNameGender={setNameGender} generatedName={generatedName} generateRandomName={generateRandomName} saveNameAsNPC={saveNameAsNPC} savingNPC={savingNPC} savedNames={savedNames} />);
      case 'monsters': return lazyTool(<MonstersTab theme={theme} campaignId={campaignId} onOpenCombat={encounter => openMonsterEncounterInCombat(encounter, openEncounterReview)} />);
      case 'location': return lazyTool(<PartyLocationTracker campaignId={campaignId} />);
      case 'environment': return lazyTool(<EnvironmentControl key={campaignId} campaignId={campaignId} onSceneConfirmed={showConfirmedScene} />);
      case 'reference-hub': return lazyTool(<UnifiedReferenceCenter campaignId={campaignId} onRollDamage={rollQuickDice} isCompact={false} />);
      case 'tables': return lazyTool(<LiveRollTablesPanel campaignId={campaignId} onSaveAsNote={addLiveResultToNotes} />);
      case 'loot': return lazyTool(<LootGenerator />);
      case 'story': return lazyTool(<StoryArcTracker theme={theme} campaignId={campaignId} />);
      case 'planner': return lazyTool(<AISessionPlanner theme={theme} campaignId={campaignId} />);
      case 'sound': return lazyTool(<Soundboard theme={theme} campaignId={campaignId} />);
      case 'events': return lazyTool(<EventSystem theme={theme} campaignId={campaignId} />);
      case 'network': return lazyTool(<NPCRelationshipMap theme={theme} campaignId={campaignId} />);
      default: return null;
    }
  };

  if (loading) return (
    <RouteLoadingScreen
      label="Live Play is loading"
      status="Opening Live Play…"
      description="Gathering your party, encounters and session controls."
    />
  );

  if (!campaign || accessDenied) return (
    <main className="rqk-live-page" style={{ ...pageStyle, justifyContent: 'center', alignItems: 'center' }}>
      <section data-testid="live-session-unavailable" style={{ ...headerStyle, padding: 20, maxWidth: 460 }}>
        <div role="alert">
          <p style={{ ...eyebrowStyle, color: 'var(--guild-hi)' }}>Live Play</p>
          <h1 style={titleStyle}>{accessDenied ? 'Check your campaign access' : 'Could not load this campaign'}</h1>
          <p style={{ margin: '8px 0', fontSize: 14 }}>
            {accessDenied ? 'Open My Campaigns to check your account and GM access, or try again.'
              : 'Check your connection and try again. Your saved campaign has not been changed.'}
          </p>
        </div>
        <Button className="btn-outline" style={{ ...smallButtonStyle, minHeight: 44 }} onClick={() => navigate('/campaigns')}>
          <ArrowLeft size={16} /> My Campaigns
        </Button>
        <Button className="btn-outline" style={{ ...smallButtonStyle, minHeight: 44 }} onClick={retry}>Retry</Button>
      </section>
    </main>
  );

  return (
    <Frame>
      <main className="rqk-live-page" style={pageStyle}>
        <header className="rqk-live-page__header" style={headerStyle}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            <Button onClick={() => navigate(campaignModeRoute(campaignId))} className="btn-outline" style={smallButtonStyle}><ArrowLeft size={16} /> Modes</Button>
            <div style={{ minWidth: 0 }}>
              <p className="rqk-live-page__eyebrow" style={eyebrowStyle}>Live Play Mode</p>
              <h1 style={titleStyle}><Sword size={22} color={theme.accent.primary} /> {campaign?.name || 'Live Session'}</h1>
            </div>
          </div>
          <div className="rqk-live-page__actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div id="rqk-live-more-actions" className={`rqk-live-page__secondary${moreOpen ? ' is-open' : ''}`} data-testid="live-more-actions">
              <Button onClick={() => navigate(campaignCreationRoute(campaignId))} className="btn-outline" style={smallButtonStyle}><BookOpen size={16} /> Creation Mode</Button>
              <label style={explodingToggleStyle} title="When enabled, non-d20 dice that roll their maximum roll again and add the extra result."><input type="checkbox" checked={explodingDiceEnabled} onChange={(event) => setExplodingDiceEnabled(event.target.checked)} />Exploding dice</label>
              <Button onClick={() => setShowEndSessionReview(true)} className="btn-outline" style={smallButtonStyle}><Monitor size={16} /> End Session</Button>
            </div>
            <Button onClick={() => rollQuickDice('1d20', 'D20')} className="btn-outline" style={smallButtonStyle}><Dices size={16} /> D20</Button>
            <Button onClick={() => window.dispatchEvent(new Event('rook-assistant-open'))} className="btn-outline" style={smallButtonStyle} data-testid="live-rook-button"><Sparkles size={16} /> Ask Rook</Button>
            <Button onClick={() => setShowHelp(true)} className="btn-outline" style={smallButtonStyle} aria-label="Help: how Live Play works" data-testid="live-help-button"><HelpCircle size={16} /> Help</Button>
            <Button onClick={() => setMoreOpen((open) => !open)} className="btn-outline rqk-live-page__more-toggle" style={moreButtonStyle} aria-expanded={moreOpen} aria-controls="rqk-live-more-actions" data-testid="live-more-button"><MoreHorizontal size={16} /> {moreOpen ? 'Less' : 'More'}</Button>
          </div>
        </header>

        {offline && (
          <section role="status" style={headerStyle}>
            <span>Showing a saved copy. Recent changes may be missing.</span>
            {!loadErrors.length && <Button className="btn-outline" onClick={fetchAllData}>Retry</Button>}
          </section>
        )}
        <LiveDataWarning errors={loadErrors} onRetry={fetchAllData} />
        <PlayerDisplayDeliveryStatus campaignId={campaignId} />
        <details className="rqk-live-page__utility rqk-live-page__story-utility" aria-label="Story focus and checkpoints">
          <summary><span>Story focus & checkpoints</span><span>Expand when needed</span></summary>
          <LiveStoryFocusPanel campaignId={campaignId} />
        </details>
        <section className="rqk-live-page__workspace" style={gridShellStyle}>
          <LiveSessionGridMode campaignId={campaignId} conditions={conditions} theme={theme} renderTool={renderTool} onOpenSingleTab={handleLiveToolOpen} onRollDice={rollQuickDice} onResumeCombat={resumeCombat} refreshKey={sessionRefreshKey} scenarios={scenarios} players={players} />
        </section>
        <GroupCheckRequestPanel
          campaignId={campaignId}
          players={players}
          partyUnavailable={offline || loadErrors.some(item => item.key === 'players' || item.key === 'campaign')}
        />

        <DiceRollFlicker show={showDiceFlicker} rolls={diceRolls} label={diceLabel} modifier={diceModifier} total={diceTotal} animationValue={diceAnimationValue} isCrit={diceCrit} isFumble={diceFumble} theme="gm" onComplete={() => setShowDiceFlicker(false)} />
      </main>
      <PageHelpTour open={showHelp} title={LIVE_PLAY_TOUR.title} steps={LIVE_PLAY_TOUR.steps} onClose={() => setShowHelp(false)} />
      {showEndSessionReview && (
        <Suspense fallback={null}>
          <EndSessionReviewModal campaignId={campaignId} campaignName={campaign?.name || 'Campaign'} onClose={() => setShowEndSessionReview(false)} />
        </Suspense>
      )}
    </Frame>
  );
}

const pageStyle = { minHeight: '100dvh', background: theme.bg.primary, color: theme.text.primary, padding: 'clamp(8px, 1.1vw, 12px)', display: 'flex', flexDirection: 'column', gap: 8, overflow: 'visible', fontFamily: fontStack };
const headerStyle = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: theme.bg.panel, border: `1px solid ${theme.border}`, padding: '8px 10px', flexShrink: 0 };
const eyebrowStyle = { color: theme.accent.primary, fontSize: 11, fontWeight: 950, letterSpacing: 1.3, textTransform: 'uppercase', margin: '0 0 4px' };
const titleStyle = { color: theme.text.primary, display: 'flex', alignItems: 'center', gap: 8, fontSize: 'clamp(17px, 1.5vw, 20px)', fontWeight: 950, margin: 0, minWidth: 0 };
const smallButtonStyle = { display: 'inline-flex', alignItems: 'center', gap: 6, borderRadius: 0, fontWeight: 900, minHeight: 34, padding: '6px 10px', fontSize: 12, fontFamily: fontStack };
// No inline display: the stylesheet shows this toggle on phones only.
const { display: _moreDisplay, ...moreButtonStyle } = smallButtonStyle;
const gridShellStyle = { flex: 1, minHeight: 360, display: 'flex', flexDirection: 'column', overflow: 'visible' };
const toolLoadingStyle = { minHeight: 150, display: 'grid', placeItems: 'center', color: theme.text.secondary, fontSize: 12, fontWeight: 800 };
const explodingToggleStyle = { display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44, padding: '0 12px', background: theme.bg.card, border: `1px solid ${theme.border}`, color: theme.text.secondary, fontSize: 12, fontWeight: 900, cursor: 'pointer', fontFamily: fontStack };
