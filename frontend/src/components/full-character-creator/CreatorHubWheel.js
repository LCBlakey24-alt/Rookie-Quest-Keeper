import React from 'react';
import { Check } from 'lucide-react';

import './CreatorHubWheel.css';

/*
 * The character creator's hub: one wedge for each part of the character.
 * Tapping a wedge opens that part's page; a finished part lights its wedge.
 * When every wedge is lit the centre becomes "Create character": pressing it
 * spins the wheel, the wedges spread open and the sheet is saved and opened.
 */

const OUTER = 98;
const INNER = 52;
const GAP_DEGREES = 1.6;
const CORE = 44;

const polar = (degrees, radius) => {
  const radians = ((degrees - 90) * Math.PI) / 180;
  return [radius * Math.cos(radians), radius * Math.sin(radians)];
};
const fixed = (n) => Number(n.toFixed(2));
const hexPoints = (radius) => [0, 1, 2, 3, 4, 5]
  .map((index) => polar(60 * index, radius).map(fixed).join(','))
  .join(' ');

export function wedgePath(index, count, outer = OUTER, inner = INNER) {
  const step = 360 / count;
  const start = index * step - step / 2 + GAP_DEGREES / 2;
  const end = start + step - GAP_DEGREES;
  const large = end - start > 180 ? 1 : 0;
  const [ax, ay] = polar(start, outer).map(fixed);
  const [bx, by] = polar(end, outer).map(fixed);
  const [cx, cy] = polar(end, inner).map(fixed);
  const [dx, dy] = polar(start, inner).map(fixed);
  return `M ${ax} ${ay} A ${outer} ${outer} 0 ${large} 1 ${bx} ${by} L ${cx} ${cy} A ${inner} ${inner} 0 ${large} 0 ${dx} ${dy} Z`;
}

const STATE_WORDS = { done: 'done', default: 'ready to check', todo: 'to do' };

function shorten(text, max = 13) {
  const value = String(text || '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/**
 * @param {object} props
 * @param {{id: string, label: string, icon: Function, state: 'done'|'default'|'todo', summary?: string}[]} props.items
 * @param {(id: string) => void} props.onOpen
 * @param {boolean} props.ready     every part is complete and the character can be saved
 * @param {() => void} props.onComplete
 * @param {'idle'|'spinning'|'opening'} [props.phase]
 * @param {string} [props.name]
 * @param {string} [props.completeLabel]
 */
export default function CreatorHubWheel({ items, onOpen, ready, onComplete, phase = 'idle', name = '', completeLabel = 'Create character' }) {
  const count = items.length;
  const doneCount = items.filter((item) => item.state === 'done').length;
  const busy = phase !== 'idle';
  // The centre opens the first part still to do, else the first one not yet checked.
  const firstTodo = items.find((item) => item.state === 'todo') || items.find((item) => item.state !== 'done');

  const pressCentre = () => {
    if (busy) return;
    if (ready) onComplete?.();
    else if (firstTodo) onOpen?.(firstTodo.id);
  };

  const keyActivate = (event, action) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      action();
    }
  };

  return (
    <div className={`creator-hub${ready ? ' is-ready' : ''} is-${phase}`} data-testid="creator-hub">
      <svg className="creator-hub__svg" viewBox="-112 -112 224 224" role="group" aria-label="Character parts">
        <defs>
          <filter id="creator-hub-soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3" /></filter>
          <clipPath id="creator-hub-core-clip"><polygon points={hexPoints(CORE)} /></clipPath>
        </defs>
        <circle className="creator-hub__case" r={OUTER + 6} />
        <g className="creator-hub__ring">
          {items.map((item, index) => {
            const angle = (360 / count) * index;
            const [lx, ly] = polar(angle, (OUTER + INNER) / 2).map(fixed);
            const [ox, oy] = polar(angle, 46).map(fixed);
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
                style={{ '--hub-dx': `${ox}px`, '--hub-dy': `${oy}px`, '--hub-order': index }}
                onClick={() => !busy && onOpen?.(item.id)}
                onKeyDown={(event) => keyActivate(event, () => !busy && onOpen?.(item.id))}
              >
                <path className="creator-hub__face" d={wedgePath(index, count)} />
                {Icon && <Icon className="creator-hub__icon" x={lx - 7} y={ly - 19} width={14} height={14} aria-hidden="true" />}
                <text className="creator-hub__label" x={lx} y={ly + 3} textAnchor="middle" aria-hidden="true">{item.label}</text>
                <text className="creator-hub__summary" x={lx} y={ly + 13} textAnchor="middle" aria-hidden="true">
                  {item.state === 'todo' ? 'To do' : shorten(item.summary || 'Done')}
                </text>
                {item.state === 'done' && (
                  <g className="creator-hub__tick" transform={`translate(${fixed(lx + 15)} ${fixed(ly - 17)})`} aria-hidden="true">
                    <circle r="5" />
                    <Check x={-3.5} y={-3.5} width={7} height={7} strokeWidth={3.2} />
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
              <text className="creator-hub__core-kicker" x="0" y="-12" textAnchor="middle" aria-hidden="true">{shorten(name || 'Your hero', 16)}</text>
              <text className="creator-hub__core-title" x="0" y="4" textAnchor="middle" aria-hidden="true">{phase === 'opening' ? 'Opening' : completeLabel.split(' ')[0]}</text>
              <text className="creator-hub__core-title" x="0" y="17" textAnchor="middle" aria-hidden="true">{phase === 'opening' ? 'sheet…' : completeLabel.split(' ').slice(1).join(' ')}</text>
            </>
          ) : (
            <>
              <text className="creator-hub__core-kicker" x="0" y="-10" textAnchor="middle" aria-hidden="true">{shorten(name || 'New hero', 16)}</text>
              <text className="creator-hub__core-count" x="0" y="8" textAnchor="middle" aria-hidden="true">{doneCount}/{count}</text>
              <text className="creator-hub__core-hint" x="0" y="21" textAnchor="middle" aria-hidden="true">Tap a part</text>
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
