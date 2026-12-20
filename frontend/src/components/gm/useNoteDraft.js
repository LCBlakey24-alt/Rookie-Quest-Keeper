import { useLayoutEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import { campaignOwner } from './campaignOwner';

// Hosts are keyed by authenticated owner and campaign. Keep this above Live
// Play's tool switch so an ongoing save belongs to the same draft on return.
export default function useNoteDraft(campaignId, owner, setNotes, enabled = true) {
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const revision = useRef(0);
  const sending = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = enabled;
    return () => { mounted.current = false; };
  }, [enabled]);

  const current = () => mounted.current && owner === campaignOwner();

  const checkSuggestions = async (content, version, config) => {
    // This read offers possible actions. Nothing is applied by saving a note.
    try {
      const { data } = await apiClient.post(`/campaigns/${campaignId}/live-state/suggestions`, { content }, config);
      if (current() && version === revision.current && Array.isArray(data?.suggestions)) {
        setSuggestions(data.suggestions);
      }
    } catch { /* An unavailable suggestion must never turn a confirmed save into a failure. */ }
  };

  const saveNote = async () => {
    const content = draft.trim();
    if (!content || !campaignId || sending.current || !current()) return;
    if (!owner || owner === 'demo') {
      setError('Open a signed-in campaign to save notes.');
      return;
    }
    const config = { rqkExpectedAuthScope: owner.toLowerCase() };
    sending.current = true;
    setSaving(true);
    setError('');
    try {
      const response = await apiClient.post(`/campaigns/${campaignId}/ingame-notes`, { content }, config);
      if (!current()) return;
      const note = response.data;
      if (![200, 201].includes(response.status) || response.rqkOffline || note?.campaign_id !== campaignId
        || typeof note.id !== 'string' || !note.id.trim() || note.content !== content) {
        throw new Error('Incomplete note confirmation');
      }

      revision.current += 1;
      setNotes(previous => [note, ...previous.filter(item => item?.id !== note.id)]);
      setDraft(previous => previous === draft ? '' : previous);
      setSuggestions([]);
      toast.success(owner === 'preview' ? 'Note saved in preview' : 'Note saved');
      checkSuggestions(content, revision.current, config);
    } catch {
      if (current()) setError('Could not confirm the save. Your draft is still here. Check your notes before trying again.');
    } finally {
      sending.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  return { draft, setDraft, saving, saveNote, error, suggestions, setSuggestions, revision };
}
