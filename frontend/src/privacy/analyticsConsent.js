import { adultPreferenceId, getAuthToken, sessionSubject } from '@/lib/auth';

export const ANALYTICS_KEY = 'rqk.analyticsConsent';

export function analyticsKey() {
  const account = adultPreferenceId(getAuthToken());
  return account ? ANALYTICS_KEY + ':account:' + encodeURIComponent(account) : '';
}

export function getAnalyticsConsent() {
  const key = analyticsKey();
  try { return key && localStorage.getItem(key) === 'granted' ? 'granted' : ''; } catch { return ''; }
}

function dashboardOnly() {
  const { pathname, search, hash } = window.location;
  return pathname === '/home' && !search && !hash;
}

// Reuse the existing server-verified profile check. No analytics bootstrap
// for unsigned visitors, a failed check, or a delayed reply after a switch.
export function startVerifiedAnalytics(reply, checkedToken) {
  if (!dashboardOnly() || reply?.status !== 200 || reply.data?.username !== sessionSubject(checkedToken)) return;
  const eligible = () => checkedToken === getAuthToken() && dashboardOnly() && getAnalyticsConsent() === 'granted';
  if (eligible()) window.rqkStartAnalytics?.(eligible);
}

export function stopAnalytics() {
  try { window.posthog?.stopSessionRecording?.(); } catch {}
  try { window.posthog?.opt_out_capturing?.(); } catch {}
  try { window.posthog?.reset?.(); } catch {}
}

export function setAnalyticsConsent(value, expectedKey = analyticsKey()) {
  const key = analyticsKey();
  const granted = value === 'granted';
  if (key !== expectedKey || (granted && !key)) return false;
  if (!granted) stopAnalytics();
  try {
    // A device-wide grant cannot establish who made the choice.
    localStorage.removeItem(ANALYTICS_KEY);
    if (granted) localStorage.setItem(key, 'granted');
    else if (key) localStorage.removeItem(key);
    if ((getAnalyticsConsent() === 'granted') !== granted) return false;
  } catch { return false; }
  try { window.dispatchEvent(new CustomEvent('rqk:analytics-consent-changed')); } catch {}
  return true;
}
