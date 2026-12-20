import { AUTH_TOKEN_KEY, retireLegacySupportSession, clearAuthToken, getAuthToken, getStoredAuthUsername, isAuthTokenExpired, setAuthToken, setStoredAuthUsername } from './auth';

function fakeJwt(exp) {
  const encode = (value) => window.btoa(JSON.stringify(value))
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: 'Keeper', exp })}.signature`;
}

describe('auth helpers', () => {
  beforeEach(() => {
    clearAuthToken();
    localStorage.clear();
  });

  test('old support tabs require a fresh login and cannot restore staff access', () => {
    const disposable = () => require('crypto').randomBytes(24).toString('hex');
    setAuthToken(disposable());
    setStoredAuthUsername('Fixture');
    sessionStorage.setItem('rq_admin_token_stash', disposable());
    sessionStorage.setItem('rq_admin_username_stash', 'Support');
    sessionStorage.setItem('unrelated-layout', 'compact');
    retireLegacySupportSession();
    expect(getAuthToken()).toBeNull();
    expect(getStoredAuthUsername()).toBe('');
    expect(sessionStorage.getItem('rq_admin_token_stash')).toBeNull();
    expect(sessionStorage.getItem('rq_admin_username_stash')).toBeNull();
    expect(sessionStorage.getItem('unrelated-layout')).toBe('compact');
    sessionStorage.removeItem('unrelated-layout');
  });

  test('ordinary and storage-restricted sessions stay signed in', () => {
    const session = require('crypto').randomBytes(24).toString('hex');
    setAuthToken(session);
    sessionStorage.setItem('rq_admin_username_stash', 'Support');
    retireLegacySupportSession();
    expect(sessionStorage.getItem('rq_admin_username_stash')).toBeNull();
    expect(getAuthToken() === session).toBe(true);
    const blocked = jest.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => { throw new Error(); });
    try {
      retireLegacySupportSession();
      expect(getAuthToken() === session).toBe(true);
    } finally { blocked.mockRestore(); }
  });

  test('migrates legacy token key to AUTH_TOKEN_KEY', () => {
    localStorage.setItem('token', 'legacy-token');

    expect(getAuthToken()).toBe('legacy-token');
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe('legacy-token');
  });

  test('setAuthToken stores primary token and clears legacy keys', () => {
    localStorage.setItem('token', 'old');
    localStorage.setItem('auth_token', 'old2');

    setAuthToken('new-token');

    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe('new-token');
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('auth_token')).toBeNull();
  });

  test('expired JWTs are discarded before protected routes can mount', () => {
    const expired = fakeJwt(Math.floor(Date.now() / 1000) - 60);
    localStorage.setItem(AUTH_TOKEN_KEY, expired);
    localStorage.setItem('dm_username', 'Keeper');

    expect(isAuthTokenExpired(expired)).toBe(true);
    expect(getAuthToken()).toBeNull();
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBeNull();
    expect(localStorage.getItem('dm_username')).toBeNull();
  });

  test('unexpired JWTs remain available for offline-capable sessions', () => {
    const current = fakeJwt(Math.floor(Date.now() / 1000) + 3600);
    localStorage.setItem(AUTH_TOKEN_KEY, current);

    expect(isAuthTokenExpired(current)).toBe(false);
    expect(getAuthToken()).toBe(current);
  });

  test('opaque legacy test tokens are left for the server to validate', () => {
    localStorage.setItem(AUTH_TOKEN_KEY, 'current-token');
    expect(isAuthTokenExpired('current-token')).toBe(false);
    expect(getAuthToken()).toBe('current-token');
  });

  test('blocked browser storage does not crash auth and keeps a temporary tab session', () => {
    const original = window.localStorage;
    const blocked = {
      getItem: () => { throw new DOMException('blocked', 'SecurityError'); },
      setItem: () => { throw new DOMException('blocked', 'SecurityError'); },
      removeItem: () => { throw new DOMException('blocked', 'SecurityError'); },
    };
    Object.defineProperty(window, 'localStorage', { configurable: true, value: blocked });
    try {
      expect(getAuthToken()).toBeNull();
      expect(getStoredAuthUsername()).toBe('');
      expect(() => setStoredAuthUsername('Keeper')).not.toThrow();
      expect(() => setAuthToken('temporary-tab-token')).not.toThrow();
      expect(getAuthToken()).toBe('temporary-tab-token');
      expect(getStoredAuthUsername()).toBe('Keeper');
      expect(() => clearAuthToken()).not.toThrow();
      expect(getAuthToken()).toBeNull();
      expect(getStoredAuthUsername()).toBe('');
    } finally {
      Object.defineProperty(window, 'localStorage', { configurable: true, value: original });
    }
  });

  test('clearAuthToken clears primary and legacy keys', () => {
    localStorage.setItem(AUTH_TOKEN_KEY, 'x');
    localStorage.setItem('token', 'y');
    localStorage.setItem('auth_token', 'z');

    clearAuthToken();

    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBeNull();
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('auth_token')).toBeNull();
  });
});
