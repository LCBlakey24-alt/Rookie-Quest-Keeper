/** @jest-environment node */
import fs from 'fs';
import path from 'path';
import vm from 'vm';

// Jest’s isolated node global does not expose the built-in fetch classes.
const { Request, Headers } = vm.runInThisContext('({ Request, Headers })');

function makeWorker({ clientScope, missingAsset, storageUnavailable } = {}) {
  const handlers = {};
  const stores = new Map();
  const open = async name => {
    if (storageUnavailable) throw Error('storage unavailable');
    if (!stores.has(name)) stores.set(name, new Map());
    const entries = stores.get(name);
    const key = request => typeof request === 'string' ? request : request.url;
    return {
      match: async request => entries.get(key(request)),
      put: async (request, response) => entries.set(key(request), response),
      add: async request => {
        if (request === missingAsset) throw new Error('asset unavailable');
        entries.set(key(request), { url: request });
      },
      addAll: async requests => {
        if (requests.includes(missingAsset)) throw new Error('asset unavailable');
        requests.forEach(request => entries.set(key(request), { url: request }));
      },
    };
  };
  const fetch = jest.fn();
  const networkError = { type: 'error' };
  const self = {
    location: { origin: 'https://keeper.example' },
    addEventListener: (name, handler) => { handlers[name] = handler; },
    clients: clientScope ? { get: async () => ({
      postMessage: (_message, [port]) => port.reply({ cacheName: clientScope }),
    }) } : undefined,
  };
  class FakeMessageChannel {
    constructor() {
      this.port1 = { close() {} };
      this.port2 = { reply: data => this.port1.onmessage({ data }) };
    }
  }
  const source = fs.readFileSync(path.join(process.cwd(), 'public/service-worker.js'), 'utf8');
  vm.runInNewContext(source, {
    self, fetch, URL, Request, Headers, caches: { open }, Response: { error: () => networkError },
    MessageChannel: FakeMessageChannel, setTimeout, clearTimeout,
  });
  const setScope = (clientId, cacheName) => handlers.message({
    source: { id: clientId }, data: { type: 'SET_MEDIA_CACHE', cacheName },
  });
  const request = async (clientId, url, options = {}) => {
    let response;
    handlers.fetch({
      clientId,
      request: { method: 'GET', url, destination: '', mode: 'cors', ...options },
      respondWith: value => { response = value; },
    });
    return response;
  };
  const install = async () => {
    let work;
    handlers.install({ waitUntil: promise => { work = promise; } });
    await work;
  };
  const retireHeaders = async entries => {
    stores.set('rqk-media-v1-existing', entries);
    await vm.runInNewContext(source + "\nretireMediaHeaders('rqk-media-v1-existing')", {
      self, fetch, URL, Request, Headers, caches: { open: async () => entries },
    });
  };
  return { open, fetch, networkError, request, setScope, install, retireHeaders };
}

test('an unavailable optional shell asset does not prevent offline app installation', async () => {
  const worker = makeWorker({ missingAsset: '/favicon.png' });
  worker.fetch.mockResolvedValue({ ok: false });
  await worker.install();
  const shellCache = await worker.open('rqk-shell-v9');
  expect(await shellCache.match('/')).toEqual({ url: '/' });
  expect(await shellCache.match('/favicon.png')).toBeUndefined();
  expect(await shellCache.match('/site.webmanifest')).toEqual({ url: '/site.webmanifest' });
});

test('offline media is isolated per tab and never falls back to another account', async () => {
  const worker = makeWorker();
  const url = 'https://keeper.example/map.png';
  const alice = { owner: 'alice' };
  const bob = { owner: 'bob' };
  await (await worker.open('rqk-media-v1-alice')).put(url, alice);
  await (await worker.open('rqk-media-v1-bob')).put(url, bob);
  worker.fetch.mockRejectedValue(new Error('offline'));
  worker.setScope('tab-a', 'rqk-media-v1-alice');
  worker.setScope('tab-b', 'rqk-media-v1-bob');

  expect(await worker.request('tab-a', url, { destination: 'image' })).toBe(alice);
  expect(await worker.request('tab-b', url, { destination: 'image' })).toBe(bob);
  worker.setScope('tab-a', '');
  expect(await worker.request('tab-a', url, { destination: 'image' })).toBe(worker.networkError);
  expect(await worker.request('tab-b', url, { destination: 'image' })).toBe(bob);
});

