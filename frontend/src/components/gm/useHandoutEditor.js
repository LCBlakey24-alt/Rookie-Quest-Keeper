import React, { useState } from 'react';
import { toast } from 'sonner';
import { useHandoutAttachment } from './useHandoutAttachment';
import { campaignOwner } from './campaignOwner';
import { deleteHandout, handoutDraft, writeHandout } from './handoutWrites';

const denied = error => [401, 403].includes(error?.response?.status);
const stale = error => [404, 409].includes(error?.response?.status);

export function useHandoutEditor(workspace) {
  const { campaignId, owner, alive, lock, pending, setPending, offline, setHandouts, setNotice } = workspace;
  const [original, setOriginal] = useState(null);
  const [draft, setDraft] = useState(handoutDraft);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const current = () => alive.current && owner && owner === campaignOwner();
  const attachment = useHandoutAttachment(setDraft, current, lock);
  const blocked = offline || Boolean(pending) || !owner || owner === 'demo';
  const open = (item = {}) => {
    if (blocked || conflict || original || lock.current || !current()) return;
    setNotice(null);
    setError('');
    setConflict(false);
    setOriginal(item);
    setDraft(handoutDraft(item));
  };
  const close = () => {
    attachment.reset();
    setOriginal(null);
    setDraft(handoutDraft());
    setConflict(false);
    setError('');
  };
  const reload = () => {
    if (lock.current || !current()) return;
    if (original && !window.confirm('Discard this draft and load the latest saved handouts?')) return;
    close();
    workspace.retry();
  };
  const finish = () => {
    lock.current = false;
    if (!alive.current) return;
    setPending('');
    setSaving(false);
  };

  const save = async () => {
    if (attachment.active.current || attachment.error || !original || !draft.title.trim() || blocked || conflict || lock.current || !current()) return;
    lock.current = true;
    setSaving(true);
    setPending(true);
    setNotice(null);
    setError('');
    try {
      const saved = await writeHandout(campaignId, owner, draft, original);
      if (!current()) return;
      if (!original.id && workspace.handouts.some(item => item.id === saved.id)) throw new Error();
      setHandouts(items => original.id
        ? items.map(item => item.id === saved.id ? { ...item, ...saved } : item)
        : [saved, ...items]);
      close();
      // A confirmed edit marks current recipients' copies unread. Former
      // players keep their own status, so fetch counts instead of guessing.
      if (original.id && (original.delivery_status?.length || original.shared_with?.length || saved.shared_with?.length)) {
        workspace.retry();
      }
      toast.success(owner === 'preview' ? 'Saved in this preview' : original.id ? 'Handout updated' : 'Handout created');
    } catch (failure) {
      if (!current()) return;
      if (denied(failure)) return workspace.deny();
      setConflict(stale(failure));
      setError(stale(failure)
        ? 'This handout changed or was removed. Copy your draft before reloading.'
        : 'Save unconfirmed. Your draft is still here. Check the campaign before retrying.');
    } finally {
      finish();
    }
  };

  const remove = async item => {
    if (blocked || conflict || original || lock.current || !current()) return false;
    if (!window.confirm(`Delete “${item.title}” and all player copies, including saved copies? This cannot be undone.`)) return false;
    lock.current = true;
    setPending(true);
    setNotice(null);
    try {
      await deleteHandout(campaignId, owner, item);
      if (!current()) return false;
      setHandouts(items => items.filter(entry => entry.id !== item.id));
      toast.success(owner === 'preview' ? 'Removed from this preview' : 'Handout deleted');
      return true;
    } catch (failure) {
      if (!current()) return false;
      if (denied(failure)) workspace.deny();
      else {
        setConflict(stale(failure));
        toast.error(stale(failure)
          ? 'This handout changed or was removed. Reload before deleting.'
          : 'Deletion unconfirmed. Check the campaign before trying again.');
      }
      return false;
    } finally {
      finish();
    }
  };

  return {
    original, draft, setDraft, saving, error, conflict, reload, save, remove,
    attachment, canSave: !blocked && !conflict && !attachment.reading && !attachment.error && Boolean(draft.title.trim()),
    blocked, canOpen: !blocked && !original && !conflict,
    openCreate: () => open(), openEdit: open, close,
  };
}

export function HandoutEditStatus({ editor }) {
  if (editor.attachment.reading) return <div role="status">Reading file…</div>;
  if (editor.attachment.error) return (
    <div role="alert">
      {editor.attachment.error}
      <button type="button" style={reloadStyle} onClick={editor.attachment.reset}>Keep current draft</button>
    </div>
  );
  if (editor.error) return (
    <div role="alert">
      {editor.error}
      <button type="button" style={reloadStyle} onClick={editor.reload}>Reload handouts</button>
    </div>
  );
  if (editor.conflict) return <button type="button" style={reloadStyle} onClick={editor.reload}>Reload handouts</button>;
  if (editor.original?.id) return (
    <p style={{ margin: 0, fontSize: 13 }}>
      Saving also updates copies held by current players who have already received this entry.
    </p>
  );
  return null;
}

const reloadStyle = {
  minHeight: 44, padding: '6px 10px', color: 'var(--guild-text)', background: 'var(--guild-panel)',
  border: '1px solid var(--guild-field-line)', cursor: 'pointer',
};
