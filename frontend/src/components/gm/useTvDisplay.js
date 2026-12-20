import { useEffect } from 'react';
import apiClient from '@/lib/apiClient';
import { isDisplaySnapshot, isNewerState, isOfflineResponse } from '@/lib/liveDisplayBus';

const TV_POLL_MS = 2500;

function validSnapshot(data, previous) {
  const next = data?.state;
  if (!next || typeof next.campaign_id !== 'string' || !next.campaign_id) return false;
  if (previous && next.campaign_id !== previous.campaign_id) return false;
  if (data.party !== undefined && (!Array.isArray(data.party) || data.party.some(row => !row || typeof row !== 'object'))) return false;
  // A new campaign has no saved scene or timestamp yet.
  if (!next.updated_at && !next.sync_id && next.mode === 'blank') {
    return !previous?.updated_at && next.payload && !Array.isArray(next.payload) && typeof next.payload === 'object';
  }
  return isDisplaySnapshot(next, next.campaign_id) && (!previous?.updated_at || isNewerState(next, previous));
}

/** A slow response can still be useful. Cap overlap and ignore any response
 * overtaken by a completed read. A revoked code stays blank until replaced. */
export function useTvDisplay(tvCode, onScene, setStatus) {
  useEffect(() => {
    if (!tvCode) return undefined;
    let stopped = false;
    let issued = 0;
    let settled = 0;
    let inFlight = 0;
    let previous = null;
    const read = async () => {
      if (stopped || inFlight >= 2) return;
      const request = ++issued;
      inFlight += 1;
      try {
        const response = await apiClient.post('/tv/display-state', { code: tvCode });
        if (stopped || request < settled) return;
        if (isOfflineResponse(response) || !validSnapshot(response?.data, previous)) {
          throw new Error('Invalid player display response');
        }
        previous = response.data.state;
        onScene(previous, response.data.party || []);
        setStatus('synced');
      } catch (error) {
        if (stopped) return;
        if ([401, 403, 404].includes(error?.response?.status)) {
          stopped = true;
          window.clearInterval(timer);
          onScene({ mode: 'blank', payload: {} }, []);
          setStatus('denied');
        } else if (request > settled) {
          setStatus('offline');
        }
      } finally {
        inFlight -= 1;
        settled = Math.max(settled, request);
      }
    };
    const wake = () => {
      if (document.visibilityState !== 'hidden') read();
    };
    const timer = window.setInterval(wake, TV_POLL_MS);
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    read();
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    };
  }, [tvCode, onScene, setStatus]);
}
