import { sessionSubject, sessionHasExpiry } from '@/lib/auth';

// The backend authenticates the credentials. Check its response contract
// before committing local state or announcing a successful sign-in.
export function confirmedSignIn(response, method) {
  const expected = method === 'register' ? 201 : 200;
  const data = response?.data;
  if (response?.status === expected && !response.rqkOffline
      && String(response.headers?.['x-rqk-offline-cache']) !== '1') {
    if (method === 'google' && data?.requires_username === true
        && typeof data.suggested_username === 'string' && !data.token) return data;
    const { username, token } = data || {};
    if (typeof username === 'string' && username && !data.requires_username
        && typeof token === 'string' && sessionSubject(token) === username
        && sessionHasExpiry(token)) return data;
  }
  throw new Error(method === 'register'
    ? 'Could not confirm registration. Try signing in before creating another account.'
    : 'Could not confirm sign-in. Please try again.');
}
