import { ANALYTICS_KEY, getAnalyticsConsent, setAnalyticsConsent } from './analyticsConsent';

describe('Global privacy: optional analytics', () => {
  beforeEach(() => {
    localStorage.clear();
    window.posthog = {
      stopSessionRecording: jest.fn(),
      opt_out_capturing: jest.fn(),
      reset: jest.fn(),
    };
  });
  afterEach(() => { delete window.posthog; });

  test('tracking is off by default', () => {
    expect(getAnalyticsConsent()).toBe('');
  });

  test('analytics opt-in never enables replay or automatic page and form capture', () => {
    const html = require('fs').readFileSync(require('path').resolve(__dirname, '../../public/index.html'), 'utf8');
    const gate = html.indexOf("if (consent !== 'granted') return;");
    expect(gate).toBeGreaterThan(-1);
    expect(html.indexOf('posthog.init(')).toBeGreaterThan(gate);
    expect(html).toMatch(/disable_session_recording:\s*true/);
    expect(html).toMatch(/autocapture:\s*false/);
    expect(html).toMatch(/capture_pageview:\s*false/);
    expect(html).toMatch(/capture_pageleave:\s*false/);
  });

  test.each(['/auth', '/reset-password', '/account', '/admin', '/tv/room', '/home?token=fixture', '/#token=fixture'])(
    'private routes skip the analytics bootstrap even with a prior device grant %#', path => {
      const html = require('fs').readFileSync(require('path').resolve(__dirname, '../../public/index.html'), 'utf8');
      const source = html.split('<script>').find(code => code.includes('posthog.init(')).split('</script>')[0];
      const context = { window: { location: new URL(path, 'https://keeper.example') },
        URLSearchParams, localStorage: { getItem: () => 'granted' } };
      require('vm').runInNewContext(source, context);
      expect(context.window.posthog).toBeUndefined();
      expect(html.indexOf('name="referrer" content="strict-origin"')).toBeGreaterThan(0);
      expect(html.indexOf('name="referrer"')).toBeLessThan(html.indexOf('<link '));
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
