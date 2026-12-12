import RouteLoadingScreen from '@/components/RouteLoadingScreen';
import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, BookOpen, FileText, Mail, Clock, Flag, RefreshCw, Download, Users } from 'lucide-react';
import apiClient from '@/lib/apiClient';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { fetchPlayerCampaignSections } from './playerCampaignData';
import { playerSheetReturnState } from './playerSheetNavigation';
import { fetchPlayerHandoutSummary } from '@/components/dashboard/player/playerDashboardData';
import PlayerNowPlayingPanel from './PlayerNowPlayingPanel';
import '@/styles/playerCampaign.css';
import '@/styles/playerCampaignCharacterStatus.css';
import '@/styles/playerCampaignTabBadge.css';
import '@/styles/guildTokens.css';
import '@/styles/playerCampaignGuild.css';
import HexLoader from '@/components/guild-motif/HexLoader';

const PlayerNotesTab = lazy(() => import('@/components/tabs/PlayerNotesTab'));
const PlayerHandoutsPanel = lazy(() => import('@/components/tabs/HandoutsTab').then(module => ({ default: module.PlayerHandoutsPanel })));
const PlayerQuestsPanel = lazy(() => import('./PlayerQuestsPanel'));
const PlayerWorldPanel = lazy(() => import('./PlayerWorldPanel'));
const SessionTimeline = lazy(() => import('@/components/SessionTimeline'));
const CombatInitiativeSubmitter = lazy(() => import('./CombatInitiativeSubmitter'));

const tabs = [
  { id: 'campaign', label: 'Campaign', icon: BookOpen },
  { id: 'quests', label: 'Quests', icon: Flag },
  { id: 'world', label: 'People & places', icon: Users },
  { id: 'notes', label: 'My notes', icon: FileText },
  { id: 'handouts', label: 'Handouts', icon: Mail },
  { id: 'timeline', label: 'Timeline', icon: Clock },
];

function characterHp(character) {
  const current = character.current_hit_points ?? character.current_hp ?? character.stats?.current_hp;
  const maximum = character.max_hit_points ?? character.max_hp ?? character.stats?.max_hp;
  return `${current ?? '—'} / ${maximum ?? '—'}`;
}

function characterAc(character) {
  return character.armor_class ?? character.ac ?? character.stats?.armor_class ?? character.stats?.ac ?? '—';
}

export default function PlayerCampaignPage() {
  const { campaignId } = useParams();
  return <PlayerCampaignWorkspace key={campaignId} campaignId={campaignId} />;
}

