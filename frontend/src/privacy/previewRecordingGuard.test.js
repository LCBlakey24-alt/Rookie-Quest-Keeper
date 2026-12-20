import fs from 'fs';
import path from 'path';

describe('unconsented session recording is not injected at app startup', () => {
  test('the public shell contains no rrweb or remote recorder script on any host', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../../public/index.html'), 'utf8');
    expect(html).not.toMatch(/rrweb/i);
    expect(html).not.toContain('unpkg.com/rrweb');
    // Removing recording must not remove the opt-in analytics gating.
    const source = html.split('<script>').find(code => code.includes('posthog.init(')).split('</script>')[0];
    const context = { window: { location: new URL('/home', 'https://keeper.example') } };
    require('vm').runInNewContext(source, context);
    expect(context.window.posthog).toBeUndefined();
    context.window.rqkStartAnalytics(() => false);
    expect(context.window.posthog).toBeUndefined();
    expect(html).toContain('before_send:');
    expect(html).toContain('disable_surveys: true');
    expect(html).toContain("persistence: 'memory'");
    expect(html.indexOf('name="referrer" content="strict-origin"')).toBeGreaterThan(0);
    expect(html.indexOf('name="referrer"')).toBeLessThan(html.indexOf('<link '));
    expect(html).toContain('<div id="root"></div>');
  });
});
