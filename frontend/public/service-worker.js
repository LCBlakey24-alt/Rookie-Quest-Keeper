/* Rookie Quest Keeper PWA service worker.
 *
 * The shell/static cache is global because it contains only public application
 * code. Campaign API data lives in the account-scoped IndexedDB layer. Campaign
 * media uses a separate account-scoped Cache Storage name supplied by the app.
 */

const SHELL_CACHE = 'rqk-shell-v9';
const STATIC_CACHE = 'rqk-static-v9';
const APP_SHELL = [
  '/',
  '/asset-manifest.json',
  '/site.webmanifest',
  '/brand/rqk-symbol.svg',
  '/brand/rqk-symbol-small.svg',
  '/brand/rqk-favicon.svg',
  '/brand/rqk-icon-360.png',
  '/icons/keeper-192.png',
  '/icons/keeper-512.png',
  '/icons/keeper-maskable-512.png',
  '/favicon.png',
  '/apple-touch-icon.png',
];
// A worker serves every open tab. Keep each tab's account scope separate so
// a sign-in or sign-out in one tab cannot change another tab's media cache.
const mediaCacheNamesByClient = new Map();

async function precacheCurrentBuild(cache) {
  try {
    const response = await fetch('/asset-manifest.json', { cache: 'no-store' });
    if (!response.ok) return;
    const manifest = await response.json();
    const files = Object.values(manifest?.files || {})
      .filter(value => typeof value === 'string' && value.startsWith('/'))
      .filter(value => !value.startsWith('//') && !value.startsWith('/api/'));
    const unique = [...new Set(files)];
    await Promise.all(unique.map(path => cache.add(path).catch(() => undefined)));
  } catch {
    // The fixed app shell still gives a useful fallback if a host does not
    // expose CRA's asset manifest for some reason.
  }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await openCache(SHELL_CACHE);
    if (!cache) return;
    // One unavailable icon or other optional asset must not prevent the app
    // shell and remaining assets from being available offline.
    await Promise.all(APP_SHELL.map(path => cache.add(path).catch(() => undefined)));
    await precacheCurrentBuild(cache);
  })());
});


// Earlier workers could use an authenticated Request as a media cache key.
// Replace only that key, in the same pack, keeping the bytes offline. A
// Cache.put is one operation. A failed write leaves the original copy intact.
async function retireMediaHeaders(name) {
  const cache = await openCache(name);
  if (!cache) return;
  try {
    for (const key of await cache.keys()) {
      if (!key.headers.has('authorization') && !key.headers.has('proxy-authorization')) continue;
      try {
        const response = await cache.match(key);
        if (!response) continue;
        const headers = new Headers(key.headers);
        headers.delete('authorization');
        headers.delete('proxy-authorization');
        const stripped = new Request(key, { headers });
        // The old Vary must still match or Cache.put would create a
        // second entry. Never delete the only copy to force a replacement.
        if ((await cache.matchAll(key, { ignoreVary: true })).length !== 1) continue;
        if (!await cache.match(stripped)) continue;
        await cache.put(stripped, response);
      } catch { /* Preserve existing media when a copy cannot be replaced. */ }
    }
  } catch { /* Cache keys may be restricted. */ }
}

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, STATIC_CACHE]);
    let names = [];
    try { names = await caches.keys(); } catch { /* Cache Storage is optional. */ }
    // Never remove rqk-media-* here. Those caches belong to explicit offline
    // campaign packs and are removed by the signed-in account's pack manager.
    await Promise.all(names.filter(name => /^rqk-(shell|static)-v\d+$/.test(name) && !keep.has(name))
      .map(name => caches.delete(name).catch(() => false)));
    for (const name of names.filter(key => /^rqk-media-v1-[a-z0-9]+$/.test(key))) {
      await retireMediaHeaders(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data?.type === 'SET_MEDIA_CACHE') {
    const requested = String(event.data.cacheName || '');
    const clientId = event.source?.id;
    if (!clientId) return;
    if (/^rqk-media-v\d+-[a-z0-9]+$/i.test(requested)) {
      mediaCacheNamesByClient.set(clientId, requested);
    } else {
      mediaCacheNamesByClient.set(clientId, '');
    }
  }
});

function isApiRequest(url) {
  return url.pathname === '/api' || url.pathname.startsWith('/api/');
}

