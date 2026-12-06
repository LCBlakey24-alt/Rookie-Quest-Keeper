import React from 'react';
import { Check, Lock, LockOpen } from 'lucide-react';

import WheelNotches from '@/components/hex-sheet/WheelNotches';
import { CASE_RADIUS } from '@/components/hex-sheet/hexGeometry';
import './CreatorHubWheel.css';

/*
 * The character creator's hub: one wedge for each part of the character,
 * drawn as the site's standard wheel (round case, fine outer ring and ruler
 * notches). Tapping a wedge opens that part's page; a finished part lights
 * its wedge. When every wedge is lit the centre shows a lock and "Create
 * character". Pressing it unlocks: the notch ring clicks round, the lock
 * opens, then the wedges slide straight out like a lock opening and the
 * sheet opens. Nothing rotates the labels, so no text turns upside down.
 */

const RING_OUTER = 84;
const RING_INNER = 41;
const CORE = 35;
const PROGRESS_RADIUS = CASE_RADIUS - 2.2;
const MARK_RADIUS = RING_OUTER - 2;

const polar = (degrees, radius) => {
  const radians = ((degrees - 90) * Math.PI) / 180;
  return [radius * Math.cos(radians), radius * Math.sin(radians)];
};
const fixed = (n) => Number(n.toFixed(2));
const hexPoints = (radius) => [0, 1, 2, 3, 4, 5]
  .map((index) => polar(60 * index, radius).map(fixed).join(','))
  .join(' ');

/** A wedge's tap area: the ring between the inner and outer radius. */
export function wedgePath(index, count, outer = RING_OUTER, inner = RING_INNER) {
  const step = 360 / count;
  const start = index * step - step / 2;
  const end = start + step;
  const large = step > 180 ? 1 : 0;
  const [ax, ay] = polar(start, outer).map(fixed);
  const [bx, by] = polar(end, outer).map(fixed);
  const [cx, cy] = polar(end, inner).map(fixed);
  const [dx, dy] = polar(start, inner).map(fixed);
  return `M ${ax} ${ay} A ${outer} ${outer} 0 ${large} 1 ${bx} ${by} L ${cx} ${cy} A ${inner} ${inner} 0 ${large} 0 ${dx} ${dy} Z`;
}

/** A short arc along the rim of a wedge (its "lit" mark). */
function rimArc(index, count, radius = MARK_RADIUS, inset = 3) {
  const step = 360 / count;
  const [ax, ay] = polar(index * step - step / 2 + inset, radius).map(fixed);
  const [bx, by] = polar(index * step + step / 2 - inset, radius).map(fixed);
  return `M ${ax} ${ay} A ${radius} ${radius} 0 0 1 ${bx} ${by}`;
}

const STATE_WORDS = { done: 'done', default: 'ready to check', todo: 'to do' };

