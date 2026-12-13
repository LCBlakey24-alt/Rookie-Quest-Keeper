import React, { useEffect, useRef, useState } from 'react';
import './LiveActiveQuests.css';
import { ArrowRight, BookOpen, Check, Pin, Undo2 } from 'lucide-react';
import apiClient from '@/lib/apiClient';
import { activeQuestSummaries, hasOpenQuests } from '@/components/gm/activeQuestSummary';

/**
 * The quests in play, on Live Play's Run screen: what to do next on each,
 * how far along it is, and what it is linked to. "Run quest" opens the
 * quest runner already focused on that quest.
 *
 * The one change allowed here is ticking off the next objective, and only
 * after the GM confirms it; the last tick can be undone. Everything else
 * about a quest is changed in the quest runner.
 */
export default function LiveActiveQuests({ campaignId, onOpenQuests }) {
  const [state, setState] = useState({ status: 'loading', quests: [] });
  const [confirming, setConfirming] = useState('');
  const [saving, setSaving] = useState('');
  const [lastDone, setLastDone] = useState(null);
  const [error, setError] = useState('');
  // Replies from a save started in another campaign must not land here.
  const currentCampaign = useRef(campaignId);
  currentCampaign.current = campaignId;

  useEffect(() => {
    setLastDone(null);
    setError('');
    setConfirming('');
    if (!campaignId) return undefined;
    let cancelled = false;
    apiClient.get(`/campaigns/${campaignId}/quests`)
      .then((response) => {
        if (cancelled) return;
        const rows = Array.isArray(response.data) ? response.data : (response.data?.quests || []);
        setState({ status: 'ready', quests: rows });
      })
      .catch(() => { if (!cancelled) setState({ status: 'failed', quests: [] }); });
    return () => { cancelled = true; };
  }, [campaignId]);

  if (state.status !== 'ready') return null;
  const active = activeQuestSummaries(state.quests);
  if (!active.length && !hasOpenQuests(state.quests)) return null;

  const focus = (questId) => {
    try { localStorage.setItem(`gm.liveQuestFocus.${campaignId}`, questId); } catch { /* storage blocked */ }
    onOpenQuests?.();
  };

  const setObjective = async (questId, objectiveId, status) => {
    setSaving(questId);
    setError('');
    try {
      const response = await apiClient.put(
        `/campaigns/${campaignId}/quests/${questId}/objectives/${objectiveId}`, { status },
      );
      if (currentCampaign.current !== campaignId) return false;
      if (response?.data?.id) {
        setState(prev => ({ ...prev, quests: prev.quests.map(quest => (quest.id === questId ? response.data : quest)) }));
      }
      return true;
    } catch {
      // The save may have landed even though the reply failed, so re-read
      // the quests and report what actually happened.
      try {
        const reread = await apiClient.get(`/campaigns/${campaignId}/quests`);
        if (currentCampaign.current !== campaignId) return false;
        const rows = Array.isArray(reread.data) ? reread.data : (reread.data?.quests || []);
        setState(prev => ({ ...prev, quests: rows }));
        const saved = rows.find(quest => quest.id === questId)?.objectives
          ?.find(objective => objective.id === objectiveId);
        if (saved && saved.status === status) return true;
        setError('Could not update that objective. Nothing was changed; try again or use Run quest.');
      } catch {
        if (currentCampaign.current !== campaignId) return false;
        setError('Could not confirm whether that objective was updated. Check it in Run quest before trying again.');
      }
      return false;
    } finally {
      setSaving('');
    }
  };

  const markDone = async (quest) => {
    setConfirming('');
    const ok = await setObjective(quest.id, quest.nextId, 'completed');
    if (ok) setLastDone({ questId: quest.id, objectiveId: quest.nextId, title: quest.next, previous: quest.nextStatus || 'upcoming' });
  };

  const undo = async () => {
    if (!lastDone) return;
    const ok = await setObjective(lastDone.questId, lastDone.objectiveId, lastDone.previous);
    if (ok) setLastDone(null);
  };

  return (
    <section className="rqk-live-quests" aria-labelledby="rqk-live-quests-title" data-testid="live-active-quests">
      <div className="rqk-live-quests__head">
        <p className="rqk-live-quests__eyebrow"><BookOpen size={14} aria-hidden="true" /> In play</p>
        <h3 id="rqk-live-quests-title">{active.length ? 'Active quests' : 'No quest is active'}</h3>
      </div>
      {lastDone && (
        <p className="rqk-live-quests__status" role="status">
          Done: {lastDone.title}
          <button type="button" className="rqk-live-quests__link" onClick={undo} disabled={Boolean(saving)}>
            <Undo2 size={14} aria-hidden="true" /> Undo
          </button>
        </p>
      )}
      {error && <p className="rqk-live-quests__error" role="alert">{error}</p>}
      {active.length ? (
        <ul className="rqk-live-quests__list">
          {active.map((quest) => (
            <li key={quest.id} className="rqk-live-quests__item">
              <div className="rqk-live-quests__copy">
                <strong>{quest.pinned && <Pin size={13} aria-label="Pinned" />} {quest.title}</strong>
                {quest.next && <span className="rqk-live-quests__next">Next: {quest.next}</span>}
                <span className="rqk-live-quests__meta">{[quest.progress, ...quest.links].join(' · ')}</span>
              </div>
              <div className="rqk-live-quests__actions">
                {quest.nextId && confirming !== quest.id && (
                  <button
                    type="button" className="rqk-live-quests__done"
                    onClick={() => setConfirming(quest.id)} disabled={saving === quest.id}
                    aria-label={`Mark done: ${quest.next}`}
                  ><Check size={15} aria-hidden="true" /> Done</button>
                )}
                {quest.nextId && confirming === quest.id && (
                  <span className="rqk-live-quests__confirm" role="group" aria-label={`Confirm ${quest.next} is done`}>
                    <button type="button" className="rqk-live-quests__done rqk-live-quests__done--confirm" onClick={() => markDone(quest)}>
                      Confirm done
                    </button>
                    <button type="button" className="rqk-live-quests__cancel" onClick={() => setConfirming('')}>Cancel</button>
                  </span>
                )}
                <button type="button" className="rqk-live-quests__run" onClick={() => focus(quest.id)} data-testid={`live-run-quest-${quest.id}`}>
                  Run quest <ArrowRight size={15} aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rqk-live-quests__empty">
          Mark a quest active or pin it to keep it here.{' '}
          <button type="button" className="rqk-live-quests__link" onClick={() => onOpenQuests?.()}>Open quests</button>
        </p>
      )}
    </section>
  );
}