function isMediaRequest(request, url) {
  if (['image', 'audio', 'video'].includes(request.destination)) return true;
  return /\.(?:png|jpe?g|webp|gif|svg|avif|ico|pdf|mp3|wav|ogg|m4a|mp4|webm)(?:$|[?#])/i.test(url.href);
}

async function openCache(name) {
  try { return await caches.open(name); } catch { return null; }
}

async function cached(name, request, storage) {
  const cache = storage === undefined ? await openCache(name) : storage;
  try { return await cache?.match(request); } catch { return null; }
}

function mayStore(response) {
  if (!response?.ok || response.redirected || response.status === 206) return false;
  const policy = response.headers?.get?.('cache-control') || '';
  return !/\b(private|no-store)\b/i.test(policy);
}

function isPublicAsset(url) {
  if (url.origin !== self.location.origin || url.pathname === '/') return false;
  return APP_SHELL.includes(url.pathname)
    || /^\/(?:static|fonts|brand|icons)\//.test(url.pathname)
    || url.pathname === '/rq-polish.css';
}

function isStaticRequest(request, url) {
  if (!isPublicAsset(url)) return false;
  return ['style', 'script', 'font', 'manifest'].includes(request.destination)
    || /\.(?:js|css|woff2?|ttf|webmanifest)$/i.test(url.pathname)
    || url.pathname === '/asset-manifest.json';
}

function sensitiveLink(url) {
  return Array.from(url.searchParams.keys()).some(key =>
    /^(?:access_token|token|code|signature|sig|key|x-amz-signature|x-goog-signature)$/i.test(key));
}

async function mediaCacheForClient(clientId) {
  const known = mediaCacheNamesByClient.get(clientId);
  if (known !== undefined || !clientId || !self.clients?.get || typeof MessageChannel === 'undefined') return known || '';
  // Workers may be stopped and restarted while a tab remains open. Ask that
  // tab for its current scope instead of guessing from other cached accounts.
  try {
    const client = await self.clients.get(clientId);
    if (!client) return '';
    return await new Promise(resolve => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => { channel.port1.close(); resolve(''); }, 500);
      channel.port1.onmessage = event => {
        clearTimeout(timer);
        channel.port1.close();
        const name = String(event.data?.cacheName || '');
        // A message from the tab while asking takes precedence. A late
        // answer cannot attach the original request to a newly signed-in user.
        const result = /^rqk-media-v\d+-[a-z0-9]+$/i.test(name) ? name : '';
        if (!mediaCacheNamesByClient.has(clientId)) mediaCacheNamesByClient.set(clientId, result);
        resolve(result);
      };
      client.postMessage({ type: 'GET_MEDIA_CACHE' }, [channel.port2]);
    });
  } catch {
    return '';
  }
}

// Capture the requesting tab up front. Recheck after async reads and
// before writes so a pending download can't cross a sign-out or handoff.
function stillActive(clientId, name) {
  return Boolean(name && mediaCacheNamesByClient.get(clientId) === name);
}

async function matchActiveMedia(request, scope, clientId) {
  const name = await scope;
  if (!stillActive(clientId, name)) return null;
  try {
    const cache = await openCache(name);
    // Respect Vary on any older entries we could not safely re-key.
    const result = await cache?.match(request);
    return stillActive(clientId, name) ? result : null;
  } catch {
    return null;
  }
}

async function networkFirstNavigation(request, scope, clientId) {
  try {
    const response = await fetch(request);
    // A cloned Response retains its original URL, even when cached under '/'.
    const url = new URL(request.url);
    if (url.href === self.location.origin + '/' && mayStore(response)
        && response.url === url.href && response.headers.get('content-type')?.toLowerCase().includes('text/html')) {
      const cache = await openCache(SHELL_CACHE);
      if (cache) cache.put('/', response.clone()).catch(() => undefined);
    }
    return response;
  } catch {
    // A same-origin downloaded PDF/file may be opened as a navigation. Check
    // the active account's media cache before falling back to the React shell.
    const media = await matchActiveMedia(request, scope, clientId);
    if (media) return media;
    const shell = await cached(SHELL_CACHE, '/');
    if (shell) return shell;
    return new Response(
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1">'
        + '<title>Keeper is offline</title><body style="font:1rem/1.6 system-ui;padding:24px;max-width:36rem;'
        + 'background:#18191d;color:#faf5ed"><main><h1 style="color:#ffae61">Keeper is offline</h1>'
        + '<p>This device does not have the app saved for offline use yet. Reconnect and reload Keeper.</p>'
        + '<a href="/" style="color:inherit;display:inline-block;padding:10px 0">Try again</a></main></body></html>',
      { headers: { 'Content-Type': 'text/html; charset=utf-8' }, status: 503 }
    );
  }
}

async function networkFirstMedia(request, scope, clientId) {
  try {
    const response = await fetch(request);
    if (mayStore(response)) {
      const name = await scope;
      const cache = stillActive(clientId, name) ? await openCache(name) : null;
      if (cache && stillActive(clientId, name)) cache.put(request, response.clone()).catch(() => undefined);
    }
    return response;
  } catch {
    const media = await matchActiveMedia(request, scope, clientId);
    if (media) return media;
    if (!isPublicAsset(new URL(request.url))) return Response.error();
    return await cached(SHELL_CACHE, request) || await cached(STATIC_CACHE, request) || Response.error();
  }
}

async function staleWhileRevalidate(request) {
  const cache = await openCache(STATIC_CACHE);
  const existing = await cached(STATIC_CACHE, request, cache) || await cached(SHELL_CACHE, request);
  const update = fetch(request)
    .then(response => {
      if (cache && mayStore(response)) cache.put(request, response.clone()).catch(() => undefined);
      return response;
    })
    .catch(() => null);
  return existing || (await update) || Response.error();
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // The Cache API would retain the request headers alongside the body.
  if (request.headers?.has?.('authorization') || request.headers?.has?.('proxy-authorization')) return;

  // API data remains outside the service worker. It is handled by the
  // account-scoped IndexedDB read cache so mutations can never look successful.
  if (isApiRequest(url)) return;

  if (request.mode === 'navigate') {
    const scope = !sensitiveLink(url) && isMediaRequest(request, url)
      ? mediaCacheForClient(event.clientId) : '';
    event.respondWith(networkFirstNavigation(request, scope, event.clientId));
    return;
  }

  if (sensitiveLink(url)) return;
  if (isMediaRequest(request, url)) {
    event.respondWith(networkFirstMedia(request, mediaCacheForClient(event.clientId), event.clientId));
    return;
  }

  if (isStaticRequest(request, url)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});
