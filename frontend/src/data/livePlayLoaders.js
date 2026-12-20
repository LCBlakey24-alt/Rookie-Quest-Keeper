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
  if (liveSession?.owner !== owner) liveSession = { owner, extras: new Map(), latest: new Map(), refused: new Set() };
  return liveSession;
}

function failedLiveSession(error = new Error('Sign-in changed during Live Play loading.')) {
  const sections = Object.fromEntries(
    ['campaign', 'players', 'scenarios', 'calendar', 'notes'].map(key => [key, { ok: false, error }])
  );
  return { sections, errors: collectErrors(sections) };
}

async function readSection(apiClient, url, config) {
  try {
    const response = await (config ? apiClient.get(url, config) : apiClient.get(url));
    if (response?.status !== undefined && response.status !== 200) return { ok: false, error: { response } };
    return { ok: true, data: response?.data, offline: response?.rqkOffline === true };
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

const isObject = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const isList = value => Array.isArray(value) && value.every(isObject);
function validParty(value) {
  return isList(value) && value.every(player => {
    const id = player.character_id || player.characterId || player.id;
    return typeof id === 'string' && id.trim().length > 0;
  });
}
const denied = error => error?.rqkAuthScopeChanged || [401, 403, 404].includes(error?.response?.status);
const unavailable = () => ({ ok: false, error: new Error('Incomplete Live Play response.') });

function sectionsFromLiveBootstrap(payload) {
  const section = (data, valid) => valid ? { ok: true, data } : unavailable();
  return {
    campaign: { ok: true, data: payload.campaign },
    players: section(payload.players, validParty(payload.players)),
    scenarios: section(payload.scenarios, isList(payload.scenarios)),
    calendar: section(payload.calendar, payload.calendar === null || isObject(payload.calendar)),
    notes: section(payload.notes, isList(payload.notes)),
  };
}

// Access is enforced on the server. Refuse mixed or misrouted replies before
// mounting any GM tool, including widgets which consume data from memory.
function matchesCampaign(payload, campaignId, owner) {
  const campaign = payload?.campaign;
  if (!campaignId || campaign?.id !== campaignId) return false;
  if (owner && campaign.dm_user_id && campaign.dm_user_id !== owner) return false;
  const belongs = row => row?.campaign_id == null || row.campaign_id === campaignId;
  return belongs(payload.calendar) && belongs(payload.display_state) &&
    ['players', 'scenarios', 'notes', 'maps', 'npcs', 'story_arcs'].every(key =>
      !Array.isArray(payload[key]) || payload[key].every(belongs));
}

// Once the server refuses this GM, a connection failure must not reopen an
// older offline copy. Retain the pack itself and unlock on a fresh owner read.
function liveAccess(session, campaignId) {
  const key = 'rqk.live.denied.' + JSON.stringify([session.owner, campaignId]);
  return {
    blocked() {
      if (session.refused.has(campaignId)) return true;
      try { return Boolean(session.owner && localStorage.getItem(key) === '1'); }
      catch { return false; }
    },
    setBlocked(blocked) {
      if (blocked) session.refused.add(campaignId);
      else session.refused.delete(campaignId);
      if (!session.owner) return;
      try {
        if (blocked) localStorage.setItem(key, '1');
        else localStorage.removeItem(key);
      } catch { /* Use the in-memory decision if device storage is unavailable. */ }
    },
  };
}

function storeLiveBootstrapExtras(session, campaignId, payload) {
  if (!session.owner) return;
  session.extras.set(campaignId, {
    storyArcs: isList(payload.story_arcs) ? payload.story_arcs : null,
    maps: isList(payload.maps) ? payload.maps : null,
    npcs: isList(payload.npcs) ? payload.npcs : null,
    displayState: isObject(payload.display_state) ? payload.display_state : null,
  });
}

export function getLiveBootstrapExtras(campaignId) {
  return currentSession().extras.get(String(campaignId || '')) || null;
}

export async function loadLiveSessionSections(apiClient, campaignId) {
  const session = currentSession();
  const request = {};
  session.latest.set(campaignId, request);
  const current = () => currentSession() === session && session.latest.get(campaignId) === request;
  const access = liveAccess(session, campaignId);
  const refuse = error => {
    session.extras.delete(campaignId);
    access.setBlocked(true);
    return { ...failedLiveSession(error), accessDenied: true };
  };
  const config = session.owner ? { rqkExpectedAuthScope: 'user:' + session.owner.toLowerCase() } : {};
  const base = '/campaigns/' + encodeURIComponent(campaignId);
  const bootstrap = await readSection(apiClient, base + '/live-bootstrap', config);
  if (!current()) return failedLiveSession();
  session.extras.delete(campaignId);
  const confirmed = (payload, campaignOffline, fallback) => {
    if (!matchesCampaign(payload, campaignId, session.owner)) {
      return failedLiveSession(new Error('Could not confirm the selected campaign.'));
    }
    if (campaignOffline && access.blocked()) return refuse();
    if (!campaignOffline) access.setBlocked(false);

    const sections = sectionsFromLiveBootstrap(payload);
    if (fallback) {
      for (const [key, section] of Object.entries(fallback)) {
        if (!section.ok) sections[key] = section;
      }
    } else {
      storeLiveBootstrapExtras(session, campaignId, payload);
    }
    const offline = fallback ? Object.values(fallback).some(item => item.offline) : campaignOffline;
    return { sections, errors: collectErrors(sections), offline };
  };
  if (bootstrap.ok) return confirmed(bootstrap.data, bootstrap.offline);
  // A campaign refusal cannot be retried through older endpoints.
  if (denied(bootstrap.error)) return refuse(bootstrap.error);

  // /players alone omits the linked sheets returned by the bootstrap.
  const reads = await Promise.all(['', '/live-party', '/combat-scenarios', '/calendar', '/ingame-notes']
    .map(path => readSection(apiClient, base + path, config)));
  if (!current()) return failedLiveSession();
  const [campaign, players, scenarios, calendar, notes] = reads;
  const rejection = reads.find(item => item.error?.rqkAuthScopeChanged || [401, 403].includes(item.error?.response?.status));
  if (rejection || denied(campaign.error)) return refuse(rejection?.error || campaign.error);
  if (!campaign.ok) return failedLiveSession(campaign.error);

  const sections = { campaign, players, scenarios, calendar, notes };
  const payload = Object.fromEntries(Object.entries(sections).map(([key, section]) => [key, section.data]));
  return confirmed(payload, campaign.offline, sections);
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
