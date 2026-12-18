import { AUTH_TOKEN_KEY, getAuthToken, sessionSubject } from '@/lib/auth';

const SECTION_LABELS = {
  campaign: 'campaign',
  players: 'party',
  scenarios: 'encounters',
  calendar: 'calendar',
  notes: 'notes',
  npcs: 'NPCs',
  liveState: 'travelling NPC state',
};

// Keep the widget seeds only for this sign-in. A new Map also isolates late
// responses if the same person signs out and back in while a read is pending.
let liveSession;
function resetLiveSession() {
  liveSession = null;
}

if (typeof window !== 'undefined') {
  window.addEventListener('rqk:auth-scope-changed', resetLiveSession);
  window.addEventListener('storage', event => {
    if (event.key === AUTH_TOKEN_KEY || event.key === null) resetLiveSession();
  });
}

function currentSession() {
  const owner = sessionSubject(getAuthToken());
  if (liveSession?.owner !== owner) liveSession = { owner, extras: new Map() };
  return liveSession;
}

function failedLiveSession(error = new Error('Sign-in changed during Live Play loading.')) {
  const sections = Object.fromEntries(
    ['campaign', 'players', 'scenarios', 'calendar', 'notes'].map(key => [key, { ok: false, error }])
  );
  return { sections, errors: collectErrors(sections) };
}

async function readSection(apiClient, url) {
  try {
    const response = await apiClient.get(url);
    return { ok: true, data: response?.data };
  } catch (error) {
    return { ok: false, error };
  }
}

function collectErrors(sections) {
  return Object.entries(sections)
    .filter(([, result]) => !result?.ok)
    .map(([key, result]) => ({
      key,
      label: SECTION_LABELS[key] || key,
      error: result?.error,
    }));
}

function sectionsFromLiveBootstrap(payload = {}) {
  return {
    campaign: { ok: true, data: payload.campaign || null },
    players: { ok: true, data: Array.isArray(payload.players) ? payload.players : [] },
    scenarios: { ok: true, data: Array.isArray(payload.scenarios) ? payload.scenarios : [] },
    calendar: { ok: true, data: payload.calendar || null },
    notes: { ok: true, data: Array.isArray(payload.notes) ? payload.notes : [] },
  };
}

function storeLiveBootstrapExtras(session, campaignId, payload = {}) {
  if (!session.owner) return;
  session.extras.set(String(campaignId || ''), {
    storyArcs: Array.isArray(payload.story_arcs) ? payload.story_arcs : null,
    maps: Array.isArray(payload.maps) ? payload.maps : null,
    npcs: Array.isArray(payload.npcs) ? payload.npcs : null,
    displayState: payload.display_state || null,
  });
}

export function getLiveBootstrapExtras(campaignId) {
  return currentSession().extras.get(String(campaignId || '')) || null;
}

export async function loadLiveSessionSections(apiClient, campaignId) {
  const session = currentSession();
  // Modern path: one ownership-checked request carries the exact sections the
  // Live Play shell and its always-on widgets need. The widget payload is held
  // in module memory until those children mount a moment later, avoiding prop
  // plumbing through the large Live Play shell.
  try {
    const bootstrap = await apiClient.get(`/campaigns/${campaignId}/live-bootstrap`);
    if (currentSession() !== session) return failedLiveSession();
    const payload = bootstrap?.data || {};
    const sections = sectionsFromLiveBootstrap(payload);
    storeLiveBootstrapExtras(session, campaignId, payload);
    return { sections, errors: [] };
  } catch (error) {
    if (currentSession() !== session) return failedLiveSession();
    session.extras.delete(String(campaignId || ''));
    // The ownership check deliberately uses 404 for inaccessible campaigns.
    if (error?.rqkAuthScopeChanged || [401, 403, 404].includes(error?.response?.status)) {
      return failedLiveSession(error);
    }
  }

  const [campaign, players, scenarios, calendar, notes] = await Promise.all([
    readSection(apiClient, `/campaigns/${campaignId}`),
    readSection(apiClient, `/campaigns/${campaignId}/players`),
    readSection(apiClient, `/campaigns/${campaignId}/combat-scenarios`),
    readSection(apiClient, `/campaigns/${campaignId}/calendar`),
    readSection(apiClient, `/campaigns/${campaignId}/ingame-notes`),
  ]);

  if (currentSession() !== session) return failedLiveSession();
  const sections = { campaign, players, scenarios, calendar, notes };
  return { sections, errors: collectErrors(sections) };
}

async function readPartyWithFallback(apiClient, campaignId) {
  const liveParty = await readSection(apiClient, `/campaigns/${campaignId}/live-party`);
  if (liveParty.ok) return { ...liveParty, source: 'live-party' };

  const legacyParty = await readSection(apiClient, `/campaigns/${campaignId}/players`);
  if (legacyParty.ok) return { ...legacyParty, source: 'players-fallback' };

  return {
    ok: false,
    source: 'unavailable',
    error: legacyParty.error || liveParty.error,
    primaryError: liveParty.error,
  };
}

export async function loadEncounterReviewSections(apiClient, campaignId) {
  const [campaign, scenarios, players, npcs, liveState] = await Promise.all([
    readSection(apiClient, `/campaigns/${campaignId}`),
    readSection(apiClient, `/campaigns/${campaignId}/combat-scenarios`),
    readPartyWithFallback(apiClient, campaignId),
    readSection(apiClient, `/campaigns/${campaignId}/npcs`),
    readSection(apiClient, `/campaigns/${campaignId}/live-state`),
  ]);

  const sections = { campaign, scenarios, players, npcs, liveState };
  return { sections, errors: collectErrors(sections) };
}

export function describeLiveLoadErrors(errors = []) {
  const labels = [...new Set(errors.map(item => item?.label).filter(Boolean))];
  if (!labels.length) return '';
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(', ')}, and ${labels[labels.length - 1]}`;
}
