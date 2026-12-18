export const ANALYTICS_KEY = 'rqk.analyticsConsent';

export function getAnalyticsConsent() {
  try { return localStorage.getItem(ANALYTICS_KEY) || ''; } catch { return ''; }
}

export function stopAnalytics() {
  try { window.posthog?.stopSessionRecording?.(); } catch {}
  try { window.posthog?.opt_out_capturing?.(); } catch {}
  try { window.posthog?.reset?.(); } catch {}
}

export function setAnalyticsConsent(value) {
  const granted = value === 'granted';
  if (!granted) stopAnalytics();
  try {
    if (granted) localStorage.setItem(ANALYTICS_KEY, 'granted');
    else localStorage.removeItem(ANALYTICS_KEY);
    if ((localStorage.getItem(ANALYTICS_KEY) === 'granted') !== granted) return false;
  } catch { return false; }
  try { window.dispatchEvent(new CustomEvent('rqk:analytics-consent-changed')); } catch {}
  return true;
}
