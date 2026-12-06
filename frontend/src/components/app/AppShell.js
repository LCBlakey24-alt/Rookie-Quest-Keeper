import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { isDetailRoute, isInnerRoute } from '@/components/app/detailRoutes';
import { requestDiceOpen } from '@/lib/diceOpenRequest';
import { BookOpen, Dices, Home, MessageSquare, MoreHorizontal, ShieldCheck, Settings, Sparkles, UploadCloud, UsersRound, Wand2, X, HelpCircle } from 'lucide-react';
import PageHelpTour from '@/components/onboarding/PageHelpTour';
import { getPageHelpTour } from '@/components/onboarding/pageHelpTours';
import apiClient from '@/lib/apiClient';
import HexBackButton from '@/components/guild-motif/HexBackButton';
import { getAuthToken, getStoredAuthUsername } from '@/lib/auth';
import { getOfflineCacheScope } from '@/offline/offlineApiCache';
import { BrandMiniLogo } from '@/components/ui/BrandLogo';
import { useDeviceLayout } from '@/layouts/deviceLayout';
import '@/styles/appShellRail.css';
import '@/styles/railFeedbackButtons.css';
import '@/styles/homeDashboardExperience.css';
import '@/styles/homeHubMobileNavPolish.css';
import '@/styles/adminFeedbackExperience.css';
import '@/styles/appShellExperiencePolish.css';
import '@/styles/keeperSimplifiedNavigation.css';
import '@/layouts/desktop/appShell.css';
import '@/layouts/tablet/appShell.css';
import '@/layouts/mobile/appShell.css';
import { isLocalPreview } from '@/preview/previewMode';
import PreviewWorkspaceControls from '@/preview/PreviewWorkspaceControls';
import LevelUpGrantWatcher from '@/components/level-up-grant/LevelUpGrantWatcher';
import '@/preview/previewWorkspace.css';
// Last on purpose: the phone navigation's single source of truth.
import '@/styles/mobileNavigation.css';
import '@/styles/appShellInnerRoutes.css';

const ADMIN_CACHE_TTL_MS = 5 * 60 * 1000;
// This is only a navigation hint; the backend authorises every admin request.
// Never persist admin claims by a display username, because account switching
// or two accounts with the same display name can reuse the wrong role.
const adminStatusBySession = new Map();
const adminChecksBySession = new Map();

function currentAdminScope() {
  const token = getAuthToken();
  if (!token) return null;
  // Token is used as an opaque in-memory key, never written to sessionStorage.
  // Include the username to handle changes in account scope during a session.
  return `${getStoredAuthUsername()}\u0000${token}`;
}

function readCachedAdminStatus(scope) {
  if (!scope) return null;
  const cached = adminStatusBySession.get(scope);
  if (!cached) return null;
  if (Date.now() - cached.checkedAt > ADMIN_CACHE_TTL_MS) {
    adminStatusBySession.delete(scope);
    return null;
  }
  return cached.isAdmin;
}

function loadAdminStatus(scope) {
  if (!scope) return Promise.resolve(false);
  const cached = readCachedAdminStatus(scope);
  if (cached !== null) return Promise.resolve(cached);
  const pending = adminChecksBySession.get(scope);
  if (pending) return pending;

  // Requests are deduplicated within the same signed-in session only.
  // A late request from a previous account cannot seed another user's cache.
  // The request interceptor checks this account identity before reading the
  // bearer token. An account switched in the same event loop cannot send its
  // admin check under the next account's credentials.
  const request = apiClient.get('/admin/check', { rqkExpectedAuthScope: getOfflineCacheScope() })
    .then((response) => {
      const isAdmin = Boolean(response.data?.is_admin);
      if (currentAdminScope() === scope) {
        adminStatusBySession.set(scope, { isAdmin, checkedAt: Date.now() });
      }
      return isAdmin;
    })
    .finally(() => {
      if (adminChecksBySession.get(scope) === request) adminChecksBySession.delete(scope);
    });
  adminChecksBySession.set(scope, request);
  return request;
}

