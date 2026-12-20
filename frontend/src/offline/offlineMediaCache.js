import { getOfflineDataScope, hasPrivateQuery } from '@/offline/offlineApiCache';

const MEDIA_CACHE_VERSION = 2;
const MEDIA_FIELD_NAMES = new Set([
  'image_url', 'imageUrl', 'image',
  'attachment_url', 'attachmentUrl',
  'map_url', 'mapUrl',
  'background_url', 'backgroundUrl',
  'background_image', 'backgroundImage',
  'portrait_url', 'portraitUrl', 'portrait',
  'token_url', 'tokenUrl',
  'avatar_url', 'avatarUrl',
  'thumbnail_url', 'thumbnailUrl',
  'audio_url', 'audioUrl',
  'video_url', 'videoUrl',
  'file_url', 'fileUrl',
]);

// Encode the full, URI-escaped account ID. A short username hash can collide.
export function getOfflineMediaCacheName(scope = getOfflineDataScope()) {
  if (typeof scope !== 'string' || !/^account:[\x21-\x7e]+$/.test(scope)) return '';
  const suffix = Array.from(scope.slice(8), char => char.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  return 'rqk-media-v' + MEDIA_CACHE_VERSION + '-' + suffix;
}

function normaliseMediaUrl(value) {
  const raw = String(value || '').trim();
  if (!raw || raw.startsWith('data:') || raw.startsWith('blob:')) return '';
  try {
    const url = new URL(raw, window.location.origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    return url.href;
  } catch {
    return '';
  }
}

function looksLikeMediaUrl(value) {
  const raw = String(value || '').trim();
  return /\.(?:png|jpe?g|webp|gif|svg|avif|ico|pdf|mp3|wav|ogg|m4a|mp4|webm)(?:[?#].*)?$/i.test(raw);
}

export function extractOfflineMediaUrls(...values) {
  const urls = new Set();
  const seen = new Set();

  const visit = (value, fieldName = '', depth = 0) => {
    if (value == null || depth > 12) return;
    if (typeof value === 'string') {
      if (MEDIA_FIELD_NAMES.has(fieldName) || looksLikeMediaUrl(value)) {
        const normalised = normaliseMediaUrl(value);
        if (normalised) urls.add(normalised);
      }
      return;
    }
    if (typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach(item => visit(item, fieldName, depth + 1));
      return;
    }
    Object.entries(value).forEach(([key, child]) => visit(child, key, depth + 1));
  };

  values.forEach(value => visit(value));
  return Array.from(urls);
}

function requestForMedia(url) {
  const parsed = new URL(url, window.location.origin);
  const sameOrigin = parsed.origin === window.location.origin;
  // Media fields may be user supplied. Do not attach a session to a URL
  // from campaign content or treat an unreadable remote reply as saved.
  if (hasPrivateQuery(parsed.searchParams) || (sameOrigin && /^\/api(?:\/|$)/i.test(parsed.pathname))) {
    throw new Error('Unsupported media address.');
  }
  return new Request(parsed.href, {
    method: 'GET',
    mode: sameOrigin ? 'same-origin' : 'cors',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    cache: 'no-cache',
  });
}

export async function cacheOfflineMediaUrls(urls = [], options = {}) {
  if (typeof caches === 'undefined') {
    return { saved: [], failed: Array.from(new Set(urls.map(normaliseMediaUrl).filter(Boolean))) };
  }
  const scope = options.expectedScope || getOfflineDataScope();
  const assertScope = () => {
    if (scope !== getOfflineDataScope()) {
      const error = new Error('The signed-in account changed while downloading the offline copy.');
      error.rqkAuthScopeChanged = true;
      throw error;
    }
  };
  assertScope();
  const cacheName = getOfflineMediaCacheName(scope);
  if (!cacheName) return { saved: [], failed: Array.from(new Set(urls.filter(Boolean))) };
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
  const uniqueUrls = Array.from(new Set(urls.map(normaliseMediaUrl).filter(Boolean)));
  const cache = await caches.open(cacheName);
  const saved = [];
  const failed = [];

  for (let index = 0; index < uniqueUrls.length; index += 1) {
    assertScope();
    const url = uniqueUrls[index];
    onProgress({ completed: index, total: uniqueUrls.length, label: `Media ${index + 1} of ${uniqueUrls.length}` });
    try {
      const request = requestForMedia(url);
      const response = await fetch(request);
      assertScope();
      const policy = response?.headers?.get('cache-control') || '';
      const type = response?.headers?.get('content-type') || '';
      if (!response?.ok || response.status !== 200 || response.type === 'opaque' || response.redirected
          || /\b(?:private|no-store)\b/i.test(policy)
          || !/^(?:(?:image|audio|video)\/|application\/pdf(?:\s*;|$))/i.test(type)) {
        throw new Error('Media unavailable.');
      }
      await cache.put(url, response.clone());
      saved.push(url);
    } catch (error) {
      if (error.rqkAuthScopeChanged) throw error;
      failed.push(url);
    }
  }

  assertScope();
  onProgress({ completed: uniqueUrls.length, total: uniqueUrls.length, label: 'Media complete' });
  return { saved, failed };
}

export async function removeOfflineMediaUrls(urls = [], protectedUrls = [], scope) {
  const cacheName = getOfflineMediaCacheName(scope);
  if (!cacheName || typeof caches === 'undefined') throw new Error('Media cache unavailable.');
  const cache = await caches.open(cacheName);
  const protectedSet = new Set(protectedUrls.map(normaliseMediaUrl).filter(Boolean));
  const removable = Array.from(new Set(urls.map(normaliseMediaUrl).filter(url => url && !protectedSet.has(url))));
  await Promise.all(removable.map(url => cache.delete(url)));
}

export async function clearOfflineMediaCache() {
  const cacheName = getOfflineMediaCacheName();
  if (!cacheName || typeof caches === 'undefined') return false;
  return (await caches.delete(cacheName)) || !(await caches.has(cacheName));
}
