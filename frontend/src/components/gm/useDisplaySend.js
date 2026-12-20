import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { createDisplayState } from '@/lib/liveDisplayBus';
import { publishCampaignDisplayStateWithStatus } from '@/lib/liveDisplayPublishStatus';

// A server write and a visible screen receipt are different events. The
// delivery panel alone can confirm receipt of the current scene.
export function reportDisplaySave(result, message, description) {
  if (result?.staleAccount || result?.pendingNewer) return false;
  if (result?.remoteSynced === true) {
    toast.success(message, { description });
    return true;
  }
  if (result?.conflict) {
    toast.warning('Another display update took priority', {
      description: 'Check the current scene before sending another reveal.',
    });
  } else if ([401, 403, 404].includes(result?.error?.response?.status)) {
    toast.error('Could not update Player Display', {
      description: 'Check your sign-in and GM access to this campaign.',
    });
  } else {
    toast.warning('Remote update not confirmed', {
      description: 'Check the player screen and your connection before trying again.',
    });
  }
  return false;
}

export default function useDisplaySend(campaignId) {
  const [sending, setSending] = useState(false);
  const pending = useRef(null);
  useEffect(() => {
    setSending(false);
    return () => { pending.current = null; };
  }, [campaignId]);

  async function send(mode, payload, message, description) {
    if (!campaignId || pending.current) return false;
    const scene = createDisplayState(mode, payload);
    pending.current = scene;
    setSending(true);
    try {
      const result = await publishCampaignDisplayStateWithStatus(campaignId, scene);
      return pending.current === scene && reportDisplaySave(result, message, description);
    } catch {
      if (pending.current === scene) toast.error('Could not update Player Display');
      return false;
    } finally {
      if (pending.current === scene) {
        pending.current = null;
        setSending(false);
      }
    }
  }

  return { sending, send };
}
