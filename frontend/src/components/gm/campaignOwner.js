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

export function campaignOwner() {
  if (isLocalPreview()) return isReadOnlyDemo() ? 'demo' : 'preview';
  const subject = sessionSubject(getAuthToken());
  return subject ? 'user:' + subject : '';
}

export const useCampaignOwner = () => useSyncExternalStore(subscribe, campaignOwner, () => '');
