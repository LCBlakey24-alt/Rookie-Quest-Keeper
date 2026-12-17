import { waitFor } from '@testing-library/react';
import {
  STALE_ASSET_RELOAD_KEY,
  attemptStaleAssetReload,
  installStaleAssetRecovery,
  loadWithChunkRetry,
  isFailedStylesheetAsset,
  isStaleAssetError,
} from './staleAssetRecovery';

function fakeRuntime() {
  const listeners = new Map();
  const storage = new Map();
  return {
    listeners,
    sessionStorage: {
      getItem: key => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
    location: { reload: jest.fn() },
    addEventListener: jest.fn((name, handler, options) => listeners.set(`${name}:${String(options || '')}`, handler)),
    removeEventListener: jest.fn(),
  };
}

test('recognises stale JavaScript and CSS chunk failures', () => {
  expect(isStaleAssetError(new Error('Loading chunk 42 failed.'))).toBe(true);
  expect(isStaleAssetError(new Error('Loading CSS chunk 7022 failed.'))).toBe(true);
  expect(isStaleAssetError(new Error('ordinary form error'))).toBe(false);
});

test('recognises failed CRA stylesheet resources', () => {
  expect(isFailedStylesheetAsset({
    target: { tagName: 'LINK', rel: 'stylesheet', href: 'https://rookiequestkeeper.com/static/css/7022.old.chunk.css' },
  })).toBe(true);
  expect(isFailedStylesheetAsset({
    target: { tagName: 'IMG', rel: '', href: 'https://rookiequestkeeper.com/static/css/7022.old.chunk.css' },
  })).toBe(false);
});

test('reloads at most once for a stale asset', () => {
  const runtime = fakeRuntime();
  expect(attemptStaleAssetReload(new Error('Loading CSS chunk 7 failed.'), runtime)).toBe(true);
  expect(runtime.location.reload).toHaveBeenCalledTimes(1);
  expect(runtime.sessionStorage.getItem(STALE_ASSET_RELOAD_KEY)).toBe('1');

  expect(attemptStaleAssetReload(new Error('Loading CSS chunk 8 failed.'), runtime)).toBe(false);
  expect(runtime.location.reload).toHaveBeenCalledTimes(1);
});

test('installed listener catches non-bubbling stylesheet failures in capture mode', () => {
  const runtime = fakeRuntime();
  installStaleAssetRecovery(runtime);

  expect(runtime.addEventListener).toHaveBeenCalledWith('error', expect.any(Function), true);
  const onError = runtime.listeners.get('error:true');
  onError({
    target: { tagName: 'LINK', rel: 'stylesheet', href: 'https://rookiequestkeeper.com/static/css/4916.missing.chunk.css' },
  });

  expect(runtime.location.reload).toHaveBeenCalledTimes(1);
});

test('offline JS and stylesheet failures leave the current page and online retry available', () => {
  const runtime = fakeRuntime();
  runtime.navigator = { onLine: false };
  installStaleAssetRecovery(runtime);
  const missing = new Error('Loading chunk 42 failed.');
  runtime.listeners.get('unhandledrejection:')({ reason: missing });
  runtime.listeners.get('error:true')({
    target: { tagName: 'LINK', rel: 'stylesheet', href: '/static/css/42.missing.chunk.css' },
  });
  expect(runtime.location.reload).not.toHaveBeenCalled();
  expect(runtime.sessionStorage.getItem(STALE_ASSET_RELOAD_KEY)).toBeNull();
  runtime.navigator.onLine = true;
  expect(attemptStaleAssetReload(missing, runtime)).toBe(true);
  expect(runtime.location.reload).toHaveBeenCalledTimes(1);
});

test('a disconnected tool retries its import on reconnect without reloading the active route', async () => {
  const runtime = fakeRuntime();
  runtime.navigator = { onLine: false };
  const loaded = { default: () => null };
  const importer = jest.fn().mockRejectedValueOnce(new Error('Loading chunk 1255 failed.'))
    .mockResolvedValueOnce(loaded);
  const result = loadWithChunkRetry(importer, runtime);
  await waitFor(() => expect(runtime.addEventListener).toHaveBeenCalledWith('online', expect.any(Function), { once: true }));
  expect(importer).toHaveBeenCalledTimes(1);
  runtime.navigator.onLine = true;
  runtime.addEventListener.mock.calls[0][1]();
  await expect(result).resolves.toBe(loaded);
  expect(importer).toHaveBeenCalledTimes(2);
  expect(runtime.location.reload).not.toHaveBeenCalled();
});

test('a cached module can load offline and an ordinary import error is never retried', async () => {
  const runtime = fakeRuntime();
  runtime.navigator = { onLine: false };
  await expect(loadWithChunkRetry(async () => 'cached', runtime)).resolves.toBe('cached');
  const error = new Error('Component initialization failed');
  await expect(loadWithChunkRetry(() => Promise.reject(error), runtime)).rejects.toBe(error);
  expect(runtime.addEventListener).not.toHaveBeenCalled();
  expect(runtime.location.reload).not.toHaveBeenCalled();
});

test('an online CSS failure and a rejected import share the one reload guard', async () => {
  const runtime = fakeRuntime();
  runtime.navigator = { onLine: true };
  const error = new Error('Loading CSS chunk 43 failed.');
  attemptStaleAssetReload(error, runtime);
  await expect(loadWithChunkRetry(() => Promise.reject(error), runtime)).rejects.toBe(error);
  expect(runtime.location.reload).toHaveBeenCalledTimes(1);
  await loadWithChunkRetry(async () => 'loaded', runtime);
  expect(runtime.sessionStorage.getItem(STALE_ASSET_RELOAD_KEY)).toBeNull();
});