const mainNavItems = [
  { label: 'Home', to: '/home', icon: Home, matches: ['/home'], mobilePrimary: true },
  { label: 'Characters', to: '/characters', icon: UsersRound, matches: ['/characters'], mobilePrimary: true },
  { label: 'Campaigns', to: '/campaigns', icon: BookOpen, matches: ['/campaigns', '/campaign', '/player/campaign'], mobilePrimary: true },
  { label: 'Homebrew', to: '/homebrew', icon: Wand2, matches: ['/homebrew'], mobilePrimary: true },
  { label: 'Community Creations', mobileLabel: 'Community', to: '/community', icon: Sparkles, matches: ['/community'], mobilePrimary: true },
];
// Legacy upload and account routes remain accessible without appearing as
// primary destinations; imports belong inside their relevant sections.
const utilityNavItems = [
  { label: 'Account settings', to: '/account', icon: Settings, matches: ['/account'], mobilePrimary: false },
  { label: 'Legacy uploads', to: '/uploads', icon: UploadCloud, matches: ['/uploads'], mobilePrimary: false },
];

const adminNavItem = { label: 'Admin', to: '/admin', icon: ShieldCheck, matches: ['/admin'], mobilePrimary: false };

function isActive(pathname, item) {
  return item.matches.some((match) => pathname === match || pathname.startsWith(`${match}/`));
}

function sectionLabel(pathname) {
  const item = [...mainNavItems, ...utilityNavItems, adminNavItem].find((candidate) => isActive(pathname, candidate));
  return item?.label || 'Workspace';
}

function RailLink({ item, pathname, className = '', onClick, compact = false }) {
  const Icon = item.icon;
  const active = isActive(pathname, item);
  const classes = [
    'rqk-app-rail-link',
    active ? 'is-active' : '',
    item.mobilePrimary === false ? 'rqk-app-rail-link--mobile-secondary' : '',
    className,
  ].filter(Boolean).join(' ');

  return (
    <Link
      to={item.to}
      className={classes}
      aria-label={item.label}
      title={item.label}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
    >
      {/* The phone tab bar's current-tab line; hidden on every other layout. */}
      <i className="rqk-app-rail-indicator" aria-hidden="true" />
      <Icon size={20} aria-hidden="true" />
      <span>{compact && item.mobileLabel ? item.mobileLabel : item.label}</span>
    </Link>
  );
}

function openFeedback() {
  window.dispatchEvent(new Event('rook-feedback-open'));
}

function openRook() {
  window.dispatchEvent(new Event('rook-assistant-open'));
}

function openDice() {
  requestDiceOpen();
}

