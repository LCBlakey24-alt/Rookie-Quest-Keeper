import { useSyncExternalStore } from 'react';
import { AUTH_TOKEN_KEY, getAuthToken, sessionSubject } from '@/lib/auth';
import { isLocalPreview, isReadOnlyDemo } from '@/preview/previewMode';

function subscribe(refresh) {
  const check = event => { if (!event.key || event.key === AUTH_TOKEN_KEY) refresh(); };
  window.addEventListener('rqk:auth-scope-changed', refresh);
  window.addEventListener('storage', check);
  return () => {
    window.removeEventListener('rqk:auth-scope-changed', refresh);
    window.removeEventListener('storage', check);
  };
}

export function tableOwner() {
  if (isLocalPreview()) return isReadOnlyDemo() ? 'demo' : 'preview';
  const subject = sessionSubject(getAuthToken());
  return subject ? 'user:' + subject : '';
}

export const useTableOwner = () => useSyncExternalStore(subscribe, tableOwner, () => '');

export function validTable(table) {
  return typeof table?.id === 'string' && Boolean(table.id)
    && typeof table.name === 'string' && Boolean(table.name.trim())
    && ['category', 'description', 'die', 'source', 'editionLabel'].every(field =>
      table[field] == null || typeof table[field] === 'string')
    && Array.isArray(table.entries)
    && table.entries.every(row => row && typeof row === 'object' &&
      (!row.cells || Object.values(row.cells).every(value => value == null || typeof value !== 'object')))
    && (!table.columns || (Array.isArray(table.columns) && table.columns.every(column => typeof column === 'string')));
}

function validateDrafts(drafts) {
  if (!Array.isArray(drafts) || !drafts.every(row => row?.localOnly === true && validTable(row))) {
    throw new Error('Unreadable device drafts');
  }
  return drafts;
}

// A draft is private to the exact signed-in account and campaign. Never adopt
// old campaign-only storage just because a request failed or returned a cache.
export function tableDraftStore(owner, campaignId) {
  const key = 'rqk.liveRollTables.v2.' + JSON.stringify([owner, campaignId]);
  const previousKey = 'rqk.liveRollTables.' + campaignId;
  const blockedKey = key + '.denied';
  let raw;
  let recovered = [];
  let denied = false;
  try { denied = localStorage.getItem(blockedKey) === '1'; } catch { /* memory only */ }

  function authorised() {
    return !denied && owner.startsWith('user:') && owner === tableOwner();
  }

  function read(checkLegacy) {
    if (!authorised()) return { drafts: [] };
    try {
      const value = localStorage.getItem(key);
      const record = value === null ? { drafts: [], recovered: [] } : JSON.parse(value);
      if (!Array.isArray(record.recovered) || !record.recovered.every(id => typeof id === 'string')) throw new Error();
      const drafts = validateDrafts(record.drafts);
      recovered = record.recovered;
      raw = value;
      let legacy = [];
      if (checkLegacy) {
        try {
          const previous = localStorage.getItem(previousKey);
          if (previous !== null) {
            legacy = validateDrafts(JSON.parse(previous)).filter(item => !recovered.includes(item.id));
            if (legacy.some(item => !item.id.startsWith('local-') ||
              (item.campaign_id && item.campaign_id !== campaignId))) throw new Error();
          }
        } catch { return { drafts, warning: 'Earlier drafts could not be read. They remain on this device.' }; }
      }
      return { drafts, legacy };
    } catch {
      raw = undefined;
      return { drafts: [], warning: 'Device drafts are unavailable. Refresh before saving a local copy.' };
    }
  }

  return {
    read,
    get denied() { return denied; },
    setDenied(value) {
      denied = value;
      if (!owner.startsWith('user:')) return;
      try {
        if (value) localStorage.setItem(blockedKey, '1');
        else localStorage.removeItem(blockedKey);
      } catch { /* Keep the in-memory access decision. */ }
    },
    save(drafts, imported = []) {
      if (!authorised() || raw === undefined) return false;
      try {
        // Never replace another tab's changes or a damaged/unreadable snapshot.
        if (localStorage.getItem(key) !== raw || localStorage.getItem(blockedKey) === '1') return false;
        const nextIds = [...recovered, ...imported.map(row => row.id)];
        const next = JSON.stringify({ drafts: validateDrafts(drafts), recovered: nextIds });
        localStorage.setItem(key, next);
        raw = next;
        recovered = nextIds;
        return true;
      } catch { return false; }
    },
  };
}