function shorten(text, max = 12) {
  const value = String(text || '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/**
 * @param {object} props
 * @param {{id: string, label: string, icon: Function, state: 'done'|'default'|'todo', summary?: string}[]} props.items
 * @param {(id: string) => void} props.onOpen
 * @param {boolean} props.ready     every part is complete and the character can be saved
 * @param {() => void} props.onComplete
 * @param {'idle'|'unlocking'|'opening'} [props.phase]
 * @param {string} [props.name]
 * @param {string} [props.completeLabel]
 */
export default function CreatorHubWheel({ items, onOpen, ready, onComplete, phase = 'idle', name = '', completeLabel = 'Create character' }) {
  const count = items.length;
  const doneCount = items.filter((item) => item.state === 'done').length;
  const busy = phase !== 'idle';
  // The centre opens the first part still to do, else the first one not yet checked.
  const nextPart = items.find((item) => item.state === 'todo') || items.find((item) => item.state !== 'done');
  const progress = count ? doneCount / count : 0;
  const circumference = 2 * Math.PI * PROGRESS_RADIUS;
  const [firstWord, ...restWords] = completeLabel.split(' ');

  const pressCentre = () => {
    if (busy) return;
    if (ready) onComplete?.();
    else if (nextPart) onOpen?.(nextPart.id);
  };

  const keyActivate = (event, action) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      action();
    }
  };

  return (
    <div className={`creator-hub${ready ? ' is-ready' : ''} is-${phase}`} data-testid="creator-hub">
      <svg className="creator-hub__svg" viewBox="-97 -97 194 194" role="group" aria-label="Character parts">
        <defs>
          <filter id="creator-hub-soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="2.6" /></filter>
          <clipPath id="creator-hub-core-clip"><polygon points={hexPoints(CORE)} /></clipPath>
        </defs>

        <g className="creator-hub__frame">
          <circle className="creator-hub__case" r={CASE_RADIUS} />
          <g className="creator-hub__notches"><WheelNotches /></g>
          {/* Progress: an ember arc round the inside of the case. */}
          <circle className="creator-hub__track" r={PROGRESS_RADIUS} />
          <circle
            className="creator-hub__progress"
            r={PROGRESS_RADIUS}
            strokeDasharray={`${fixed(circumference * progress)} ${fixed(circumference)}`}
            transform="rotate(-90)"
            data-testid="creator-hub-progress"
          />
          <circle className="creator-hub__inner-rim" r={RING_INNER} />
        </g>

        <g className="creator-hub__ring">
          {items.map((item, index) => {
            const step = 360 / count;
            const angle = step * index;
            const [lx, ly] = polar(angle, (RING_OUTER + RING_INNER) / 2 + 0.5).map(fixed);
            const [ox, oy] = polar(angle, 40).map(fixed);
            const [hx, hy] = polar(angle, 1.6).map(fixed);
            const [ax, ay] = polar(angle + step / 2, RING_INNER).map(fixed);
            const [bx, by] = polar(angle + step / 2, RING_OUTER).map(fixed);
            const Icon = item.icon;
            const word = STATE_WORDS[item.state] || 'to do';
            return (
              <g
                key={item.id}
                className={`creator-hub__wedge is-${item.state}`}
                role="button"
                tabIndex={busy ? -1 : 0}
                aria-label={`${item.label}${item.summary ? `: ${item.summary}` : ''}, ${word}`}
                data-testid={`creator-hub-${item.id}`}
                style={{ '--hub-dx': `${ox}px`, '--hub-dy': `${oy}px`, '--hub-hx': `${hx}px`, '--hub-hy': `${hy}px`, '--hub-order': index }}
                onClick={() => !busy && onOpen?.(item.id)}
                onKeyDown={(event) => keyActivate(event, () => !busy && onOpen?.(item.id))}
              >
                <path className="creator-hub__face" d={wedgePath(index, count)} />
                <line className="creator-hub__divider" x1={ax} y1={ay} x2={bx} y2={by} aria-hidden="true" />
                <path className="creator-hub__mark" d={rimArc(index, count)} aria-hidden="true" />
                {Icon && <Icon className="creator-hub__icon" x={lx - 5} y={ly - 20} width={10} height={10} aria-hidden="true" />}
                <text className="creator-hub__label" x={lx} y={ly + 1.5} textAnchor="middle" aria-hidden="true">{item.label}</text>
                <text className="creator-hub__summary" x={lx} y={ly + 12} textAnchor="middle" aria-hidden="true">
                  {item.state === 'todo' ? 'To do' : shorten(item.summary || 'Done')}
                </text>
                {item.state === 'done' && (
                  <g className="creator-hub__tick" transform={`translate(${fixed(lx + 9)} ${fixed(ly - 17)})`} aria-hidden="true">
                    <circle r="3.2" />
                    <Check x={-2.2} y={-2.2} width={4.4} height={4.4} strokeWidth={3.4} />
                  </g>
                )}
              </g>
            );
          })}
        </g>

        <g
          className="creator-hub__centre"
          role="button"
          tabIndex={busy ? -1 : 0}
          aria-label={ready ? completeLabel : `${doneCount} of ${count} parts done. Open the next part`}
          data-testid="creator-hub-centre"
          onClick={pressCentre}
          onKeyDown={(event) => keyActivate(event, pressCentre)}
        >
          <polygon className="creator-hub__core" points={hexPoints(CORE)} />
          <polygon className="creator-hub__core-glow" points={hexPoints(CORE)} clipPath="url(#creator-hub-core-clip)" filter="url(#creator-hub-soft)" />
          {ready ? (
            <>
              {phase === 'idle'
                ? <Lock className="creator-hub__lock" x={-5} y={-25} width={10} height={10} aria-hidden="true" />
                : <LockOpen className="creator-hub__lock is-open" x={-5} y={-25} width={10} height={10} aria-hidden="true" />}
              <text className="creator-hub__core-title" x="0" y="-4" textAnchor="middle" aria-hidden="true">{phase === 'opening' ? 'Opening' : firstWord}</text>
              <text className="creator-hub__core-title" x="0" y="8" textAnchor="middle" aria-hidden="true">{phase === 'opening' ? 'sheet…' : restWords.join(' ')}</text>
              <text className="creator-hub__core-kicker" x="0" y="21" textAnchor="middle" aria-hidden="true">{shorten(name || 'Your hero', 16)}</text>
            </>
          ) : (
            <>
              <text className="creator-hub__core-kicker" x="0" y="-14" textAnchor="middle" aria-hidden="true">{shorten(name || 'New hero', 16)}</text>
              <text className="creator-hub__core-count" x="0" y="5" textAnchor="middle" aria-hidden="true">{doneCount}<tspan className="creator-hub__core-of">/{count}</tspan></text>
              <text className="creator-hub__core-hint" x="0" y="19" textAnchor="middle" aria-hidden="true">{nextPart ? `Next: ${nextPart.label}` : 'Tap a part'}</text>
            </>
          )}
        </g>
      </svg>
      <p className="creator-hub__status" role="status" aria-live="polite">
        {phase === 'opening' ? 'Saving your character…' : ready ? `All parts done. Press the centre to ${completeLabel.toLowerCase()}.` : `${doneCount} of ${count} parts done.`}
      </p>
    </div>
  );
}
