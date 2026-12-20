import React, { useState } from 'react';
import { Check, Copy, Dices, Eye, MessageSquare, Monitor, Projector, Send, Sparkles, Table2, X } from 'lucide-react';
import { toast } from 'sonner';
import genericSecondScreenPresets from '@/data/genericSecondScreenPresets';
import { openDisplayAndReport } from '@/lib/openDisplayWindow';
import { requestDiceOpen } from '@/lib/diceOpenRequest';
import { isLocalPreview } from '@/preview/previewMode';
import PlayerDisplayDeliveryStatus from './PlayerDisplayDeliveryStatus';
import useDisplaySend from './useDisplaySend';
import './SecondScreenQuickRemote.css';

const TARGETS = [
  { id: 'standing-tv', label: 'TV / Projector', icon: Projector },
  { id: 'virtual-table', label: 'Table Screen', icon: Table2 },
];

function targetStorageKey(campaignId) {
  return 'rqk.playerDisplay.target.' + campaignId;
}

function loadTarget(campaignId) {
  try {
    const stored = localStorage.getItem(targetStorageKey(campaignId));
    if (stored === 'virtual-table') return stored;
  } catch { /* The layout preference is optional. */ }
  return 'standing-tv';
}

export default function SecondScreenQuickRemote({ campaignId }) {
  return <CampaignRemote key={campaignId} campaignId={campaignId} />;
}

function CampaignRemote({ campaignId }) {
  const [target, setTarget] = useState(() => loadTarget(campaignId));
  const [expanded, setExpanded] = useState(false);
  const [nextIndex, setNextIndex] = useState(1);
  const { sending, send } = useDisplaySend(campaignId);
  const nextPreset = genericSecondScreenPresets[nextIndex];
  const displayUrl = targetId => window.location.origin + '/player-display/' +
    encodeURIComponent(campaignId) + '?target=' + encodeURIComponent(targetId);

  const rememberTarget = targetId => {
    setTarget(targetId);
    try { localStorage.setItem(targetStorageKey(campaignId), targetId); } catch { /* preference only */ }
  };

  const publish = preset => send('title', {
    display_target: target,
    eyebrow: preset.eyebrow,
    title: preset.title,
    subtitle: preset.subtitle,
  }, 'Reveal saved to Player Display', preset.title);

  const sendBlank = () => send('blank', {
    display_target: target,
    title: 'Waiting for the GM',
    subtitle: 'The next GM reveal will appear here.',
  }, 'Blank scene saved to Player Display');

  const openDisplay = targetId => {
    // The URL selects the layout. Keep the current map or combat on screen
    // and open synchronously while the click still permits a popup.
    rememberTarget(targetId);
    openDisplayAndReport(displayUrl(targetId), toast);
  };

  const copyDisplayLink = async () => {
    const url = displayUrl(target);
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Second screen link copied');
    } catch {
      toast.info(url);
    }
  };

  const sendNext = async () => {
    if (await publish(nextPreset)) {
      // Test Screen stays a deliberate setup action when the list wraps.
      setNextIndex(index => index + 1 < genericSecondScreenPresets.length ? index + 1 : 1);
    }
  };

  return (
    <section className="rqk-remote" data-testid="generic-second-screen-quick-remote" aria-label="Player display remote">
      <header className="rqk-remote__header">
        <div>
          <span className="rqk-remote__kicker"><Monitor size={15} /> Player Display</span>
          <h1>Live Reveal Remote</h1>
        </div>
        <div className="rqk-remote__open">
          <button type="button" onClick={() => openDisplay('standing-tv')}><Projector size={16} /> Open TV</button>
          <button type="button" onClick={() => openDisplay('virtual-table')}><Table2 size={16} /> Open Table</button>
          <button type="button" onClick={copyDisplayLink}><Copy size={16} /> Copy Link</button>
        </div>
      </header>
      <PlayerDisplayDeliveryStatus campaignId={campaignId} />
      <div className="rqk-remote__layout">
        <div role="group" aria-label="Display layout" className="rqk-remote__targets">
          {TARGETS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-pressed={target === id} onClick={() => rememberTarget(id)}>
              {target === id ? <Check size={16} /> : <Icon size={16} />} {label}
            </button>
          ))}
        </div>
        <div className="rqk-remote__tools">
          <button type="button" onClick={() => publish(genericSecondScreenPresets[0])} disabled={sending}>
            <Monitor size={16} /> Test Screen
          </button>
          <button type="button" onClick={sendBlank} disabled={sending}><X size={16} /> Clear</button>
        </div>
      </div>
      <div className="rqk-remote__upcoming">
        <div aria-live="polite">
          <span className="rqk-remote__kicker"><Sparkles size={15} /> Next reveal</span>
          <h2>{nextPreset.title}</h2>
          <p>{nextPreset.subtitle}</p>
        </div>
        <div className="rqk-remote__next">
          <button type="button" className="rqk-remote__primary" onClick={sendNext} disabled={sending}>
            <Send size={16} /> {sending ? 'Sending…' : 'Send Next Reveal'}
          </button>
          <button type="button" onClick={() => setExpanded(prev => !prev)} aria-expanded={expanded} aria-controls="rqk-display-presets">
            <Eye size={16} /> {expanded ? 'Hide' : 'Show'} Presets
          </button>
        </div>
      </div>
      <div className="rqk-remote__utilities" role="group" aria-label="Session tools">
        <button type="button" onClick={() => requestDiceOpen()}><Dices size={16} /> Dice</button>
        {!isLocalPreview() && <>
          <button type="button" onClick={() => window.dispatchEvent(new Event('rook-assistant-open'))}>
            <Sparkles size={16} /> Ask Rook
          </button>
          <button type="button" onClick={() => window.dispatchEvent(new Event('rook-feedback-open'))}>
            <MessageSquare size={16} /> Feedback
          </button>
        </>}
      </div>
      <div id="rqk-display-presets" className="rqk-remote__presets" hidden={!expanded}>
        {expanded && genericSecondScreenPresets.map(preset => (
          <article key={preset.id}>
            <div>
              <span className="rqk-remote__kicker">{preset.category}</span>
              <h3>{preset.title}</h3>
              <p>{preset.subtitle}</p>
            </div>
            <button type="button" onClick={() => publish(preset)} disabled={sending} aria-label={'Send ' + preset.title}>
              <Send size={15} /> Send
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}