export function PlayerCampaignWorkspace({ campaignId }) {
  const requestRef = useRef(0);
  const handoutRequestRef = useRef(0);
  const [data, setData] = useState({ campaign: null, party: null, characters: null });
  const [loading, setLoading] = useState(true);
  const [failures, setFailures] = useState([]);
  const [handoutSummary, setHandoutSummary] = useState(null);
  const [handoutSummaryError, setHandoutSummaryError] = useState(false);

  const refreshHandoutSummary = useCallback(async () => {
    const request = ++handoutRequestRef.current;
    try {
      const summary = await fetchPlayerHandoutSummary(apiClient, campaignId);
      if (request !== handoutRequestRef.current) return false;
      setHandoutSummary(summary);
      setHandoutSummaryError(false);
      return true;
    } catch {
      if (request === handoutRequestRef.current) setHandoutSummaryError(true);
      return false;
    }
  }, [campaignId]);

  const acceptHandoutSummary = useCallback((summary) => {
    handoutRequestRef.current += 1;
    setHandoutSummary(summary);
    setHandoutSummaryError(false);
  }, []);

  const refresh = useCallback(async () => {
    const request = ++requestRef.current;
    setLoading(true);
    try {
      const [result] = await Promise.all([
        fetchPlayerCampaignSections(apiClient, campaignId),
        refreshHandoutSummary(),
      ]);
      if (request !== requestRef.current) return;
      setData(previous => ({
        campaign: result.campaign ?? previous.campaign,
        party: result.party ?? previous.party,
        characters: result.characters ?? previous.characters,
      }));
      setFailures(result.failures);
    } catch {
      if (request === requestRef.current) setFailures(['campaign details', 'party', 'characters']);
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [campaignId, refreshHandoutSummary]);

  useEffect(() => {
    refresh();
    return () => {
      requestRef.current += 1;
      handoutRequestRef.current += 1;
    };
  }, [refresh]);

  const { campaign, party, characters } = data;
  // When the party is only your own characters, "Your party" repeats the card above.
  const ownIds = new Set((characters || []).map((character) => character.id).filter(Boolean));
  const partyIsOnlyYou = Array.isArray(party) && party.length > 0 && party.every((member) => member.id && ownIds.has(member.id));
  const environment = campaign?.environment || {};
  const unreadHandouts = Number(handoutSummary?.unread || 0);
  const campaignTabs = tabs.map(tab => tab.id === 'handouts' && unreadHandouts > 0
    ? { ...tab, badge: unreadHandouts }
    : tab);
  const sheetReturnState = playerSheetReturnState(`/player/campaign/${campaignId}`);

  // Show the shared opening screen only on a first load. Refreshing an open
  // campaign preserves its last-known information and interactive controls.
  if (loading && !campaign) {
    return (
      <RouteLoadingScreen
        label="Player campaign is loading"
        status="Opening player campaign…"
        description="Gathering your campaign, party and shared resources."
      />
    );
  }

  return (
    <main className="player-campaign-page">
      <header className="player-campaign-header">
        <div>
          <Link to="/player" className="player-campaign-back"><ArrowLeft size={16} /> Player home</Link>
          <h1>{campaign?.name || 'Your campaign'}</h1>
          {campaign?.system && <p>{campaign.system}{campaign.rules_edition ? ` · ${campaign.rules_edition}` : ''}</p>}
        </div>
        <Button onClick={refresh} disabled={loading}><RefreshCw size={16} /> {loading ? 'Loading…' : 'Refresh'}</Button>
      </header>
      {failures.length > 0 && <div role="status" className="player-campaign-warning">
        Could not refresh {failures.join(', ')}. Previously loaded information remains visible. Try Refresh to check again.
      </div>}
      {handoutSummaryError && <div role="status" data-testid="player-campaign-handout-summary-warning" className="player-campaign-warning">
        {handoutSummary
          ? 'Could not refresh unread Handouts. Keeping the last known count until the next successful check.'
          : 'Could not check unread Handouts yet. Open the Handouts tab or press Refresh to try again.'}
      </div>}
      <PlayerNowPlayingPanel campaignId={campaignId} characters={characters || []} />
      <Tabs defaultValue="campaign">
        <TabsList className="player-campaign-tabs" aria-label="Campaign sections">
          {campaignTabs.map(({ id, label, badge, icon: Icon }) => <TabsTrigger key={id} value={id}>
            <Icon size={16} />
            <span>{label}</span>
            {badge > 0 && <span className="player-campaign-tab-badge" aria-label={`${badge} unread`}>{badge > 99 ? '99+' : badge}</span>}
          </TabsTrigger>)}
        </TabsList>
        <TabsContent value="campaign">
          <div className="player-campaign-grid">
            <div className="player-campaign-column">
              <section className="player-campaign-card">
                <h2>Your characters</h2>
                {characters === null ? <p>{loading ? 'Loading characters…' : 'Your characters could not be loaded.'}</p>
                  : characters.length === 0 ? <p>No character is linked to this campaign. <Link to="/campaigns?join=1">Join with your GM’s code</Link> to link one, or claim a character your GM made for you.</p>
                    : <ul className="player-campaign-list">{characters.map(character => <li key={character.id}>
                      <div className="player-campaign-character-copy">
                        <h3>{character.name || character.character_name || 'Character'}</h3>
                        <div className="player-campaign-character-status">
                          <span>Lv {character.level || 1} {character.character_class || character.class_name || 'Adventurer'}</span>
                          <span>HP {characterHp(character)}</span>
                          <span>AC {characterAc(character)}</span>
                        </div>
                      </div>
                      <Link
                        className="player-campaign-action"
                        aria-label={`Open ${character.name || character.character_name || 'character'} sheet`}
                        to={`/characters/${character.id}`}
                        state={sheetReturnState}
                      >Open Sheet</Link>
                    </li>)}</ul>}
              </section>
              {!partyIsOnlyYou && <section className="player-campaign-card">
                <h2>Your party</h2>
                {party === null ? <p>{loading ? 'Loading party…' : 'The party list is currently unavailable.'}</p>
                  : party.length === 0 ? <p>No party members have been linked yet.</p>
                    : <ul className="player-campaign-list">{party.map((member, index) => <li key={member.id || index}>
                      <div><h3>{member.name || member.character_name || 'Party member'}</h3>
                        <p>Level {member.level || 1} {member.character_class || member.class_name || ''}</p></div>
                    </li>)}</ul>}
              </section>}
              {characters?.length > 0 && <Suspense fallback={<HexLoader size="sm" label="Loading initiative…" />}>
                <CombatInitiativeSubmitter campaignId={campaignId} />
              </Suspense>}
            </div>
            <section className="player-campaign-card">
              <h2>At the table</h2>
              {environment.background_image && <img className="player-campaign-image" src={environment.background_image} alt="Campaign setting" />}
              {campaign?.world_name && <h3>{campaign.world_name}</h3>}
              <p className="player-campaign-description">{campaign?.description || (loading ? 'Loading campaign details…' : 'Your GM’s shared campaign details will appear here.')}</p>
              <button
                type="button"
                className="player-campaign-action"
                onClick={() => window.dispatchEvent(new Event('rqk:open-offline-campaign'))}
              >
                <Download size={15} aria-hidden="true" /> Save for offline play
              </button>
              <dl className="player-campaign-environment">{['weather', 'time_of_day', 'season', 'terrain', 'temperature'].filter(key => environment[key]).map(key => (
                <div key={key}><dt>{key.replaceAll('_', ' ')}</dt><dd>{environment[key]}</dd></div>
              ))}</dl>
            </section>
          </div>
        </TabsContent>
        <TabsContent value="quests"><Suspense fallback={<HexLoader size="sm" label="Loading quests…" />}><PlayerQuestsPanel campaignId={campaignId} /></Suspense></TabsContent>
        <TabsContent value="world"><Suspense fallback={<HexLoader size="sm" label="Loading people and places…" />}><PlayerWorldPanel campaignId={campaignId} /></Suspense></TabsContent>
        <TabsContent value="notes"><Suspense fallback={<HexLoader size="sm" label="Loading notes…" />}><PlayerNotesTab campaignId={campaignId} /></Suspense></TabsContent>
        <TabsContent value="handouts"><Suspense fallback={<HexLoader size="sm" label="Loading handouts…" />}><PlayerHandoutsPanel campaignId={campaignId} onSummaryChange={acceptHandoutSummary} /></Suspense></TabsContent>
        <TabsContent value="timeline"><Suspense fallback={<HexLoader size="sm" label="Loading timeline…" />}><SessionTimeline campaignId={campaignId} readOnly /></Suspense></TabsContent>
      </Tabs>
    </main>
  );
}