function MobileMorePanel({ items, pathname, onClose, onFeedback, onRook, onDice }) {
  const panelRef = useRef(null);
  // Opening the panel moves focus into it, so keyboard and screen-reader
  // users land on the first tool rather than behind the sheet.
  useEffect(() => {
    panelRef.current?.querySelector('.rqk-app-mobile-more-item')?.focus();
  }, []);

  const keepFocusInPanel = (event) => {
    if (event.key !== 'Tab') return;
    const controls = [...panelRef.current.querySelectorAll('button:not([disabled]), a[href]')];
    if (!controls.length) return;
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <>
    {/* Tapping anywhere outside the panel closes it. A plain element, not a
      * button: keyboard users close with Escape or the close button, and the
      * app-wide button theme would otherwise paint it solid. */}
    <div className="rqk-app-mobile-more-backdrop" aria-hidden="true" onClick={() => onClose()} data-testid="mobile-more-backdrop" />
    <div ref={panelRef} id="rqk-app-mobile-more-panel" className="rqk-app-mobile-more-panel" role="dialog" aria-modal="true" aria-label="More app tools" onKeyDown={keepFocusInPanel}>
      <div className="rqk-app-mobile-more-heading">
        <div>
          <strong>More tools</strong>
          <span>Extra pages and tools for your workspace.</span>
        </div>
        <button type="button" className="rqk-app-mobile-more-close" onClick={() => onClose()} aria-label="Close more tools">
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <div className="rqk-app-mobile-more-grid">
        {items.map((item) => {
          const Icon = item.icon;
          if (item.kind === 'rook') {
            return (
              <button key={item.label} type="button" className="rqk-app-mobile-more-item rqk-app-mobile-more-item--rook" onClick={onRook}>
                <Icon size={18} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          }

          if (item.kind === 'dice') {
            return (
              <button key={item.label} type="button" className="rqk-app-mobile-more-item" onClick={onDice}>
                <Icon size={18} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          }

          if (item.kind === 'feedback') {
            return (
              <button key={item.label} type="button" className="rqk-app-mobile-more-item" onClick={onFeedback}>
                <Icon size={18} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          }

          const active = isActive(pathname, item);
          return (
            <Link
              key={item.label}
              to={item.to}
              className={active ? 'rqk-app-mobile-more-item is-active' : 'rqk-app-mobile-more-item'}
              onClick={() => onClose(false)}
              aria-current={active ? 'page' : undefined}
            >
              <Icon size={18} aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </div>
    </div>
    </>
  );
}

export default function AppShell({ children }) {
  const location = useLocation();
  const deviceLayout = useDeviceLayout();
  const isMobile = deviceLayout === 'mobile';
  const [isAdmin, setIsAdmin] = useState(() => readCachedAdminStatus(currentAdminScope()) ?? false);
  const availableNavItems = isAdmin ? [...mainNavItems, adminNavItem] : mainNavItems;
  const visibleNavItems = isMobile
    ? availableNavItems.filter((item) => item.mobilePrimary)
    : availableNavItems;
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const moreTriggerRef = useRef(null);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const helpTriggerRef = useRef(null);
  const helpTour = useMemo(() => getPageHelpTour(location.pathname), [location.pathname]);
  const closeHelp = useCallback(() => {
    setIsHelpOpen(false);
    helpTriggerRef.current?.focus();
  }, []);

  const closeMore = useCallback((restoreFocus = true) => {
    setIsMoreOpen(false);
    if (restoreFocus) moreTriggerRef.current?.focus();
  }, []);

  useEffect(() => {
    let active = true;
    let requestVersion = 0;

    const refreshForCurrentAccount = () => {
      const scope = currentAdminScope();
      const version = ++requestVersion;
      // Immediately remove the previous account's admin navigation while the
      // newly selected account's status is being checked.
      setIsAdmin(readCachedAdminStatus(scope) ?? false);
      if (!scope) return;

      loadAdminStatus(scope)
        .then((nextIsAdmin) => {
          if (active && requestVersion === version && currentAdminScope() === scope) {
            setIsAdmin(nextIsAdmin);
          }
        })
        .catch(() => {
          // Network failures do not grant admin navigation and do not cache a
          // denial. A later mount or account change can retry the check.
          if (active && requestVersion === version && currentAdminScope() === scope) {
            setIsAdmin(false);
          }
        });
    };

    refreshForCurrentAccount();
    window.addEventListener('rqk:auth-scope-changed', refreshForCurrentAccount);
    window.addEventListener('storage', refreshForCurrentAccount);

    return () => {
      active = false;
      requestVersion += 1;
      window.removeEventListener('rqk:auth-scope-changed', refreshForCurrentAccount);
      window.removeEventListener('storage', refreshForCurrentAccount);
    };
  }, []);

  useEffect(() => {
    setIsMoreOpen(false);
    setIsHelpOpen(false);
  }, [location.pathname, deviceLayout]);

  useEffect(() => {
    if (!isMoreOpen) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') closeMore();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMoreOpen, closeMore]);

  const mobileMoreItems = useMemo(() => {
    return [
      { label: 'Ask Rook', icon: Sparkles, kind: 'rook' },
      { label: 'Dice roller', icon: Dices, kind: 'dice' },
      ...utilityNavItems,
      ...availableNavItems.filter((item) => item.mobilePrimary === false),
      { label: 'Feedback', icon: MessageSquare, kind: 'feedback' },
    ];
  }, [availableNavItems]);
  const mobileMoreCurrentSection = mobileMoreItems.find((item) => item.to && isActive(location.pathname, item));

  const handleRook = () => {
    setIsMoreOpen(false);
    openRook();
  };

  const handleDice = () => {
    setIsMoreOpen(false);
    openDice();
  };

  const handleFeedback = () => {
    setIsMoreOpen(false);
    openFeedback();
  };

  // Inner sections retain a hexagon back button; the five-tab phone dock stays visible.
  const innerRoute = isInnerRoute(location.pathname);

  return (
    <div
      className="rqk-app-shell"
      data-rq-layout-shell="app"
      data-rq-device={deviceLayout}
      data-rq-focus={isDetailRoute(location.pathname) ? 'detail' : undefined}
      data-rq-inner={innerRoute ? 'true' : undefined}
    >
      <aside className="rqk-app-rail" aria-label="App navigation">
        {!isMobile && <Link to="/home" className="rqk-app-rail-brand" aria-label="Rookie Quest Keeper dashboard">
          <span className="rqk-app-rail-brand-mark" aria-hidden="true">
            <BrandMiniLogo size={48} alt="" />
          </span>
          <span className="rqk-app-rail-brand-copy">
            <small>Keeper Hub</small>
          </span>
        </Link>}

        <nav className="rqk-app-rail-nav" aria-label="Main app sections">
          {!isMobile && <p className="rqk-app-rail-section-label">Workspace</p>}
          {visibleNavItems.map((item) => (
            <RailLink key={item.label} item={item} pathname={location.pathname} compact={isMobile} />
          ))}
        </nav>

        <div className="rqk-app-rail-bottom">
          {!isMobile && <>
            <p className="rqk-app-rail-section-label">Support</p>
            <button
              type="button"
              className="rqk-app-rail-link rqk-app-rail-dice rqk-app-rail-support-link"
              onClick={openDice}
              aria-label="Open dice roller"
              title="Open dice roller"
            >
              <Dices size={20} aria-hidden="true" />
              <span>Dice roller</span>
            </button>
            <button type="button" className="rqk-app-rail-link rqk-app-rail-rook rqk-app-rail-support-link" onClick={openRook} aria-label="Ask Rook" title="Ask Rook">
              <Sparkles size={20} aria-hidden="true" />
              <span>Ask Rook</span>
            </button>
            <button type="button" className="rqk-app-rail-link rqk-app-rail-feedback rqk-app-rail-support-link" onClick={openFeedback} aria-label="Feedback" title="Feedback">
              <MessageSquare size={20} aria-hidden="true" />
              <span>Feedback</span>
            </button>
            <button
              ref={helpTriggerRef}
              type="button"
              className="rqk-app-rail-link rqk-app-rail-help rqk-app-rail-support-link"
              onClick={() => setIsHelpOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={isHelpOpen}
              aria-label={`Help: how ${helpTour.title} works`}
              title="Help"
              data-testid="page-help-button"
            >
              <HelpCircle size={20} aria-hidden="true" />
              <span>Help</span>
            </button>

          </>}


        </div>

        {isMobile && isMoreOpen && !innerRoute && (
          <MobileMorePanel
            items={mobileMoreItems}
            pathname={location.pathname}
            onClose={closeMore}
            onRook={handleRook}
            onDice={handleDice}
            onFeedback={handleFeedback}
          />
        )}
      </aside>

      {/* Inner-page More stays outside the rail for consistent overlay stacking. */}
      {isMobile && isMoreOpen && innerRoute && (
        <MobileMorePanel
          items={mobileMoreItems}
          pathname={location.pathname}
          onClose={closeMore}
          onRook={handleRook}
          onDice={handleDice}
          onFeedback={handleFeedback}
        />
      )}

      <div className="rqk-app-workspace">
        <header className="rqk-app-topbar" aria-label="Workspace controls">
          {isLocalPreview() ? <PreviewWorkspaceControls /> : <div className="rqk-app-topbar-title">
            {isMobile && (innerRoute ? (
              <HexBackButton className="rqk-app-topbar-back" />
            ) : (
              <Link to="/home" className="rqk-app-topbar-brand" aria-label="Rookie Quest Keeper home">
                <BrandMiniLogo size={28} alt="" />
              </Link>
            ))}
            <span>Rookie Quest Keeper</span>
            <strong>{sectionLabel(location.pathname)}</strong>
          </div>}
          {isMobile && <button
            ref={helpTriggerRef}
            type="button"
            className="rqk-app-topbar-help"
            style={{ marginLeft: 'auto' }}
            onClick={() => { setIsMoreOpen(false); setIsHelpOpen(true); }}
            aria-haspopup="dialog"
            aria-expanded={isHelpOpen}
            aria-label={`Help: how ${helpTour.title} works`}
            title="Help"
            data-testid="page-help-button"
          >
            <HelpCircle size={20} aria-hidden="true" />
          </button>}
          {!isMobile && <Link to="/account" aria-label="Account settings" title="Account settings" className="rqk-app-topbar-settings" style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", justifyContent: "center", minWidth: 44, minHeight: 44, color: "#cddce8" }}><Settings size={20} aria-hidden="true" /></Link>}
          {isMobile && (
            <button ref={moreTriggerRef} type="button" className="rqk-app-topbar-tools-toggle"
              aria-label={mobileMoreCurrentSection ? `Open more tools, current section ${mobileMoreCurrentSection.label}` : "Open more tools"} aria-expanded={isMoreOpen}
              aria-controls="rqk-app-mobile-more-panel"
              onClick={() => setIsMoreOpen((open) => !open)}>
              <MoreHorizontal size={20} aria-hidden="true" />
            </button>
          )}
        </header>

        <div className="rqk-app-shell-content">
          {children}
        </div>
      </div>
      {/* GM-granted level ups: plays "Levelled up!" once per grant. */}
      <LevelUpGrantWatcher />
      <PageHelpTour open={isHelpOpen} title={helpTour.title} steps={helpTour.steps} onClose={closeHelp} />
    </div>
  );
}
