import { ANALYTICS_KEY, analyticsKey, getAnalyticsConsent, setAnalyticsConsent, startVerifiedAnalytics } from './analyticsConsent';

import { setAuthToken } from '@/lib/auth';

const tokenFor = (id, fields = {}) => {
  const claims = { sub: 'Fixture', account_id: id, exp: Math.floor(Date.now() / 1000) + 300, ...fields };
  return 'test.' + btoa(JSON.stringify(claims)) + '.fixture';
};

const profile = { status: 200, data: { username: 'Fixture' } };
const token = tokenFor('first');

describe('Optional account analytics on a shared browser', () => {
  beforeEach(() => {
    localStorage.clear();
    setAuthToken(token);
    window.history.replaceState({}, '', '/home');
    window.rqkStartAnalytics = jest.fn();
    window.posthog = {
      stopSessionRecording: jest.fn(),
      opt_out_capturing: jest.fn(),
      reset: jest.fn(),
    };
  });
  afterEach(() => {
    delete window.posthog;
    delete window.rqkStartAnalytics;
    localStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  test('tracking is off by default', () => {
    expect(getAnalyticsConsent()).toBe('');
  });

  test('analytics opt-in never enables replay or automatic page and form capture', () => {
    const html = require('fs').readFileSync(require('path').resolve(__dirname, '../../public/index.html'), 'utf8');
    const gate = html.indexOf("!eligible()) return;");
    expect(gate).toBeGreaterThan(-1);
    expect(html.indexOf('posthog.init(')).toBeGreaterThan(gate);
    expect(html).toMatch(/disable_session_recording:\s*true/);
    expect(html).toMatch(/autocapture:\s*false/);
    expect(html).toMatch(/capture_pageview:\s*false/);
    expect(html).toMatch(/capture_pageleave:\s*false/);
  });

  test.each(['/auth', '/reset-password', '/account', '/admin', '/tv/room', '/home?token=fixture', '/#token=fixture',
    '/home#invite', '/campaign/fixture', '/characters', '/gm-screen/one/player-display'])(
    'only a clean home address is eligible %#', path => {
      setAnalyticsConsent('granted');
      window.history.replaceState({}, '', path);
      startVerifiedAnalytics(profile, token);
      expect(window.rqkStartAnalytics).not.toHaveBeenCalled();
    });

  test('legacy choices, a recycled username and an older response cannot grant permission', () => {
    localStorage.setItem(ANALYTICS_KEY, 'granted');
    startVerifiedAnalytics(profile, token);
    expect(window.rqkStartAnalytics).not.toHaveBeenCalled();
    expect(getAnalyticsConsent()).toBe('');
    const firstKey = analyticsKey();
    expect(setAnalyticsConsent('granted')).toBe(true);
    expect(localStorage.getItem(ANALYTICS_KEY)).toBeNull();
    const second = tokenFor('second');
    setAuthToken(second);
    expect(analyticsKey()).not.toBe(firstKey);
    expect(setAnalyticsConsent('granted', firstKey)).toBe(false);
    expect(getAnalyticsConsent()).toBe('');
    startVerifiedAnalytics(profile, second);
    setAnalyticsConsent('granted');
    startVerifiedAnalytics(profile, token);
    expect(window.rqkStartAnalytics).not.toHaveBeenCalled();
    setAnalyticsConsent('');
    expect(localStorage.getItem(firstKey)).toBe('granted');
  });

  test.each([tokenFor(null), tokenFor('minor', { typ: 'child' }), tokenFor('other', { typ: 'unknown' }),
    tokenFor('expired', { exp: 1 }), tokenFor('unknown', { exp: null }), ''])(
    'restricted or unverifiable session cannot opt in %#', unavailable => {
      setAuthToken(unavailable);
      expect(setAnalyticsConsent('granted')).toBe(false);
      startVerifiedAnalytics(profile, unavailable);
      expect(window.rqkStartAnalytics).not.toHaveBeenCalled();
    });

  test('requires a confirmed profile and rechecks route, consent and session before sending', () => {
    setAnalyticsConsent('granted');
    startVerifiedAnalytics({ status: 503, data: profile.data }, token);
    startVerifiedAnalytics({ status: 200, data: { username: 'Other' } }, token);
    expect(window.rqkStartAnalytics).not.toHaveBeenCalled();
    startVerifiedAnalytics(profile, token);
    const eligible = window.rqkStartAnalytics.mock.calls[0][0];
    expect(eligible()).toBe(true);
    window.history.replaceState({}, '', '/account');
    expect(eligible()).toBe(false);
    window.history.replaceState({}, '', '/home');
    setAnalyticsConsent('');
    expect(eligible()).toBe(false);
    setAnalyticsConsent('granted');
    setAuthToken(tokenFor('replacement'));
    expect(eligible()).toBe(false);
  });

  test('revocation stops an already-running analytics SDK immediately', () => {
    localStorage.setItem(ANALYTICS_KEY, 'granted');
    const observer = jest.fn();
    window.addEventListener('rqk:analytics-consent-changed', observer);
    setAnalyticsConsent('');
    expect(window.posthog.stopSessionRecording).toHaveBeenCalledTimes(1);
    expect(window.posthog.opt_out_capturing).toHaveBeenCalledTimes(1);
    expect(window.posthog.reset).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(ANALYTICS_KEY)).toBeNull();
    expect(observer).toHaveBeenCalled();
    window.removeEventListener('rqk:analytics-consent-changed', observer);
  });

  test('granting permission stores only the affirmative choice', () => {
    setAnalyticsConsent('granted');
    expect(getAnalyticsConsent()).toBe('granted');
    expect(window.posthog.opt_out_capturing).not.toHaveBeenCalled();
  });

  test('revocation remains safe when the PostHog SDK is not installed', () => {
    delete window.posthog;
    expect(() => setAnalyticsConsent('')).not.toThrow();
    expect(getAnalyticsConsent()).toBe('');
  });
});
