import apiClient from '@/lib/apiClient';
import { getAuthToken, sessionSubject } from '@/lib/auth';

const sections = new Set([
  'home', 'account', 'characters', 'campaign', 'campaigns', 'combat', 'player',
  'homebrew', 'uploads', 'admin', 'gm-screen', 'gm-second-screen',
]);

export function feedbackSection(path = '') {
  const section = path.startsWith('/') ? path.slice(1).split(/[/#?]/, 1)[0] : '';
  return sections.has(section) ? '/' + section : '';
}

export async function submitFeedback(form, session) {
  const username = sessionSubject(session);
  if (!username || getAuthToken() !== session) throw new Error('Session changed');
  const payload = {
    ...form,
    title: form.title.trim(),
    message: form.message.trim(),
    area: form.area.trim() || 'general',
    page_path: feedbackSection(form.page_path),
  };
  const response = await apiClient.post('/feedback', payload, {
    rqkExpectedAccount: username, rqkSessionCurrent: () => getAuthToken() === session,
  });
  const saved = response?.data;
  if (getAuthToken() !== session || response?.status !== 200 || response.rqkOffline
      || String(response.headers?.['x-rqk-offline-cache']) === '1'
      || typeof saved?.id !== 'string' || !saved.id.trim() || saved.username !== username
      || saved.status !== 'new' || saved.title !== payload.title || saved.area !== payload.area
      || saved.category !== payload.category || saved.message !== payload.message) {
    throw new Error('Unconfirmed report');
  }
  return saved;
}
