/**
 * The offline cache must belong to the account that asked for the data.
 *
 * getOfflineCacheKey() resolves the account from whatever token is in storage
 * at the moment it is called. It is called from the axios response
 * interceptor, which runs when the reply arrives -- not when the request was
 * sent. Sign out of one account and into another while a campaign read is in
 * flight and the first account's reply is filed under, and later served to,
 * the second.
 */
import { AUTH_TOKEN_KEY, AUTH_USERNAME_KEY } from '@/lib/auth';
import {
  getOfflineCacheKey,
  getOfflineDataScope,
  stampOfflineCacheScope,
  offlineCacheScopeStillMatches,
  readOfflineApiResponse,
  storeOfflineApiResponse,
  getOfflineCampaignPackMetadata,
  saveOfflineCampaignPackMetadata,
  clearCurrentOfflineAccountData,
} from './offlineApiCache';

function tokenFor(subject, id = subject) {
  const encode = value => window.btoa(JSON.stringify(value))
    .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.`
    + `${encode({ sub: subject, account_id: id, iat: 1, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
}

function signIn(subject) {
  localStorage.setItem(AUTH_TOKEN_KEY, tokenFor(subject));
  localStorage.setItem(AUTH_USERNAME_KEY, subject);
}

beforeEach(() => localStorage.clear());

describe('an offline cache entry belongs to the account that requested it', () => {
  test('the scope is captured when the request goes out', () => {
    signIn('lewis');
    const config = stampOfflineCacheScope({ method: 'get', url: '/campaigns' });
    expect(config.rqkCacheScope).toBe('account:lewis');
  });

  test('a reply that arrives after an account switch is not filed under the new account', () => {
    signIn('lewis');
    const inFlight = stampOfflineCacheScope({ method: 'get', url: '/campaigns' });

    // The GM signs out and a second person signs in on the same device while
    // the campaign list is still in flight.
    signIn('rina');

    expect(getOfflineDataScope()).toBe('account:rina');
    expect(getOfflineCacheKey(inFlight)).toContain('account:lewis');
    expect(getOfflineCacheKey(inFlight)).not.toContain('account:rina');
  });

  test('a reply that outlived its account is refused rather than stored or served', () => {
    signIn('lewis');
    const inFlight = stampOfflineCacheScope({ method: 'get', url: '/campaigns' });
    expect(offlineCacheScopeStillMatches(inFlight)).toBe(true);

    signIn('rina');
    expect(offlineCacheScopeStillMatches(inFlight)).toBe(false);
  });

  test('signing out mid-flight also refuses the reply', () => {
    signIn('lewis');
    const inFlight = stampOfflineCacheScope({ method: 'get', url: '/campaigns' });
    localStorage.clear();
    expect(offlineCacheScopeStillMatches(inFlight)).toBe(false);
  });

  test('a token renewal for the same account keeps the cache usable', () => {
    // A refreshed JWT has a different signature and different iat/exp. That is
    // the same person and must not throw their offline campaign away.
    signIn('lewis');
    const inFlight = stampOfflineCacheScope({ method: 'get', url: '/campaigns' });
    const renewed = `${tokenFor('lewis')}-renewed`;
    localStorage.setItem(AUTH_TOKEN_KEY, renewed);
    expect(offlineCacheScopeStillMatches(inFlight)).toBe(true);
  });

  test('an unstamped config still works, using the current account', () => {
    // Nothing should break for a caller that has not been updated.
    signIn('lewis');
    expect(offlineCacheScopeStillMatches({ method: 'get', url: '/campaigns' })).toBe(true);
    expect(getOfflineCacheKey({ method: 'get', url: '/campaigns' })).toContain('account:lewis');
  });
});

describe('the cache key identifies the request it answers', () => {
  test('an inline query string is part of the key', () => {
    signIn('lewis');
    const a = getOfflineCacheKey({ method: 'get', url: '/campaigns/c1/ingame-notes?limit=10' });
    const b = getOfflineCacheKey({ method: 'get', url: '/campaigns/c1/ingame-notes?limit=50' });
    expect(a).not.toBe(b);
  });

  test('an inline query string and the same params object agree', () => {
    signIn('lewis');
    const inline = getOfflineCacheKey({ method: 'get', url: '/campaigns/c1/notes?limit=10' });
    const viaParams = getOfflineCacheKey({ method: 'get', url: '/campaigns/c1/notes', params: { limit: 10 } });
    expect(inline).toBe(viaParams);
  });

  test('URLSearchParams are read rather than collapsing every request into one key', () => {
    signIn('lewis');
    const a = getOfflineCacheKey({ method: 'get', url: '/srd/spells', params: new URLSearchParams([['level', '1']]) });
    const b = getOfflineCacheKey({ method: 'get', url: '/srd/spells', params: new URLSearchParams([['level', '2']]) });
    expect(a).not.toBe(b);
  });

  test('a repeated parameter is kept in order rather than losing a value', () => {
    signIn('lewis');
    const a = getOfflineCacheKey({ method: 'get', url: '/srd/spells', params: { school: ['evocation', 'abjuration'] } });
    const b = getOfflineCacheKey({ method: 'get', url: '/srd/spells', params: { school: ['abjuration', 'evocation'] } });
    const c = getOfflineCacheKey({ method: 'get', url: '/srd/spells', params: { school: ['evocation'] } });
    expect(a).not.toBe(c);
    expect(b).not.toBe(c);
  });

  test('parameter order in the object does not change the key', () => {
    signIn('lewis');
    const a = getOfflineCacheKey({ method: 'get', url: '/srd/spells', params: { level: 1, school: 'evocation' } });
    const b = getOfflineCacheKey({ method: 'get', url: '/srd/spells', params: { school: 'evocation', level: 1 } });
    expect(a).toBe(b);
  });
});

test.each(['switch', 'sign out', 'same account'])('an IndexedDB read rechecks its owner on completion after %s', async change => {
  const original = Object.getOwnPropertyDescriptor(window, 'indexedDB');
  const close = jest.fn();
  const get = () => {
    const request = { result: { scope: 'account:fixture-one', data: ['fixture'] } };
    Promise.resolve().then(() => {
      if (change === 'switch') signIn('fixture-two');
      if (change === 'sign out') localStorage.clear();
      request.onsuccess();
    });
    return request;
  };
  const open = () => {
    const request = { result: { close, transaction: () => ({ objectStore: () => ({ get }) }) } };
    Promise.resolve().then(() => request.onsuccess());
    return request;
  };
  Object.defineProperty(window, 'indexedDB', { configurable: true, value: { open } });
  try {
    signIn('fixture-one');
    const response = await readOfflineApiResponse(stampOfflineCacheScope({ url: '/campaigns/example/npcs' }));
    expect(close).toHaveBeenCalled();
    if (change === 'same account') expect(response.data).toEqual(['fixture']);
    else expect(response).toBeNull();
  } finally {
    if (original) Object.defineProperty(window, 'indexedDB', original);
    else delete window.indexedDB;
    localStorage.clear();
  }
});

test('two people with the same name cannot share response or pack keys', async () => {
  localStorage.setItem(AUTH_TOKEN_KEY, tokenFor('Fixture', 'first'));
  const config = stampOfflineCacheScope({ method: 'get', url: '/characters' });
  const original = getOfflineCacheKey(config);
  localStorage.setItem(AUTH_TOKEN_KEY, tokenFor('Fixture', 'second'));
  expect(getOfflineCacheKey({ url: '/characters' })).not.toBe(original);
  expect(offlineCacheScopeStillMatches(config)).toBe(false);
  await expect(readOfflineApiResponse(config)).resolves.toBeNull();
  await expect(storeOfflineApiResponse(config, { status: 200, data: ['old'] })).resolves.toBe('');
  await expect(saveOfflineCampaignPackMetadata({ campaignId: 'example' }, config.rqkCacheScope)).resolves.toBeNull();
});

test.each(['remembered name', 'legacy session', 'child', 'expired', 'missing expiry'])(
  'no persistent reads, writes or removal for an unbound session (%s)', async type => {
    const original = Object.getOwnPropertyDescriptor(window, 'indexedDB');
    const open = jest.fn(() => { throw new Error('Should not open storage'); });
    Object.defineProperty(window, 'indexedDB', { configurable: true, value: { open } });
    localStorage.setItem(AUTH_USERNAME_KEY, 'Fixture');
    const claims = { sub: 'Fixture', account_id: 'first', exp: 4102444800 };
    if (type === 'legacy session') delete claims.account_id;
    if (type === 'child') claims.typ = 'child';
    if (type === 'expired') claims.exp = 1;
    if (type === 'missing expiry') delete claims.exp;
    if (type !== 'remembered name') localStorage.setItem(AUTH_TOKEN_KEY, 'fixture.' + btoa(JSON.stringify(claims)) + '.fixture');
    try {
      expect(getOfflineDataScope()).toBe('');
      const config = stampOfflineCacheScope({ url: '/campaigns' });
      await expect(readOfflineApiResponse(config)).resolves.toBeNull();
      await expect(readOfflineApiResponse({ url: '/characters' })).resolves.toBeNull();
      await expect(storeOfflineApiResponse(config, { status: 200, data: [] })).resolves.toBe('');
      await expect(saveOfflineCampaignPackMetadata({ campaignId: 'example' })).resolves.toBeNull();
      await expect(getOfflineCampaignPackMetadata('example')).rejects.toThrow(/sign in/i);
      await expect(clearCurrentOfflineAccountData()).resolves.toBe(false);
      expect(open).not.toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(window, 'indexedDB', original);
      else delete window.indexedDB;
      localStorage.clear();
    }
  },
);

test.each([true, false])('cleanup captures one permanent ID and reports transaction completion (%s)', async success => {
  const original = Object.getOwnPropertyDescriptor(window, 'indexedDB');
  const removed = [];
  const getAllKeys = jest.fn(scope => {
    const key = { result: [scope + '::fixture'] };
    Promise.resolve().then(() => key.onsuccess());
    return key;
  });
  const db = {
    close: jest.fn(),
    transaction: () => {
      const tx = {
        objectStore: name => ({
          index: () => ({ getAllKeys }),
          delete: key => removed.push([name, key]),
        }),
      };
      setTimeout(() => success ? tx.oncomplete() : tx.onabort(), 0);
      return tx;
    },
  };
  const open = () => {
    const request = { result: db };
    Promise.resolve().then(() => request.onsuccess());
    return request;
  };
  Object.defineProperty(window, 'indexedDB', { configurable: true, value: { open } });
  try {
    localStorage.setItem(AUTH_TOKEN_KEY, tokenFor('Fixture', 'first'));
    const result = clearCurrentOfflineAccountData();
    localStorage.setItem(AUTH_TOKEN_KEY, tokenFor('Fixture', 'second'));
    await expect(result).resolves.toBe(success);
    expect(getAllKeys.mock.calls).toEqual([['account:first'], ['account:first']]);
    expect(removed).toEqual([['api-responses', 'account:first::fixture'], ['campaign-packs', 'account:first::fixture']]);
    expect(db.close).toHaveBeenCalled();
  } finally {
    if (original) Object.defineProperty(window, 'indexedDB', original);
    else delete window.indexedDB;
    localStorage.clear();
  }
});
