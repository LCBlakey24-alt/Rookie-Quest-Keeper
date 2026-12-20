import { getOfflineIdentityFromToken, isCacheableOfflineGet, saveOfflineCampaignPackMetadata, storeOfflineApiResponse } from './offlineApiCache';

describe('offline API cache boundaries', () => {
  test('allows read-only campaign and character data', () => {
    expect(isCacheableOfflineGet({ method: 'get', url: '/campaigns/abc/quests' })).toBe(true);
    expect(isCacheableOfflineGet({ method: 'GET', url: '/characters' })).toBe(true);
    expect(isCacheableOfflineGet({ method: 'get', url: '/player/campaign/abc' })).toBe(true);
    expect(isCacheableOfflineGet({ method: 'get', url: '/campaign-invites/joined/list' })).toBe(true);
    expect(isCacheableOfflineGet({ method: 'get', url: '/campaign-invites/abc/members' })).toBe(true);
  });

  test('does not cache campaign invite-code reads that can create/rotate access state', () => {
    expect(isCacheableOfflineGet({ method: 'get', url: '/campaign-invites/abc' })).toBe(false);
  });

  test('TV link codes are never stored or restored from the offline cache', () => {
    expect(isCacheableOfflineGet({ method: 'get', url: '/campaigns/abc/tv-link' })).toBe(false);
    expect(isCacheableOfflineGet({ method: 'get', url: '/campaigns/abc/tv-link/?refresh=1' })).toBe(false);
  });

  test('never treats mutations as offline-cacheable', () => {
    expect(isCacheableOfflineGet({ method: 'post', url: '/campaigns/abc/quests' })).toBe(false);
    expect(isCacheableOfflineGet({ method: 'put', url: '/campaigns/abc/quests/q1' })).toBe(false);
    expect(isCacheableOfflineGet({ method: 'patch', url: '/characters/c1' })).toBe(false);
    expect(isCacheableOfflineGet({ method: 'delete', url: '/campaigns/abc/quests/q1' })).toBe(false);
  });

  test('does not cache auth, admin or Rook AI responses', () => {
    expect(isCacheableOfflineGet({ method: 'get', url: '/auth/me' })).toBe(false);
    expect(isCacheableOfflineGet({ method: 'get', url: '/admin/metrics' })).toBe(false);
    expect(isCacheableOfflineGet({ method: 'get', url: '/rook/context' })).toBe(false);
    expect(isCacheableOfflineGet({ method: 'get', url: '/privacy/requests' })).toBe(false);
  });

  test('never stores or replays live screen confirmations', () => {
    expect(isCacheableOfflineGet({ method: 'get', url: '/campaigns/abc/display-status' })).toBe(false);
    expect(isCacheableOfflineGet({ method: 'get', url: '/campaigns/abc/display-status/?refresh=1' })).toBe(false);
  });

  test('allows useful rules/reference reads', () => {
    expect(isCacheableOfflineGet({ method: 'get', url: '/srd/spells' })).toBe(true);
    expect(isCacheableOfflineGet({ method: 'get', url: '/rule-systems' })).toBe(true);
    expect(isCacheableOfflineGet({ method: 'get', url: '/player-rules/abc' })).toBe(true);
  });

  test('derives a stable lowercase account identity from the JWT subject', () => {
    const encode = value => window.btoa(JSON.stringify(value)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    const tokenA = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: 'LewisBlakey', iat: 1, exp: 2 })}.signature-a`;
    const tokenB = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: 'LewisBlakey', iat: 100, exp: 200 })}.signature-b`;

    expect(getOfflineIdentityFromToken(tokenA)).toBe('lewisblakey');
    expect(getOfflineIdentityFromToken(tokenB)).toBe('lewisblakey');
    expect(getOfflineIdentityFromToken('not-a-jwt')).toBe('');
  });
});

describe('offline cache writes', () => {
  let originalIndexedDB;
  beforeEach(() => {
    originalIndexedDB = window.indexedDB;
    localStorage.setItem('dm_token', 'fixture.' + btoa(JSON.stringify({
      sub: 'Fixture', account_id: 'stable-one', exp: 4102444800,
    })) + '.fixture');
  });
  afterEach(() => localStorage.clear());
  afterEach(() => Object.defineProperty(window, 'indexedDB', { configurable: true, value: originalIndexedDB }));

  function installDb({ abort = false } = {}) {
    const db = {
      close: jest.fn(),
      transaction: () => {
        const tx = { objectStore: () => ({ put: jest.fn() }) };
        setTimeout(() => abort ? tx.onabort() : tx.oncomplete(), 0);
        return tx;
      },
    };
    Object.defineProperty(window, 'indexedDB', { configurable: true, value: {
      open: () => {
        const request = { result: db };
        Promise.resolve().then(() => request.onsuccess());
        return request;
      },
    } });
    return db;
  }

  test.each([
    { url: '/characters?ToKeN=fixture' },
    { url: '/campaigns/example', params: { code: 'fixture' } },
    { url: '/characters', params: new URLSearchParams('X-Amz-Signature=fixture') },
  ])('access links do not become persistent request keys', config => {
    expect(isCacheableOfflineGet(config)).toBe(false);
  });

  test.each([
    { status: 200, data: {}, headers: { 'cache-control': 'private, no-store' } },
    { status: 200, data: {}, headers: { get: () => 'No-Store' } },
    { status: 200, data: '<html>Sign in</html>' },
    { status: 200, data: [], rqkOffline: true },
    { status: 206, data: [] },
    { data: [] },
    { status: 200 },
  ])('an incomplete or restricted response never replaces the last saved copy', async response => {
    const db = installDb();
    await expect(storeOfflineApiResponse({ url: '/characters' }, response)).resolves.toBe('');
    expect(db.close).not.toHaveBeenCalled();
  });

  test('reports failure when a response write aborts', async () => {
    const db = installDb({ abort: true });
    await expect(storeOfflineApiResponse({ method: 'get', url: '/campaigns/c1' }, { status: 200, data: {} })).resolves.toBe('');
    expect(db.close).toHaveBeenCalled();
  });

  test('reports failure when a metadata write aborts', async () => {
    const db = installDb({ abort: true });
    await expect(saveOfflineCampaignPackMetadata({ campaignId: 'c1' })).resolves.toBeNull();
    expect(db.close).toHaveBeenCalled();
  });

  test('rejects metadata for an account that is no longer current', async () => {
    const db = installDb();
    await expect(saveOfflineCampaignPackMetadata({ campaignId: 'c1' }, 'user:old')).resolves.toBeNull();
    expect(db.close).not.toHaveBeenCalled();
  });
});
