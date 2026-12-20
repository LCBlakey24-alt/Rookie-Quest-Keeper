import { AUTH_TOKEN_KEY, AUTH_USERNAME_KEY, retireLegacySupportSession, clearAuthToken, getAuthToken, getStoredAuthUsername, isAuthTokenExpired, setAuthToken, setStoredAuthUsername } from './auth';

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

describe('session storage failures on shared devices', () => {
  const temp = () => require('crypto').randomBytes(20).toString('hex');
  const deny = () => { throw new DOMException('Unavailable', 'QuotaExceededError'); };

  beforeEach(() => { localStorage.clear(); clearAuthToken(); });
  afterEach(() => {
    jest.restoreAllMocks();
    clearAuthToken();
    localStorage.clear();
  });

  test('a quota failure cannot silently restore the last account on a new sign-in', () => {
    setAuthToken(temp());
    setStoredAuthUsername('Earlier');
    const next = temp();
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(deny);
    setStoredAuthUsername('Later');
    setAuthToken(next);
    expect(getAuthToken() === next).toBe(true);
    expect(getStoredAuthUsername()).toBe('Later');
    expect(localStorage.getItem(AUTH_TOKEN_KEY) === null).toBe(true);
    expect(localStorage.getItem(AUTH_USERNAME_KEY)).toBeNull();
  });

  test('a failed removal cannot reopen a closed session in this tab', () => {
    setAuthToken(temp());
    setStoredAuthUsername('Earlier');
    localStorage.setItem('auth_token', temp());
    localStorage.setItem('token', temp());
    const blocked = jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(deny);
    const writes = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(deny);
    expect(clearAuthToken()).toBe(false);
    blocked.mockRestore();
    writes.mockRestore();
    expect(getAuthToken() === null).toBe(true);
    expect(getStoredAuthUsername()).toBe('');
    const next = temp();
    localStorage.setItem(AUTH_TOKEN_KEY, next);
    localStorage.setItem(AUTH_USERNAME_KEY, 'Later');
    expect(getAuthToken() === next).toBe(true);
    expect(getStoredAuthUsername()).toBe('Later');
  });

  test('a legacy session picked up under quota notifies once even if the listener reads it', () => {
    const legacy = temp();
    localStorage.setItem('auth_token', legacy);
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(deny);
    let count = 0;
    const check = () => { if (++count < 3) getAuthToken(); };
    window.addEventListener('rqk:auth-scope-changed', check);
    try {
      expect(getAuthToken() === legacy).toBe(true);
      expect(getAuthToken() === legacy).toBe(true);
      expect(count).toBe(1);
    } finally {
      window.removeEventListener('rqk:auth-scope-changed', check);
    }
  });

  test('a persisted replacement supersedes a temporary session and never revives it after logout', () => {
    const next = temp();
    const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(deny);
    setAuthToken(temp());
    setStoredAuthUsername('Earlier');
    set.mockRestore();
    localStorage.setItem(AUTH_TOKEN_KEY, next);
    localStorage.setItem(AUTH_USERNAME_KEY, 'Later');
    expect(getAuthToken() === next).toBe(true);
    expect(getStoredAuthUsername()).toBe('Later');
    localStorage.clear();
    expect(getAuthToken() === null).toBe(true);
    expect(getStoredAuthUsername()).toBe('');
  });
});
