import { useEffect, useMemo, useRef, useState } from 'react';
import { ALL_KINDS, FINDER_KINDS, loadCampaignList } from '@/lib/campaignRecords';

// Each mounted finder belongs to one campaign. Keep a single request per
// list even as the search opens, closes, or switches between pins and text.
export default function useCampaignFinder(campaignId, kinds) {
  const [lists, setLists] = useState({});
  const requests = useRef(new Map());
  useEffect(() => {
    if (!campaignId) return undefined;
    let active = true;
    for (const kind of kinds) {
      if (lists[kind]) continue;
      if (!requests.current.has(kind)) {
        requests.current.set(kind, loadCampaignList(campaignId, kind).catch(() => ({ failed: true })));
      }
      requests.current.get(kind).then(list => {
        if (active) setLists(previous => ({ ...previous, [kind]: list }));
      });
    }
    return () => { active = false; };
  }, [campaignId, kinds, lists]);

  const records = useMemo(() => ALL_KINDS.flatMap(kind => lists[kind]?.rows || []), [lists]);
  const pending = Boolean(campaignId) && kinds.some(kind => !lists[kind]);
  const failed = kinds.filter(kind => lists[kind]?.failed);
  const offline = kinds.filter(kind => lists[kind]?.offline);
  const labels = keys => keys.map(kind => FINDER_KINDS[kind].plural).join(', ');
  const notice = [
    failed.length ? `Could not load ${labels(failed)}.` : '',
    offline.length ? `Offline copy of ${labels(offline)}.` : '',
  ].filter(Boolean).join(' ');

  function retry() {
    const refresh = [...failed, ...offline];
    refresh.forEach(kind => requests.current.delete(kind));
    setLists(previous => {
      const next = { ...previous };
      refresh.forEach(kind => { delete next[kind]; });
      return next;
    });
  }
  return { records, lists, pending, notice, retry };
}
