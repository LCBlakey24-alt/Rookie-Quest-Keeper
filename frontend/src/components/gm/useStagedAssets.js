import { useEffect, useRef, useState } from 'react';
import { getAuthToken, sessionSubject } from '@/lib/auth';
import { isLocalPreview } from '@/preview/previewMode';

export function stagingOwner() {
  return isLocalPreview() ? 'local-preview' : sessionSubject(getAuthToken());
}

// CampaignDashboard has already loaded this GM-owned campaign. Preserve the
// existing key and array format. Unreadable libraries must never be overwritten.
function readLibrary(key) {
  try {
    const raw = localStorage.getItem(key);
    const assets = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(assets) || assets.some(item =>
      !item?.id || typeof item.name !== 'string' || typeof item.fileType !== 'string')) {
      return { assets: [], error: 'read' };
    }
    return { assets, raw, error: '' };
  } catch {
    return { assets: [], error: 'read' };
  }
}

// The parent keys this hook's component by signed-in owner and campaign.
// Keep failed writes in memory, separate from the last confirmed snapshot.
export function useStagedAssets(owner, campaignId) {
  const key = `rqk.gm.assets.${campaignId}`;
  const [library, setLibrary] = useState(() => readLibrary(key));
  const latest = useRef(library);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (library.error !== 'write' && library.error !== 'conflict') return undefined;
    const warn = event => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [library.error]);

  function show(next) {
    latest.current = next;
    setLibrary(next);
  }

  function saveAssets(change) {
    if (!mounted.current || stagingOwner() !== owner || latest.current.error === 'read') return false;
    const { assets, raw } = latest.current;
    const next = change(assets);
    try {
      if (localStorage.getItem(key) !== raw) {
        show({ assets: next, raw, error: 'conflict' });
        return false;
      }
      const saved = JSON.stringify(next);
      localStorage.setItem(key, saved);
      show({ assets: next, raw: saved, error: '' });
      return true;
    } catch {
      show({ assets: next, raw, error: 'write' });
      return false;
    }
  }

  function retry() {
    if (stagingOwner() !== owner) return;
    if (latest.current.error === 'read') show(readLibrary(key));
    else saveAssets(assets => assets);
  }

  return { assets: library.assets, storageError: library.error, saveAssets, retry };
}
