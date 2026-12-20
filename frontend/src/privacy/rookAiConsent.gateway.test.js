import { requiresExternalAiConsent } from './rookAiConsent';

describe('external AI request consent coverage', () => {
  test.each([
    '/rook/chat',
    '/rook/chat?campaign_id=42',
    '/rook/form-fill',
    '/rook/draft',
    '/rook/generate',
    '/unseen-servant/generate',
    '/ai/generate',
    '/ai/session-checklist/camp-1',
    '/campaigns/camp-1/ingame-notes/note-1/process-ai',
    '/campaigns/camp-1/ingame-notes/note-1/process-ai/?request=1',
    '/character-import/extract',
    '/homebrew/parse-docx',
    '/homebrew/parse-text',
    '/homebrew/complete-draft',
    '/campaigns/campaign-1/npcs/generate',
    '/campaigns/campaign-1/session-recaps',
  ])('asks before sending content to %s', url => {
    expect(requiresExternalAiConsent({ method: 'post', url })).toBe(true);
  });

  test.each(['/rook/draft/save', '/auth/register', '/campaigns', '/campaigns/camp-1/npcs'])(
    'does not gate ordinary non-AI save %s', url => {
      expect(requiresExternalAiConsent({ method: 'post', url })).toBe(false);
    },
  );

  test('ticking a saved checklist never requests external AI permission', () => {
    const url = '/ai/session-checklist/list-1?view=prep';
    expect(requiresExternalAiConsent({ method: 'PATCH', url })).toBe(false);
    expect(requiresExternalAiConsent({ method: 'post', url })).toBe(true);
  });

  test.each(['get', 'head', 'options'])('read-only %s requests never trigger an AI prompt', method => {
    expect(requiresExternalAiConsent({ method, url: '/rook/chat' })).toBe(false);
  });
});