test('an open tab supplies its scope after a worker restart', async () => {
  const worker = makeWorker({ clientScope: 'rqk-media-v1-alice' });
  const url = 'https://keeper.example/map.png';
  const alice = { owner: 'alice' };
  await (await worker.open('rqk-media-v1-alice')).put(url, alice);
  worker.fetch.mockRejectedValue(new Error('offline'));
  expect(await worker.request('tab-a', url, { destination: 'image' })).toBe(alice);
});

test('an uncached static request returns a network error response offline', async () => {
  const worker = makeWorker();
  worker.fetch.mockRejectedValue(new Error('offline'));
  expect(await worker.request('tab-a', 'https://keeper.example/static/js/app.js', { destination: 'script' })).toBe(worker.networkError);
});

test('a downloaded document cannot replace the offline application shell', async () => {
  const worker = makeWorker();
  const shell = { name: 'shell' };
  const pdf = { ok: true, headers: { get: () => 'application/pdf' }, clone() { return this; } };
  await (await worker.open('rqk-shell-v9')).put('/', shell);
  worker.fetch.mockResolvedValue(pdf);
  await worker.request('tab-a', 'https://keeper.example/handout.pdf', { mode: 'navigate' });
  expect(await (await worker.open('rqk-shell-v9')).match('/')).toBe(shell);
});

test.each(['/reset-password', '/reset-password?token=fixture', '/auth?token=fixture'])(
  'recovery responses cannot replace the offline shell %#', async path => {
    const worker = makeWorker();
    const cache = await worker.open('rqk-shell-v9');
    const shell = { name: 'safe shell' };
    await cache.put('/', shell);
    const reply = { ok: true, headers: { get: () => 'text/html' }, clone() { return this; } };
    worker.fetch.mockResolvedValue(reply);
    expect(await worker.request('one', 'https://keeper.example' + path, { mode: 'navigate' })).toBe(reply);
    expect(await cache.match('/')).toBe(shell);
  });


const asset = url => ({
  ok: true, url, clone() { return this; },
  headers: { get: name => name === 'content-type' ? 'text/html' : null },
});

test.each(['/characters/fixture', '/gm-screen/fixture', '/auth?mode=register', '/tv/screen?code=demo'])(
  'a private navigation never replaces the public offline shell (%#)', async path => {
    const worker = makeWorker();
    const cache = await worker.open('rqk-shell-v9');
    const shell = asset('https://keeper.example/');
    await cache.put('/', shell);
    const reply = asset('https://keeper.example' + path);
    worker.fetch.mockResolvedValue(reply);
    expect(await worker.request('one', reply.url, { mode: 'navigate' })).toBe(reply);
    expect(await cache.match('/')).toBe(shell);
  },
);

test.each(['/maps/image.png', '/downloads/fixture.json', '/static/js/entry.js', '/auth'])(
  'an authenticated request bypasses both shared and media caches (%#)', async path => {
    const worker = makeWorker();
    worker.setScope('a', 'rqk-media-v1-first');
    const url = 'https://keeper.example' + path;
    worker.fetch.mockResolvedValue(asset(url));
    const headers = { has: name => name.toLowerCase() === 'authorization' };
    expect(await worker.request('a', url, { headers })).toBeUndefined();
    expect(worker.fetch).not.toHaveBeenCalled();
  },
);

test.each(['/downloads/fixture.json', '/assets/private.json', '/static/js/entry.js?token=example'])(
  'arbitrary documents and links with credentials are never cached as application bundles (%#)', async path => {
    const worker = makeWorker();
    const url = 'https://keeper.example' + path;
    worker.fetch.mockResolvedValue(asset(url));
    expect(await worker.request('one', url)).toBeUndefined();
    expect(worker.fetch).not.toHaveBeenCalled();
  },
);

test.each([
  ['/map.png', 'cors'], ['/static/js/entry.js', 'cors'], ['/', 'navigate'], ['/home', 'navigate'],
])('storage denial cannot discard a successful network reply (%#)', async (path, mode) => {
  const worker = makeWorker({ storageUnavailable: true });
  worker.setScope('a', 'rqk-media-v1-first');
  const online = asset('https://keeper.example' + path);
  worker.fetch.mockResolvedValue(online);
  expect(await worker.request('a', online.url, { mode })).toBe(online);
  expect(worker.fetch).toHaveBeenCalledTimes(1);
});

test('a signed-out tab cannot open an earlier media response after the network fails', async () => {
  const worker = makeWorker();
  const url = 'https://keeper.example/private.png';
  const scope = 'rqk-media-v1-first';
  await (await worker.open(scope)).put(url, asset(url));
  worker.setScope('a', scope);
  let reject;
  worker.fetch.mockReturnValue(new Promise((resolve, fail) => { reject = fail; }));
  const reply = worker.request('a', url, { destination: 'image' });
  worker.setScope('a', '');
  reject(new Error('no connection'));
  expect(await reply).toBe(worker.networkError);
});


