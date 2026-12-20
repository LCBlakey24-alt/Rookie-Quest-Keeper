import { cacheOfflineMediaUrls, extractOfflineMediaUrls, getOfflineMediaCacheName } from './offlineMediaCache';
import { AUTH_TOKEN_KEY } from '@/lib/auth';

const signIn = id => localStorage.setItem(AUTH_TOKEN_KEY,
  'fixture.' + btoa(JSON.stringify({ sub: 'Fixture', account_id: id, exp: 4102444800 })) + '.fixture');

describe('offline campaign media cache', () => {
  test('discovers map, handout, portrait and attachment media recursively', () => {
    const urls = extractOfflineMediaUrls({
      map_url: '/uploads/maps/castle.webp',
      npcs: [{ portrait_url: 'https://cdn.example.com/npc.png' }],
      handout: { attachment_url: '/uploads/clue.pdf' },
      nested: { ignored_link: 'https://example.com/not-media-page' },
    });

    expect(urls).toContain(`${window.location.origin}/uploads/maps/castle.webp`);
    expect(urls).toContain('https://cdn.example.com/npc.png');
    expect(urls).toContain(`${window.location.origin}/uploads/clue.pdf`);
    expect(urls).not.toContain('https://example.com/not-media-page');
  });

  test('ignores data/blob values that should not become persistent cache requests', () => {
    const urls = extractOfflineMediaUrls({
      image_url: 'data:image/png;base64,AAAA',
      portrait_url: 'blob:https://example.com/temporary',
    });
    expect(urls).toEqual([]);
  });

  test('uses different media cache names for different accounts', () => {
    const lewis = getOfflineMediaCacheName('account:lewis');
    const player = getOfflineMediaCacheName('account:player');
    expect(lewis).toMatch(/^rqk-media-v2-[a-z0-9]+$/);
    expect(player).toMatch(/^rqk-media-v2-[a-z0-9]+$/);
    expect(lewis).not.toBe(player);
    expect(getOfflineMediaCacheName('anonymous')).toBe('');
    expect(getOfflineMediaCacheName('user:player')).toBe('');
    expect(getOfflineMediaCacheName('account:Player')).not.toBe(player);
    expect(getOfflineMediaCacheName('account:')).toBe('');
  });

  test('does not write a response after the signed-in account changes', async () => {
    const previousCaches = global.caches;
    const previousFetch = global.fetch;
    const previousRequest = global.Request;
    const put = jest.fn();
    signIn('gm');
    global.caches = { open: jest.fn(async () => ({ put })) };
    global.Request = jest.fn((url) => ({ url }));
    global.fetch = jest.fn(async () => {
      signIn('player');
      return { ok: true, clone() { return this; } };
    });
    try {
      await expect(cacheOfflineMediaUrls(['/uploads/map.png'], { expectedScope: 'account:gm' })).rejects.toThrow('account changed');
      expect(put).not.toHaveBeenCalled();
    } finally {
      global.caches = previousCaches;
      global.fetch = previousFetch;
      global.Request = previousRequest;
      localStorage.clear();
    }
  });

  test('reports files unavailable when this browser has no Cache Storage', async () => {
    const previousCaches = global.caches;
    global.caches = undefined;
    try {
      const result = await cacheOfflineMediaUrls(['/uploads/map.png']);
      expect(result.saved).toEqual([]);
      expect(result.failed).toEqual([`${window.location.origin}/uploads/map.png`]);
    } finally {
      global.caches = previousCaches;
    }
  });
});

test('offline packs never send credentials from media fields or report an unreadable response as saved', async () => {
  const previous = { Request: global.Request, fetch: global.fetch, caches: global.caches };
  const put = jest.fn();
  signIn('a');
  global.caches = { open: jest.fn(async () => ({ put })) };
  global.Request = jest.fn((url, options) => ({ url, ...options }));
  global.fetch = jest.fn(async req => ({
    ok: !req.url.includes('missing'),
    status: req.url.includes('partial') ? 206 : 200,
    redirected: req.url.includes('redirect'),
    type: req.url.includes('hidden') ? 'opaque' : 'basic',
    headers: { get: key => {
      if (key === 'content-type') {
        if (req.url.includes('login')) return 'text/html';
        if (req.url.includes('script')) return 'text/javascript';
        return req.url.includes('file.pdf') ? 'application/pdf; charset=binary' : 'image/png';
      }
      return req.url.includes('private') ? 'no-store' : '';
    } },
    clone() { return this; },
  }));
  try {
    const urls = [
      '/map.png', '/api/campaigns', '/private.png', '/login', '/hidden.png', '/missing.png',
      'https://cdn.example.com/item.png', '/file.pdf?v=2', '/redirect', '/partial.png', '/script',
      '/image.png?token=fixture', 'https://cdn.example.com/item.png?X-Goog-Signature=fixture',
    ];
    const { saved, failed } = await cacheOfflineMediaUrls(urls);
    expect(saved).toEqual([
      window.location.origin + '/map.png', 'https://cdn.example.com/item.png', window.location.origin + '/file.pdf?v=2',
    ]);
    expect(failed).toHaveLength(10);
    expect(put).toHaveBeenCalledTimes(3);
    expect(global.fetch).toHaveBeenCalledTimes(10);
    for (const [request] of global.fetch.mock.calls) {
      expect(request.url).not.toContain('/api/');
      expect(request.url).not.toContain('fixture');
      expect(request.redirect).toBe('error');
      expect(request.headers).toBeUndefined();
      expect(request.credentials).toBe('omit');
      expect(request.referrerPolicy).toBe('no-referrer');
    }
  } finally {
    Object.assign(global, previous);
    localStorage.clear();
  }
});
