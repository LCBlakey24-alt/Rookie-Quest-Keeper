
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, BookOpen, Clock3, Globe2, List, PlusCircle, ScrollText, UserPlus, UsersRound, Wand2 } from 'lucide-react';
import HomeHubWheel from '@/components/dashboard/home/HomeHubWheel';
import useDashboardData from '@/components/dashboard/useDashboardData';
import UnifiedDashboardHeader from '@/components/dashboard/home/UnifiedDashboardHeader';
import BetaNotice from '@/components/BetaNotice';
import { safeArray } from '@/components/dashboard/home/unifiedDashboardUtils';
import { KeeperAnnouncementCarousel, LatestKeeperUpdates, UrgentKeeperNotices, useKeeperUpdates } from '@/components/dashboard/home/HomeUpdates';
import '@/styles/unifiedDashboardPolish.css';
import '@/styles/homeDashboardV5.css';
import '@/styles/guildTokens.css';
import '@/styles/homeGuild.css';
import RouteLoadingScreen from '@/components/RouteLoadingScreen';

const VIEW_KEY = 'rqk.home.hubView';

function loadHubView() {
  try { return window.localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'wheel'; } catch { return 'wheel'; }
}

function recordId(record) {
  return record?.id || record?._id || record?.character_id || record?.campaign_id || record?.characterId || record?.campaignId || '';
}
function formatDate(value) {
  if (!value) return 'Recently';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Recently' : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}
function formatHomebrewType(type = '') {
  return String(type || 'Homebrew').replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default function UnifiedDashboard({ username = 'User', onLogout }) {
  const {
    loading, slowLoad, refreshing, characters, campaigns, homebrewItems,
    recentCharacters, recentCampaigns, recentHomebrew, dashboardWarning, loadDashboard,
  } = useDashboardData();
  const updates = useKeeperUpdates();
  const [hubView, setHubView] = useState(loadHubView);
  const toggleHubView = () => setHubView((current) => {
    const next = current === 'list' ? 'wheel' : 'list';
    try { window.localStorage.setItem(VIEW_KEY, next); } catch { /* not stored */ }
    return next;
  });
  const safeCharacters = safeArray(characters);
  const safeCampaigns = safeArray(campaigns);
  const safeHomebrew = safeArray(homebrewItems);

  const personalTotals = [
    { label: 'Characters', count: safeCharacters.length, to: '/characters', icon: UsersRound, hint: 'Your character library' },
    { label: 'Campaigns', count: safeCampaigns.length, to: '/campaigns', icon: BookOpen, hint: 'Owned and joined campaigns' },
    { label: 'Homebrew', count: safeHomebrew.length, to: '/homebrew', icon: Wand2, hint: 'Your homebrew library' },
    // No community publication endpoint exists yet. Count only public items
    // returned for this user; do not invent community upvotes or catalog stats.
    { label: 'Shared Creations', count: safeHomebrew.filter((item) => item.visibility === 'public').length, to: '/homebrew', icon: Globe2, hint: 'Your public homebrew (community gallery coming later)' },
  ];

  const newestFirst = (list) => [...safeArray(list)].sort((x, y) => new Date(y.updated_at || y.created_at || 0) - new Date(x.updated_at || x.created_at || 0));
  const characterItems = newestFirst(safeCharacters).filter(recordId).map((item) => ({
    id: recordId(item),
    title: item.name || item.character_name || 'Unnamed Character',
    text: [item.race || item.species, item.class || item.character_class, `Level ${item.level || 1}`].filter((part) => typeof part === 'string' && part).join(' · '),
    to: `/characters/${recordId(item)}`,
  }));
  const campaignItems = newestFirst(safeCampaigns).filter(recordId).map((item) => ({
    id: recordId(item),
    title: item.name || item.campaign_name || 'Untitled Campaign',
    text: item.world_name || '',
    to: `/campaign/${recordId(item)}`,
  }));
  const homebrewItemsFor = (list) => newestFirst(list).map((item, index) => ({
    id: recordId(item) || `homebrew-${index}`,
    title: item.name || item.title || 'Untitled Homebrew',
    text: formatHomebrewType(item.content_type),
    to: '/homebrew',
  }));
  const hubDetails = {
    characters: { title: 'My Characters', action: 'Open My Characters', items: characterItems, emptyText: 'No characters yet.' },
    campaigns: { title: 'My Campaigns', action: 'Open My Campaigns', items: campaignItems, emptyText: 'No campaigns yet. Create one or join with a code.' },
    homebrew: { title: 'Homebrew', action: 'Open Homebrew', items: homebrewItemsFor(safeHomebrew), emptyText: 'Nothing made yet.' },
    'shared-creations': { title: 'Shared Creations', summary: 'Homebrew you have made public.', action: 'Open Homebrew', items: homebrewItemsFor(safeHomebrew.filter((item) => item.visibility === 'public')), emptyText: 'Nothing shared yet.' },
  };
  const hubPlaces = [
    ...personalTotals.map(({ label, count, to, hint }) => {
      const id = label.toLowerCase().replace(/\s+/g, '-');
      return { id, label: label === 'Shared Creations' ? 'Shared' : label, value: count, to, ariaLabel: `${label}: ${count}. ${hint}`, ...hubDetails[id] };
    }),
    { id: 'community', label: 'Community', value: '\u2192', to: '/community', ariaLabel: 'Community: browse shared creations', title: 'Community', summary: 'Browse homebrew other players have shared.', action: 'Open Community' },
    { id: 'new-character', label: 'New Character', value: '+', to: '/characters/new', ariaLabel: 'Create Character', title: 'New Character', summary: 'Build a character step by step: species, class, background, scores and gear.', action: 'Create Character' },
  ];

  // "Jump back in": the character and the campaign touched most recently,
  // one tap from the top of Home. Only real records; nothing is invented.
  const jumpBack = useMemo(() => {
    const newest = (list) => [...safeArray(list)].sort((x, y) => new Date(y.updated_at || y.created_at || 0) - new Date(x.updated_at || x.created_at || 0))[0];
    const character = newest(recentCharacters);
    const campaign = newest(recentCampaigns);
    return [
      character && recordId(character) && {
        id: 'character', icon: UsersRound, eyebrow: 'Your character', action: 'Open Sheet',
        title: character.name || character.character_name || 'Unnamed Character',
        text: `${character.race || character.species || 'Hero'} · Level ${character.level || 1}`,
        to: `/characters/${recordId(character)}`,
      },
      campaign && recordId(campaign) && {
        id: 'campaign', icon: BookOpen, eyebrow: 'Your campaign', action: 'Open Campaign',
        title: campaign.name || campaign.campaign_name || 'Untitled Campaign',
        text: campaign.world_name || 'Campaign workspace',
        to: `/campaign/${recordId(campaign)}`,
      },
    ].filter(Boolean);
  }, [recentCharacters, recentCampaigns]);

  const showGettingStarted = !loading && !dashboardWarning && safeCharacters.length === 0 && safeCampaigns.length === 0 && safeHomebrew.length === 0;
  const recentActivity = useMemo(() => {
    const charActivity = safeArray(recentCharacters).map((item) => ({
      kind: 'Character',
      title: item.name || item.character_name || 'Unnamed Character',
      text: `${item.race || item.species || 'Hero'} · Level ${item.level || 1}`,
      date: item.updated_at || item.created_at,
      to: recordId(item) ? `/characters/${recordId(item)}` : '/characters',
      icon: UsersRound,
    }));
    const campaignActivity = safeArray(recentCampaigns).map((item) => ({
      kind: 'Campaign',
      title: item.name || item.campaign_name || 'Untitled Campaign',
      text: item.world_name || 'Campaign workspace',
      date: item.updated_at || item.created_at,
      to: recordId(item) ? `/campaign/${recordId(item)}` : '/campaigns',
      icon: BookOpen,
    }));
    const brewActivity = safeArray(recentHomebrew).map((item) => ({
      kind: formatHomebrewType(item.content_type),
      title: item.name || item.title || 'Untitled Homebrew',
      text: item.summary || item.category || 'Homebrew',
      date: item.updated_at || item.created_at,
      to: '/homebrew',
      icon: Wand2,
    }));
    return [...charActivity, ...campaignActivity, ...brewActivity]
      .sort((a,b) => new Date(b.date || 0) - new Date(a.date || 0)).slice(0, 5);
  }, [recentCharacters, recentCampaigns, recentHomebrew]);

  if (loading) return (
    <RouteLoadingScreen
      label="Dashboard is loading"
      status="Opening dashboard…"
      description={slowLoad ? 'The backend may be waking up.' : 'Gathering your campaigns, characters and recent activity.'}
    />
  );

  return (
    <main className="unified-dashboard-page unified-dashboard-page--simple rqk-home-v5" data-testid="rookie-home-v5">
      <UnifiedDashboardHeader username={username} refreshing={refreshing} onRefresh={loadDashboard} onLogout={onLogout} />
      {dashboardWarning && (
        <div className="dashboard-empty-compact" role="status" aria-live="polite">
          <AlertTriangle size={18} aria-hidden="true" />
          <p>{dashboardWarning}</p>
          <button type="button" className="unified-dashboard-button" disabled={refreshing}
            onClick={() => loadDashboard({ notifyFailure: false })}>{refreshing ? 'Trying again…' : 'Retry dashboard'}</button>
        </div>
      )}
      <UrgentKeeperNotices items={updates.items} />
      {jumpBack.length > 0 && (
        <section className="rqk-home-jump" aria-labelledby="rqk-home-jump-heading" data-testid="home-jump-back-in">
          <h2 id="rqk-home-jump-heading">Jump back in</h2>
          <div className="rqk-home-jump-grid">
            {jumpBack.map(({ id, icon: Icon, eyebrow, title, text, action, to }) => (
              <Link key={id} to={to} className="rqk-home-jump-card" data-testid={`home-jump-${id}`}>
                <span className="rqk-home-jump-icon" aria-hidden="true"><Icon size={20} /></span>
                <span className="rqk-home-jump-copy">
                  <small>{eyebrow}</small>
                  <strong>{title}</strong>
                  <span>{text}</span>
                </span>
                <span className="rqk-home-jump-action">{action} <ArrowRight size={16} aria-hidden="true" /></span>
              </Link>
            ))}
          </div>
        </section>
      )}
      <section className="rqk-home-totals" aria-labelledby="rqk-home-totals-heading">
        <div className="rqk-home-totals-heading">
          <h2 id="rqk-home-totals-heading">My Dashboard</h2>
          <button type="button" className="rqk-home-view-toggle" onClick={toggleHubView} aria-pressed={hubView === 'list'} data-testid="home-hub-view-toggle">
            <List size={16} aria-hidden="true" /> {hubView === 'list' ? 'Show as wheel' : 'Show as list'}
          </button>
        </div>
        {hubView === 'wheel' ? (
          <HomeHubWheel places={hubPlaces} />
        ) : (
        <div className="rqk-home-metrics">
          {personalTotals.map(({ label, count, to, icon: Icon, hint }) => (
            <Link key={label} to={to} className="rqk-home-metric" aria-label={`${label}: ${count}. ${hint}`}>
              <span className="rqk-home-metric-top"><Icon size={21} aria-hidden="true" /><strong>{count}</strong></span>
              <span className="rqk-home-metric-label">{label}</span>
              <small>{hint}</small>
            </Link>
          ))}
        </div>
        )}
      </section>
      {showGettingStarted && (
        <section className="rqk-home-getting-started" aria-labelledby="rqk-home-start-heading">
          <div className="rqk-home-start-heading">
            <ScrollText size={30} aria-hidden="true" />
            <div>
              <span>GETTING STARTED</span>
              <h2 id="rqk-home-start-heading">Start Your Adventure</h2>
              <p>Your library is empty. Create your first character or start a campaign to begin.</p>
            </div>
          </div>
          <div className="rqk-home-start-actions">
            <Link to="/characters/new"><UserPlus size={20} aria-hidden="true" /><span><strong>Create a Character</strong><small>Build your first hero</small></span></Link>
            <Link to="/campaigns"><BookOpen size={20} aria-hidden="true" /><span><strong>Create a Campaign</strong><small>Start a new world</small></span></Link>
          </div>
        </section>
      )}
      <BetaNotice audience="member" />
      <KeeperAnnouncementCarousel items={updates.items} loading={updates.loading} error={updates.error} onRefresh={updates.refresh} />
      <div className="rqk-home-content-columns">
        <LatestKeeperUpdates items={updates.items} loading={updates.loading} error={updates.error} />
        <section className="rqk-home-feed-panel" aria-labelledby="dashboard-recent-title">
          <h2 id="dashboard-recent-title">Recent Activity</h2>
          {recentActivity.length === 0 ? (
            <div className="rqk-home-feed-box rqk-home-feed-empty"><Clock3 size={23} aria-hidden="true" /><p>Your latest characters, campaigns and homebrew will appear here.</p></div>
          ) : (
            <div className="dashboard-activity-list">
              {recentActivity.map((item) => <DashboardActivityItem key={`${item.kind}-${item.title}-${item.date || ''}`} {...item} />)}
            </div>
          )}
        </section>
      </div>
      <section className="rqk-home-actions" aria-labelledby="rqk-home-actions-heading">
        <h2 id="rqk-home-actions-heading">Quick Actions</h2>
        <div className="rqk-home-actions-grid">
          <Link to="/characters/new"><UserPlus size={19} aria-hidden="true" /> Create Character</Link>
          <Link to="/campaigns"><PlusCircle size={19} aria-hidden="true" /> Create Campaign</Link>
          <Link to="/homebrew"><Wand2 size={19} aria-hidden="true" /> Create Homebrew</Link>
        </div>
      </section>
    </main>
  );
}

function DashboardActivityItem({ kind, title, text, date, to, icon: Icon }) {
  return (
    <Link to={to} className="dashboard-activity-item">
      <span className="dashboard-activity-icon" aria-hidden="true"><Icon size={16} /></span>
      <span className="dashboard-activity-copy"><strong>{title}</strong><span>{kind} · {text}</span></span>
      <time>{formatDate(date)}</time>
    </Link>
  );
}
