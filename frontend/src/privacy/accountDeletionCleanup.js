import { clearCreatorDraft } from '@/components/full-character-creator/creatorDraft';
import { clearCurrentOfflineAccountData } from '@/offline/offlineApiCache';
import { clearOfflineMediaCache } from '@/offline/offlineMediaCache';
import { clearCachedRookAiConsent } from '@/privacy/rookAiConsent';
import { setAnalyticsConsent } from '@/privacy/analyticsConsent';


// Call only after a deletion receipt matches the active session. Resolve
// all current-account keys synchronously before the first await. Another tab
// can change the active account during IndexedDB or Cache Storage cleanup.
export async function clearDeletedAccountDeviceData() {
  const results = await Promise.allSettled([
    clearCreatorDraft(),
    clearCurrentOfflineAccountData(),
    clearOfflineMediaCache(),
    clearCachedRookAiConsent(),
    setAnalyticsConsent(''),
  ]);
  return results.every(result => result.status === 'fulfilled' && result.value !== false);
}
