import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';

import { requestDiceOpen } from '@/lib/diceOpenRequest';
import HexWheel from '@/components/hex-sheet/HexWheel';
import { SLOT } from '@/components/hex-sheet/hexGeometry';
import '@/components/hex-sheet/hexSheet.css';

/* Where each place sits on the ring, reading clockwise from the upper left. */
const SLOT_ORDER = [SLOT.UPPER_LEFT, SLOT.UPPER_RIGHT, SLOT.RIGHT, SLOT.LOWER_RIGHT, SLOT.LOWER_LEFT, SLOT.LEFT];

function openDice() {
  requestDiceOpen();
}

/**
 * Home's hub: the character sheet's wheel, one wedge per place in the app.
 * Each wedge shows its count (or a short mark) in the middle and its name
 * on the rim, and opens that page; the centre hexagon opens the dice.
 *
 * On tablet and desktop a panel beside the wheel shows the wedge being
 * looked at (turned to the top, hovered or focused): a short summary, the
 * latest few records and the main action. Phones hide the panel.
 *
 * @param {{ id: string, label: string, value: string|number, to: string, ariaLabel: string,
 *   title?: string, summary?: string, action?: string,
 *   items?: { id: string, title: string, text?: string, to: string }[], emptyText?: string }[]} props.places
 *   at most six, in reading order
 */
export default function HomeHubWheel({ places }) {
  const navigate = useNavigate();
  const shown = places.slice(0, 6);
  const [previewId, setPreviewId] = useState(shown[0]?.id);
  const preview = shown.find((place) => place.id === previewId) || shown[0];
  const items = preview?.items || [];

  return (
    <div className="rqk-home-hub-layout">
      <div className="rqk-home-hub" data-testid="home-hub-wheel">
        <HexWheel
          variant="stat"
          glowingFrame
          turnable
          viewKey="home"
          label="Go to"
          onPreview={setPreviewId}
          wedges={shown.map((place, index) => ({
            id: place.id,
            slot: SLOT_ORDER[index],
            label: place.label,
            edgeLabel: place.label,
            value: String(place.value),
            ariaLabel: place.ariaLabel,
            active: place.id === preview?.id,
            onSelect: () => navigate(place.to),
          }))}
          centre={{ label: 'D20', icon: 'd20', ariaLabel: 'Open the dice roller', onSelect: openDice }}
        />
      </div>
      {preview && (
        <section className="rqk-home-hub-panel" aria-live="polite" aria-labelledby="rqk-home-hub-panel-title" data-testid="home-hub-panel">
          <div className="rqk-home-hub-panel-head">
            <h3 id="rqk-home-hub-panel-title">{preview.title || preview.label}</h3>
            {typeof preview.value === 'number' && <span className="rqk-home-hub-panel-count">{preview.value}</span>}
          </div>
          {preview.summary && <p className="rqk-home-hub-panel-summary">{preview.summary}</p>}
          {items.length > 0 ? (
            <ul className="rqk-home-hub-panel-list">
              {items.slice(0, 4).map((item) => (
                <li key={item.id}>
                  <Link to={item.to}>
                    <strong>{item.title}</strong>
                    {item.text && <span>{item.text}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          ) : preview.emptyText ? (
            <p className="rqk-home-hub-panel-empty">{preview.emptyText}</p>
          ) : null}
          <Link to={preview.to} className="rqk-home-hub-panel-action" data-testid="home-hub-panel-action">
            {preview.action || `Open ${preview.label}`} <ArrowRight size={16} aria-hidden="true" />
          </Link>
          <p className="rqk-home-hub-panel-hint">Turn the wheel or point at a section to see it here.</p>
        </section>
      )}
    </div>
  );
}