test.each(['/', '/static/js/entry.js', '/assets/image.png'])('private responses stay out of shared and runtime caches (%#)', async path => {
  const worker = makeWorker();
  worker.setScope('a', 'rqk-media-v1-first');
  const url = 'https://keeper.example' + path;
  const response = { ...asset(url), headers: { get: name => name === 'cache-control' ? 'private, no-store' : 'text/html' } };
  worker.fetch.mockResolvedValue(response);
  expect(await worker.request('a', url, { mode: path === '/' ? 'navigate' : 'cors' })).toBe(response);
  for (const name of ['rqk-media-v1-first', 'rqk-shell-v9', 'rqk-static-v9']) {
    expect(await (await worker.open(name)).match(url)).toBeUndefined();
    expect(await (await worker.open(name)).match('/')).toBeUndefined();
  }
});

test('a request that crosses a switch cannot add media to either cache', async () => {
  const worker = makeWorker();
  worker.setScope('a', 'rqk-media-v1-first');
  let resolve;
  worker.fetch.mockReturnValue(new Promise(done => { resolve = done; }));
  const url = 'https://keeper.example/private.png';
  const reply = worker.request('a', url, { destination: 'image' });
  worker.setScope('a', 'rqk-media-v1-second');
  const image = asset(url);
  resolve(image);
  expect(await reply).toBe(image);
  for (const name of ['rqk-media-v1-first', 'rqk-media-v1-second']) {
    expect(await (await worker.open(name)).match(url)).toBeUndefined();
  }
});

test('static bundles remain readable offline, unrelated files stay on the network', async () => {
  const worker = makeWorker();
  const url = 'https://keeper.example/static/js/app.hash.js';
  const js = asset(url);
  worker.fetch.mockResolvedValueOnce(js);
  expect(await worker.request('a', url, { destination: 'script' })).toBe(js);
  worker.fetch.mockRejectedValue(Error('offline'));
  expect(await worker.request('b', url, { destination: 'script' })).toBe(js);
  expect(await worker.request('b', 'https://keeper.example/documents/report.js')).toBeUndefined();
  expect(await worker.request('b', 'https://keeper.example/api/maps/campaign.png')).toBeUndefined();
});

test('only a same-origin, public, non-redirected home page can refresh the shared shell', async () => {
  const worker = makeWorker();
  const url = 'https://keeper.example/';
  const home = asset(url);
  worker.fetch.mockResolvedValue(home);
  await worker.request('a', url, { mode: 'navigate' });
  const cache = await worker.open('rqk-shell-v9');
  expect(await cache.match('/')).toBe(home);
  const privatePage = { ...asset(url + 'campaign'), redirected: true };
  worker.fetch.mockResolvedValue(privatePage);
  expect(await worker.request('a', url, { mode: 'navigate' })).toBe(privatePage);
  expect(await cache.match('/')).toBe(home);
});


test.each(['safe', 'vary', 'ambiguous', 'read failure', 'quota failure'])('retire old media headers without removing files (%s)', async scenario => {
  const worker = makeWorker();
  const url = 'https://keeper.example/image.png';
  const key = new Request(url, { headers: { Authorization: 'synthetic-only', Accept: 'image/png' } });
  const clean = new Request(url + '?v=2');
  let saved = key;
  const original = asset(url);
  const cache = {
    keys: async () => [key, clean],
    match: async request => {
      if (scenario === 'read failure') throw Error('blocked');
      if (scenario === 'vary' && !request.headers.has('authorization')) return null;
      return original;
    },
    matchAll: async () => scenario === 'ambiguous' ? [original, original] : [original],
    put: jest.fn(async (request, reply) => {
      if (scenario === 'quota failure') throw Error('full');
      saved = request;
    }),
    delete: jest.fn(),
  };
  await worker.retireHeaders(cache);
  expect(cache.delete).not.toHaveBeenCalled();
  if (scenario === 'safe') {
    expect(cache.put).toHaveBeenCalledTimes(1);
    expect(saved.url).toBe(url);
    expect(saved.headers.has('authorization')).toBe(false);
    expect(saved.headers.get('accept')).toBe('image/png');
    expect(cache.put.mock.calls[0][1]).toBe(original);
  } else {
    expect(saved === key).toBe(true);
  }
});
