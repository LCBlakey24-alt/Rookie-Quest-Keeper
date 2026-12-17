import React, { Suspense, useState, useEffect, useCallback, useRef } from 'react';
import GuildGlowDefs from '@/components/guild-motif/GuildGlowDefs';
import HexBackdrop from '@/components/guild-motif/HexBackdrop';
import { BrowserRouter, Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom';
import '@/App.css';

// App.js owns routing and app-wide foundations only. The ordered feature style
// stack is transitional: it preserves the existing cascade until each route
// family moves into its isolated desktop/tablet/mobile presentation layer.
import '@/styles/designSystem.css';
import '@/styles/featurePresentationStack.css';
// Shared by the hex and classic sheet chunks; imported once here so the CSS
// extractor sees a single order.
import '@/components/hex-sheet/HexPdfExport.css';
import { installRollBurstPersistence } from '@/utils/persistRollBurst';
import { Toaster } from '@/components/ui/sonner';
import RouteLoadingScreen from '@/components/RouteLoadingScreen';
import AppShell from '@/components/app/AppShell';
import SignInRedirect, { PostSignInRedirect } from '@/components/auth/SignInRedirect';
import AppErrorBoundary from '@/components/AppErrorBoundary';
import ImpersonationBanner from '@/components/admin/ImpersonationBanner';
import GlobalActionFillEffects from '@/components/ui/GlobalActionFillEffects';
import GlobalScrollRecovery from '@/components/ui/GlobalScrollRecovery';
import { ThemeProvider, useTheme, THEMES } from '@/contexts/ThemeContext';
import apiClient from '@/lib/apiClient';
import { getAuthToken, getStoredAuthUsername, sessionSubject, setAuthToken, setStoredAuthUsername } from '@/lib/auth';
import { isLocalPreview, PREVIEW_USER } from '@/preview/previewMode';

const CHUNK_RELOAD_KEY = 'rqk.chunk-reload-attempted';
const PUBLIC_BRAND_PATHS = new Set(['/', '/keeper']);

function isChunkLoadError(error) {
  const message = String(error?.message || error || '');
  return /Loading chunk \d+ failed|ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed/i.test(message);
}

function lazyWithChunkRetry(importer) {
  return React.lazy(async () => {
    try {
      const mod = await importer();
      try { sessionStorage.removeItem(CHUNK_RELOAD_KEY); } catch {}
      return mod;
    } catch (error) {
      if (isChunkLoadError(error)) {
        try {
          const alreadyTried = sessionStorage.getItem(CHUNK_RELOAD_KEY) === '1';
          if (!alreadyTried) {
            sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
            window.location.reload();
          }
        } catch {}
      }
      throw error;
    }
  });
}

const AuthPage = lazyWithChunkRetry(() => import('@/components/AuthPage'));
const UnifiedDashboard = lazyWithChunkRetry(() => import('@/components/UnifiedDashboard'));
const CommunityCreationsPreview = lazyWithChunkRetry(() => import('@/components/community/CommunityCreationsPreview'));
const MyCharactersPage = lazyWithChunkRetry(() => import('@/components/MyCharactersPage'));
const MyCampaignsPage = lazyWithChunkRetry(() => import('@/components/MyCampaignsPage'));
const CampaignDashboard = lazyWithChunkRetry(() => import('@/components/CampaignDashboard'));
const LiveSessionWithSecondScreenPage = lazyWithChunkRetry(() => import('@/components/gm/LiveSessionWithSecondScreenPage'));
const PlayerDisplayPage = lazyWithChunkRetry(() => import('@/components/gm/PlayerDisplayPage'));
const TvCodeEntry = lazyWithChunkRetry(() => import('@/components/gm/TvCodeEntry'));
const SecondScreenRemotePage = lazyWithChunkRetry(() => import('@/components/gm/SecondScreenRemotePage'));
const PlayerCampaignPage = lazyWithChunkRetry(() => import('@/components/player/PlayerCampaignPage'));
const CombatPage = lazyWithChunkRetry(() => import('@/components/CombatPage'));
const AdminPage = lazyWithChunkRetry(() => import('@/components/AdminPage'));
const VerifiedAdminRoute = lazyWithChunkRetry(() => import('@/components/admin/VerifiedAdminRoute'));
const LandingPage = lazyWithChunkRetry(() => import('@/components/LandingPage'));
const CreditsPage = lazyWithChunkRetry(() => import('@/components/legal/CreditsPage'));
const AccountSettings = lazyWithChunkRetry(() => import('@/routes/AccountSettingsRoute'));
const HomebrewWorkshop = lazyWithChunkRetry(() => import('@/routes/HomebrewWorkshopRoute'));
const UploadsDashboard = lazyWithChunkRetry(() => import('@/components/UploadsDashboard'));
const CharacterImportPage = lazyWithChunkRetry(() => import('@/components/CharacterImportPage'));
const CharacterCreator = lazyWithChunkRetry(() => import('@/routes/CharacterCreatorRoute'));
const CharacterProfileEditor = lazyWithChunkRetry(() => import('@/components/CharacterProfileEditor'));
const CleanCharacterSheet = lazyWithChunkRetry(() => import('@/components/CleanCharacterSheet'));
// Preview only: reachable by URL, linked from nowhere, until it is ready.
const HexCharacterSheet = lazyWithChunkRetry(() => import('@/components/hex-sheet/HexCharacterSheet'));

// These tools are only visible after sign-in. Keeping them out of the shared
// startup bundle lets public/auth routes and the main workspace become usable
// before optional floating utilities are downloaded.
const RookGlobalAssistant = lazyWithChunkRetry(() => import('@/components/RookGlobalAssistant'));
const FloatingDiceRoller = lazyWithChunkRetry(() => import('@/components/FloatingDiceRoller'));
const GlobalFeedbackButton = lazyWithChunkRetry(() => import('@/components/GlobalFeedbackButton'));

function CampaignLiveRedirect() {
  const { campaignId } = useParams();
  return <Navigate to={`/gm-screen/${campaignId}`} replace />;
}

function CombatStateRedirect() {
  const location = useLocation();
  const campaignId = location.state?.campaignId;
  if (!campaignId) return <Navigate to="/home" replace />;
  if (location.state?.source === 'live-play') {
    try { localStorage.setItem(`gm.returnToLive.${campaignId}`, '1'); } catch {}
  }
  return <Navigate to={`/combat/${campaignId}`} state={location.state} replace />;
}

function CampaignDashboardRoute() {
  const { campaignId } = useParams();
  let returnToLive = false;
  try {
    returnToLive = localStorage.getItem(`gm.returnToLive.${campaignId}`) === '1';
    if (returnToLive) localStorage.removeItem(`gm.returnToLive.${campaignId}`);
  } catch {}
  if (returnToLive) return <Navigate to={`/gm-screen/${campaignId}`} replace />;
  return <AppShell><CampaignDashboard /></AppShell>;
}

function TvDisplayRoute() {
  const { tvCode } = useParams();
  return <PlayerDisplayPage tvCode={tvCode} />;
}

function ThemeRouter() {
  const location = useLocation();
  const { setTheme } = useTheme();

  useEffect(() => {
    const path = location.pathname;
    if (PUBLIC_BRAND_PATHS.has(path) || path.startsWith('/auth') || path === '/reset-password') setTheme(THEMES.LANDING);
    else if (path.startsWith('/gm-screen') || path.startsWith('/gm-second-screen') || path.startsWith('/combat') || path.includes('/live') || path.includes('/player-display') || path === '/tv' || path.startsWith('/tv/')) setTheme(THEMES.GM);
    else setTheme(THEMES.PLAYER);
  }, [location.pathname, setTheme]);

  return null;
}

export function AppRoutes() {
  const preview = isLocalPreview();
  const location = useLocation();
  const sessionRef = useRef(getAuthToken());
  const [isAuthenticated, setIsAuthenticated] = useState(Boolean(sessionRef.current));
  const [username, setUsername] = useState(() => preview ? PREVIEW_USER : sessionSubject(sessionRef.current) || getStoredAuthUsername());
  const [workspaceVersion, setWorkspaceVersion] = useState(0);
  const [replacedLocation, setReplacedLocation] = useState(null);
  const skipNextAuthProbeRef = useRef(false);
  const isPublicBrandRoute = PUBLIC_BRAND_PATHS.has(location.pathname) || location.pathname.startsWith('/auth') || location.pathname === '/reset-password';
  // The player display is shown to the whole table on a TV: no Rook, dice or
  // feedback buttons over the scene.
  const isPlayerDisplay = /\/player-display(?:\/|$)/.test(location.pathname) || /^\/tv(?:\/|$)/.test(location.pathname);

  const handleAuthLogin = useCallback((token, nextUsername) => {
    if (!preview) {
      setStoredAuthUsername(nextUsername || '');
    }
    skipNextAuthProbeRef.current = true;
    setAuthToken(token);
    setUsername(nextUsername || '');
    setIsAuthenticated(true);
  }, [preview]);

  const handleLogout = useCallback(() => {
    if (isLocalPreview()) { window.location.assign('/home'); return; }
    setAuthToken('');
    setUsername('');
    setIsAuthenticated(false);
  }, []);

  useEffect(() => {
    if (preview) return undefined;
    const syncSession = () => {
      const previous = sessionRef.current;
      const token = getAuthToken();
      const subject = sessionSubject(token);
      sessionRef.current = token;
      // A second sign-in can replace the account without going through a
      // signed-out render. Drop mounted drafts and the old route's state
      // before the new account can use it. Never key React with a raw token.
      if (previous && token && previous !== token && (!subject || subject !== sessionSubject(previous))) {
        setWorkspaceVersion(version => version + 1);
        // A projected display must never navigate to a private dashboard.
        // Remount it on its own route to recheck access for the new owner.
        if (!isPublicBrandRoute && !isPlayerDisplay) {
          setReplacedLocation(location.key);
        }
      }
      setIsAuthenticated(Boolean(token));
      setUsername(subject || getStoredAuthUsername());
    };
    window.addEventListener('rqk:auth-scope-changed', syncSession);
    window.addEventListener('storage', syncSession);
    return () => {
      window.removeEventListener('rqk:auth-scope-changed', syncSession);
      window.removeEventListener('storage', syncSession);
    };
  }, [isPlayerDisplay, isPublicBrandRoute, location.key, preview]);

  useEffect(() => {
    if (!isAuthenticated || preview) return;
    if (skipNextAuthProbeRef.current) {
      skipNextAuthProbeRef.current = false;
      return;
    }
    let active = true;
    const checkedToken = getAuthToken();
    apiClient.get('/auth/me').catch((error) => {
      // A sleeping/unavailable backend is not evidence of an expired session.
      // Ignore a late failure from an account that has since signed out/switched.
      if (active && error?.response?.status === 401 && getAuthToken() === checkedToken) handleLogout();
    });
    return () => { active = false; };
  }, [isAuthenticated, handleLogout, preview, workspaceVersion]);

  if (replacedLocation === location.key && isAuthenticated) return <Navigate to="/home" replace />;

  return (
    <React.Fragment key={isPublicBrandRoute || /^\/tv(?:\/|$)/.test(location.pathname) ? 'public' : workspaceVersion}>
      <ThemeRouter />
      {!preview && <ImpersonationBanner />}
      <GlobalActionFillEffects />
      <GlobalScrollRecovery />
      <Routes>
        <Route path="/" element={isAuthenticated ? <Navigate to="/home" replace /> : <LandingPage />} />
        <Route path="/keeper" element={<Navigate to={isAuthenticated ? '/home' : '/'} replace />} />
        <Route path="/forge" element={<Navigate to="/" replace />} />
        <Route path="/worlds" element={<Navigate to="/" replace />} />
        <Route path="/game" element={<Navigate to="/" replace />} />
        <Route path="/credits" element={<CreditsPage />} />
        <Route path="/auth" element={isAuthenticated ? <PostSignInRedirect /> : <AuthPage onLogin={handleAuthLogin} />} />
        {/* Recovery links are public even when this browser still has an older session. */}
        <Route path="/reset-password" element={<AuthPage onLogin={handleAuthLogin} onPasswordReset={handleLogout} />} />
        <Route path="/home" element={isAuthenticated ? <AppShell><UnifiedDashboard username={username} /></AppShell> : <SignInRedirect />} />
        <Route path="/community" element={isAuthenticated ? <AppShell><CommunityCreationsPreview /></AppShell> : <SignInRedirect />} />
        <Route path="/characters" element={isAuthenticated ? <AppShell><MyCharactersPage /></AppShell> : <SignInRedirect />} />
        <Route path="/player" element={<Navigate to="/campaigns" replace />} />
        <Route path="/campaigns" element={isAuthenticated ? <AppShell><MyCampaignsPage /></AppShell> : <SignInRedirect />} />
        <Route path="/campaign/:campaignId" element={isAuthenticated ? <CampaignDashboardRoute /> : <SignInRedirect />} />
        <Route path="/campaign/:campaignId/live" element={isAuthenticated ? <CampaignLiveRedirect /> : <SignInRedirect />} />
        <Route path="/gm-screen/:campaignId" element={isAuthenticated ? <LiveSessionWithSecondScreenPage /> : <SignInRedirect />} />
        <Route path="/gm-second-screen/:campaignId" element={isAuthenticated ? <SecondScreenRemotePage /> : <SignInRedirect />} />
        <Route path="/player-display/:campaignId" element={isAuthenticated ? <PlayerDisplayPage /> : <SignInRedirect />} />
        {/* TV link: any browser, no sign-in, read-only player display. */}
        <Route path="/tv" element={<TvCodeEntry />} />
        <Route path="/tv/:tvCode" element={<TvDisplayRoute />} />
        <Route path="/campaign/:campaignId/player-display" element={isAuthenticated ? <PlayerDisplayPage /> : <SignInRedirect />} />
        <Route path="/player/campaign/:campaignId" element={isAuthenticated ? <AppShell><PlayerCampaignPage /></AppShell> : <SignInRedirect />} />
        <Route path="/mobile/:campaignId" element={isAuthenticated ? <AppShell><PlayerCampaignPage /></AppShell> : <SignInRedirect />} />
        <Route path="/combat" element={isAuthenticated ? <CombatStateRedirect /> : <SignInRedirect />} />
        <Route path="/combat/:campaignId" element={isAuthenticated ? <CombatPage /> : <SignInRedirect />} />
        <Route path="/admin" element={isAuthenticated ? <VerifiedAdminRoute><AppShell><AdminPage /></AppShell></VerifiedAdminRoute> : <SignInRedirect />} />
        <Route path="/account" element={isAuthenticated ? <AppShell><AccountSettings username={username} onLogout={handleLogout} /></AppShell> : <SignInRedirect />} />
        <Route path="/homebrew" element={isAuthenticated ? <AppShell><HomebrewWorkshop /></AppShell> : <SignInRedirect />} />
        <Route path="/uploads" element={isAuthenticated ? <AppShell><UploadsDashboard /></AppShell> : <SignInRedirect />} />

        {/* One character creator. Legacy URLs remain redirects so old links and installed PWAs stay safe. */}
        <Route path="/characters/new" element={isAuthenticated ? <AppShell><CharacterCreator /></AppShell> : <SignInRedirect />} />
        <Route path="/characters/new/full" element={<Navigate to="/characters/new" replace />} />
        <Route path="/characters/new/basic" element={<Navigate to="/characters/new" replace />} />
        <Route path="/characters/new/premade" element={<Navigate to="/characters/new" replace />} />
        <Route path="/characters/new/kids" element={<Navigate to="/characters/new" replace />} />
        <Route path="/characters/new/matchmaker" element={<Navigate to="/characters/new" replace />} />
        <Route path="/characters/new/rook" element={<Navigate to="/characters/new" replace />} />
        <Route path="/characters/create" element={<Navigate to="/characters/new" replace />} />
        <Route path="/characters/create/full" element={<Navigate to="/characters/new" replace />} />
        <Route path="/characters/create/basic" element={<Navigate to="/characters/new" replace />} />
        <Route path="/characters/create/premade" element={<Navigate to="/characters/new" replace />} />
        <Route path="/characters/create/kids" element={<Navigate to="/characters/new" replace />} />
        <Route path="/characters/create/rook" element={<Navigate to="/characters/new" replace />} />

        <Route path="/characters/import" element={isAuthenticated ? <AppShell><CharacterImportPage /></AppShell> : <SignInRedirect />} />
        <Route path="/characters/:characterId/edit" element={isAuthenticated ? <AppShell><CharacterProfileEditor /></AppShell> : <SignInRedirect />} />
        {/* The hexagon sheet is the character sheet. The earlier sheet stays at /classic as a fallback. */}
        <Route path="/characters/:characterId/classic" element={isAuthenticated ? <CleanCharacterSheet /> : <SignInRedirect />} />
        <Route path="/characters/:characterId/hex" element={isAuthenticated ? <HexCharacterSheet /> : <SignInRedirect />} />
        <Route path="/characters/:characterId" element={isAuthenticated ? <HexCharacterSheet /> : <SignInRedirect />} />
        <Route path="*" element={<Navigate to={isAuthenticated ? '/home' : '/'} replace />} />
      </Routes>
      {isAuthenticated && !isPublicBrandRoute && !isPlayerDisplay && (
        <Suspense fallback={null}>
          {!preview && <RookGlobalAssistant />}
          <FloatingDiceRoller />
          {!preview && <GlobalFeedbackButton isAuthenticated={isAuthenticated} />}
        </Suspense>
      )}
    </React.Fragment>
  );
}

export default function App() {
  useEffect(() => installRollBurstPersistence(), []);

  return (
    <ThemeProvider>
      <BrowserRouter>
        <AppErrorBoundary>
          <GuildGlowDefs />
          <HexBackdrop />
          <Suspense fallback={<RouteLoadingScreen />}>
            <AppRoutes />
          </Suspense>
          <Toaster richColors position="top-center" />
        </AppErrorBoundary>
      </BrowserRouter>
    </ThemeProvider>
  );
}
