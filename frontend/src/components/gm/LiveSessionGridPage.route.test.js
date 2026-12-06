import fs from 'fs';
import path from 'path';

test('live GM encounter launch uses the registered combat route and keeps chosen scenario', () => {
  const live = fs.readFileSync(path.resolve(__dirname, './LiveSessionGridPage.js'), 'utf8');
  const router = fs.readFileSync(path.resolve(__dirname, '../../App.js'), 'utf8');
  expect(router).toContain('path="/combat/:campaignId"');
  expect(live).toContain('navigate(`/combat/${campaignId}`, { state: { scenario, campaignName: campaign?.name } })');
  expect(live).not.toContain('navigate(`/campaign/${campaignId}/combat`');
});

test('the live GM route uses the responsive display shell with one display dock', () => {
  const router = fs.readFileSync(path.resolve(__dirname, '../../App.js'), 'utf8');
  const focus = fs.readFileSync(path.resolve(__dirname, './LiveStoryFocusPanel.js'), 'utf8');
  expect(router).toContain('<LiveSessionWithSecondScreenPage />');
  expect(focus).not.toContain('<LiveSecondScreenDock');
});

test('Live Play opens Rook from its header instead of a floating button', () => {
  const live = fs.readFileSync(path.resolve(__dirname, './LiveSessionGridPage.js'), 'utf8');
  const rookCss = fs.readFileSync(path.resolve(__dirname, '../../styles/rookAssistant.css'), 'utf8');
  expect(live).toContain("window.dispatchEvent(new Event('rook-assistant-open'))");
  expect(live).toContain('data-testid="live-rook-button"');
  // The floating launcher must stay fixed, and steps aside where a header or rail button exists.
  expect(rookCss).toMatch(/#root \.rook-assistant-fab,\s*#root \.rook-assistant-pill \{\s*position: fixed;/);
  expect(rookCss).toContain('#root .live-session-with-second-screen ~ .rook-assistant-fab');
  expect(rookCss).toContain('#root .rqk-app-shell ~ .rook-assistant-fab');
});

test('phones fold the less frequent Live Play controls behind More', () => {
  const live = fs.readFileSync(path.resolve(__dirname, './LiveSessionGridPage.js'), 'utf8');
  const css = fs.readFileSync(path.resolve(__dirname, './LiveSessionGridPage.css'), 'utf8');
  expect(live).toContain('data-testid="live-more-button"');
  expect(live).toContain('aria-expanded={moreOpen}');
  expect(live).toContain('aria-controls="rqk-live-more-actions"');
  // Wider screens keep every control visible; the toggle exists for phones only.
  expect(css).toMatch(/\.rqk-live-page__secondary \{\s*display: contents;/);
  expect(css).toMatch(/\.rqk-live-page__more-toggle \{\s*display: none !important;/);
});
