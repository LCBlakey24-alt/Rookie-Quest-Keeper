import React, { useEffect, useId, useMemo, useRef, useState } from 'react';

import '@/styles/guildTokens.css';
import { angleStep, fitRingLabels, optionAtTop, pointerAngle, readsUpsideDown, rotationForOption } from './choiceWheel';
import { GLIDE_EASING, addSpinSample, glideDuration, releaseVelocity, spinTarget, startSpinSamples } from './wheelSpin';
import WheelNotches from '@/components/hex-sheet/WheelNotches';
import { playDialTick } from '@/components/hex-sheet/dialSound';
import './GuildChoiceWheel.css';

const CASE_RADIUS = 88; // the round case, matching the sheet wheels
const RING_OUTER = 84; // inside the round case
const RING_INNER = 56;
// Where the inner roll-mode words sit, mid-way across the inner ring (25-47).
const INNER_LABEL_RADIUS = 36;
const LABEL_RADIUS = 70;
const DRAG_THRESHOLD = 6;
const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

const polar = (degrees, radius) => {
  const radians = ((degrees - 90) * Math.PI) / 180;
  return [radius * Math.cos(radians), radius * Math.sin(radians)];
};
const hexPoints = (radius) => [0, 1, 2, 3, 4, 5].map((index) => polar(60 * index, radius).map((n) => n.toFixed(2)).join(',')).join(' ');

function segmentPath(index, step, outer = RING_OUTER, inner = RING_INNER) {
  const start = index * step - step / 2;
  const end = start + step;
  const [ax, ay] = polar(start, outer);
  const [bx, by] = polar(end, outer);
  const [cx, cy] = polar(end, inner);
  const [dx, dy] = polar(start, inner);
  return `M ${ax} ${ay} A ${outer} ${outer} 0 0 1 ${bx} ${by} L ${cx} ${cy} A ${inner} ${inner} 0 0 0 ${dx} ${dy} Z`;
}

function buzz() {
  try { navigator.vibrate?.(4); } catch { /* not supported */ }
}

/**
 * A choice wheel: the options sit on a ring inside a round case and the one
 * resting under the pointer at the top is selected. Drag the ring round,
 * tap a segment, or use the arrow keys. Ring labels turn with the ring: full
 * names sized to fit their wedge, so a wheel with more options (homebrew or
 * community races and classes) has smaller wedges and smaller names, or a
 * wheel's own short labels where it gives them. The centre shows the
 * selected option's full name.
 * (A radiogroup, not a listbox: the app styles every listbox as a panel.)
 *
 * `onChange` fires when the wheel comes to rest on a different option, not
 * for every option that passes the pointer during a drag, so spinning past
 * a class does not briefly select it.
 *
 * @param {object} props
 * @param {{ id: string, label: string, short?: string, pips?: { total: number, left: number } }[]} props.options
 *   `pips` draws a row of dots under the wedge's label (lit = left)
 * @param {string} props.value          id of the selected option
 * @param {(id: string) => void} props.onChange
 * @param {string} props.label          accessible name, e.g. "Class"
 * @param {string} [props.caption]      small text above the name in the centre
 * @param {(id: string) => void} [props.onConfirm]  makes the centre hexagon a
 *   Confirm button for the selected option (also Enter on the wheel). Without
 *   it the centre only shows the selection.
 * @param {string[]} [props.disabledIds] options shown dimmed that cannot be chosen
 * @param {string} [props.centreText]    replaces the selected name in the centre
 * @param {string} [props.centreNote]    small line under the centre text
 * @param {string} [props.confirmLabel]  word on the centre button (default CONFIRM)
 * @param {string} [props.confirmAria]   accessible name for the centre button
 * @param {boolean} [props.compact]      a smaller wheel, one of several on screen
 * @param {boolean} [props.tickOnTurn]   use the shared click for numeric adjustments
 */
export default function GuildChoiceWheel({
  options, value, onChange, label, caption, onConfirm,
  disabledIds = [], centreText, centreNote, confirmLabel = 'CONFIRM', confirmAria, compact = false, tickOnTurn = false,
  innerOptions = [], innerValue, onInnerChange, confirmTestId = 'guild-choice-wheel-confirm',
  maxFlickVelocity = null,
}) {
  const count = options.length;
  const step = 360 / Math.max(1, count);
  // Few options, or very short labels (levels, scores): labels stay upright
  // (see the ring below).
  const uprightLabels = count <= 9 || options.every((option) => String(option.short || option.label || '').length <= 3);
  // Ring labels: a wheel's own short label where it gives one (dice sizes,
  // spell levels), otherwise the full name sized to fit its wedge.
  const ringLabels = useMemo(() => fitRingLabels(
    options.map((option) => option.label),
    step,
    (index) => ({ radius: options[index].pips ? LABEL_RADIUS + 3 : LABEL_RADIUS, singleOnly: Boolean(options[index].pips) }),
  ), [options, step]);
  const selectedIndex = Math.max(0, options.findIndex((option) => option.id === value));

  const [rotation, setRotation] = useState(() => rotationForOption(selectedIndex, 0, count));
  const hasInnerRing = innerOptions.length > 0;
  const coreRadius = hasInnerRing ? 23 : 48;
  const [preview, setPreview] = useState(selectedIndex);
  const [dragging, setDragging] = useState(false);
  const [glideMs, setGlideMs] = useState(0);
  const rotationRef = useRef(rotation);
  const svgRef = useRef(null);
  const wheelTimer = useRef(null);
  const commitRef = useRef(null);
  const drag = useRef(null);
  const suppressNextClick = useRef(false);
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  const turnTo = (next) => {
    rotationRef.current = next;
    setRotation(next);
  };

  // Follow a selection made elsewhere (the list view, a loaded draft).
  useEffect(() => {
    if (drag.current) return;
    setPreview(selectedIndex);
    turnTo(rotationForOption(selectedIndex, rotationRef.current, count));
  }, [selectedIndex, count]);

  const disabled = useMemo(() => new Set(disabledIds), [disabledIds]);
  const isDisabled = (index) => disabled.has(options[index]?.id);

  const commit = (index, restAt, quiet = false) => {
    // A dimmed option cannot be chosen: turn back to the current one.
    if (isDisabled(index) && index !== selectedIndex) {
      buzz();
      setPreview(selectedIndex);
      turnTo(rotationForOption(selectedIndex, restAt ?? rotationRef.current, count));
      return;
    }
    setPreview(index);
    turnTo(restAt ?? rotationForOption(index, rotationRef.current, count));
    if (index !== selectedIndex) {
      buzz();
      if (tickOnTurn && !quiet) playDialTick();
      onChange(options[index].id);
    }
  };

  commitRef.current = commit;

  // Native non-passive wheel handling: touchpads and mouse wheels rotate by
  // real angular increments, just like pointer dragging. Only when input
  // stops does the wheel ease onto its closest segment; no one-die jump.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || count < 2) return undefined;
    const turnOnWheel = (event) => {
      if (event.ctrlKey || !event.target.closest?.('[data-wheel-index]')) return;
      const raw = event.deltaY || event.deltaX;
      if (!raw) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 800 : 1;
      const delta = Math.max(-120, Math.min(120, raw * unit));
      setGlideMs(0);
      setDragging(true);
      const next = rotationRef.current + delta * 0.22;
      rotationRef.current = next;
      setRotation(next);
      setPreview(optionAtTop(next, count));
      clearTimeout(wheelTimer.current);
      wheelTimer.current = window.setTimeout(() => {
        setDragging(false);
        const targetIndex = optionAtTop(rotationRef.current, count);
        const target = rotationForOption(targetIndex, rotationRef.current, count);
        setGlideMs(200);
        commitRef.current?.(targetIndex, target);
      }, 140);
    };
    svg.addEventListener('wheel', turnOnWheel, { passive: false });
    return () => {
      svg.removeEventListener('wheel', turnOnWheel);
      clearTimeout(wheelTimer.current);
    };
  }, [count]);

  const centreOf = () => {
    const box = svgRef.current.getBoundingClientRect();
    return [box.left + box.width / 2, box.top + box.height / 2];
  };

  const onPointerDown = (event) => {
    if (event.button > 0 || count === 0) return;
    // Only a touch on the ring itself turns it, not one near the wheel.
    const segment = event.target.closest?.('[data-wheel-index]')?.getAttribute('data-wheel-index');
    if (segment === undefined || segment === null) return;
    setGlideMs(0);
    const [cx, cy] = centreOf();
    drag.current = {
      pointerId: event.pointerId,
      last: pointerAngle(event.clientX, event.clientY, cx, cy),
      start: rotationRef.current,
      travelled: 0,
      lastIndex: preview,
      segment,
      samples: startSpinSamples(clock(), rotationRef.current),
    };
  };

  const onPointerMove = (event) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const [cx, cy] = centreOf();
    const angle = pointerAngle(event.clientX, event.clientY, cx, cy);
    state.travelled += angleStep(state.last, angle);
    state.last = angle;
    if (!dragging && Math.abs(state.travelled) < DRAG_THRESHOLD) return;
    if (!dragging) {
      svgRef.current.setPointerCapture?.(event.pointerId);
      setDragging(true);
    }
    const next = state.start + state.travelled;
    turnTo(next);
    state.samples = addSpinSample(state.samples, clock(), next);
    const atTop = optionAtTop(next, count);
    if (atTop !== state.lastIndex) {
      state.lastIndex = atTop;
      setPreview(atTop);
      buzz();
      if (tickOnTurn) playDialTick();
    }
  };

  const onPointerUp = (event) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    drag.current = null;
    if (dragging) {
      // A mobile drag synthesizes a click after pointerup. Ignore that click
      // or it would reselect the touched wedge instead of the settled one.
      suppressNextClick.current = true;
      window.setTimeout(() => { suppressNextClick.current = false; }, 0);
      svgRef.current.releasePointerCapture?.(event.pointerId);
      setDragging(false);
      // Carry on with the flick's speed, then lock on the wedge it stops at.
      // Dice wheels have narrow wedges: a fast phone swipe used to coast
      // several entire revolutions after release, making the selected die
      // appear to jump backwards. Limit post-release inertia for callers that
      // opt in; finger-tracked rotation remains unrestricted and continuous.
      const rawVelocity = releaseVelocity(state.samples, clock());
      const velocity = Number.isFinite(maxFlickVelocity) && maxFlickVelocity > 0
        ? Math.max(-maxFlickVelocity, Math.min(maxFlickVelocity, rawVelocity))
        : rawVelocity;
      const target = spinTarget(rotationRef.current, state.start, velocity, step);
      setGlideMs(glideDuration(rotationRef.current, target));
      const targetIndex = optionAtTop(target, count);
      commit(targetIndex, target, tickOnTurn && targetIndex === state.lastIndex);
      return;
    }
    if (state.segment !== undefined && state.segment !== null) commit(Number(state.segment));
  };

  const onKeyDown = (event) => {
    const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (keys[event.key]) {
      event.preventDefault();
      // Step to the next option that can be chosen, if any.
      let next = selectedIndex;
      for (let tries = 0; tries < count; tries += 1) {
        next = (next + keys[event.key] + count) % count;
        if (!isDisabled(next)) break;
      }
      commit(next);
    } else if (event.key === 'Home') {
      event.preventDefault();
      commit(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      commit(count - 1);
    } else if (event.key === 'Enter' && onConfirm && options[selectedIndex]) {
      event.preventDefault();
      onConfirm(options[selectedIndex].id);
    }
  };

  const shown = options[preview] || options[selectedIndex];
  const name = hasInnerRing && centreText !== undefined ? String(centreText) : centreText !== undefined && preview === selectedIndex ? String(centreText) : (shown?.label || '');
  const nameClass = name.length > 9 ? ' is-long' : name.length > 6 ? ' is-medium' : '';

  return (
    <div className={`guild-wheel${onConfirm ? ' has-confirm' : ''}${compact ? ' is-compact' : ''}${hasInnerRing ? ' has-inner-ring' : ''}`} data-testid="guild-choice-wheel">
      <svg
        ref={svgRef}
        className={`guild-wheel__svg${dragging ? ' is-dragging' : ''}`}
        viewBox="-97 -97 194 194"
        data-hex-radius={CASE_RADIUS}
        role="radiogroup"
        tabIndex={0}
        aria-label={`${label}: turn the wheel or use the arrow keys`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClickCapture={(event) => {
          if (suppressNextClick.current) {
            event.preventDefault();
            event.stopPropagation();
            suppressNextClick.current = false;
          }
        }}
        onKeyDown={onKeyDown}
      >
        <defs>
          {/* Soft light just inside an edge: a blurred stroke clipped to its own shape, so nothing spills outside. */}
          <filter id={`${uid}-blur`} x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.6" /></filter>
          <clipPath id={`${uid}-case`}><circle r={CASE_RADIUS} /></clipPath>
          <clipPath id={`${uid}-core`}><polygon points={hexPoints(coreRadius)} /></clipPath>
          <filter id={`${uid}-line`} filterUnits="userSpaceOnUse" x="-110" y="-110" width="220" height="220"><feGaussianBlur stdDeviation="1.6" /></filter>
        </defs>
        <circle className="guild-wheel__case" r={CASE_RADIUS} />
        <circle className="guild-wheel__glow guild-wheel__glow--case" r={CASE_RADIUS} clipPath={`url(#${uid}-case)`} filter={`url(#${uid}-blur)`} />
        <WheelNotches />
        <g className="guild-wheel__ring" style={{ transform: `rotate(${rotation}deg)`, ...(glideMs ? { transitionDuration: `${glideMs}ms`, transitionTimingFunction: GLIDE_EASING } : {}) }}>
          {options.map((option, index) => {
            const [lx, ly] = polar(index * step, LABEL_RADIUS);
            const isSelected = index === selectedIndex;
            const isPreview = index === preview;
            return (
              <g
                key={option.id}
                role="radio"
                aria-checked={isSelected}
                aria-label={option.label}
                data-wheel-index={index}
                aria-disabled={isDisabled(index) || undefined}
                className={`guild-wheel__segment${isSelected ? ' is-selected' : ''}${isPreview ? ' is-preview' : ''}${isDisabled(index) ? ' is-disabled' : ''}`}
                style={{ '--wheel-order': index }}
                data-testid={option.testId || undefined}
                onClick={() => commit(index)}
              >
                <path className="guild-wheel__face" d={segmentPath(index, step)} />
                {/* A short arc along the rim of the option under the pointer;
                    hidden unless a page's styles show it. */}
                <path className="guild-wheel__mark" d={(() => { const [mx, my] = polar(index * step - step / 2 + 1.5, RING_OUTER - 1.5); const [nx, ny] = polar(index * step + step / 2 - 1.5, RING_OUTER - 1.5); return `M ${mx} ${my} A ${RING_OUTER - 1.5} ${RING_OUTER - 1.5} 0 0 1 ${nx} ${ny}`; })()} aria-hidden="true" />
                {(() => {
                  // No wedges and no ring (owner decision, 18 Nov 2026): a
                  // single line after each option, glowing on both sides.
                  // The transparent face above is the option's tap area.
                  const [ax, ay] = polar(index * step + step / 2, RING_INNER + 2);
                  const [bx, by] = polar(index * step + step / 2, RING_OUTER - 2);
                  return (
                    <g aria-hidden="true">
                      <line className="guild-wheel__divider-glow" x1={ax} y1={ay} x2={bx} y2={by} filter={`url(#${uid}-line)`} />
                      <line className="guild-wheel__divider" x1={ax} y1={ay} x2={bx} y2={by} />
                    </g>
                  );
                })()}
                {/* Wheels with few options (dice, scores, levels) keep every
                    label upright: it turns back as the ring turns. Crowded
                    wheels print the label along its segment, flipped on the
                    lower half so it never reads upside down. */}
                <g
                  className={uprightLabels ? 'guild-wheel__upright' : undefined}
                  {...(uprightLabels
                    ? { style: { transform: `rotate(${-rotation}deg)`, transformOrigin: `${lx}px ${ly}px`, ...(glideMs ? { transitionDuration: `${glideMs}ms`, transitionTimingFunction: GLIDE_EASING } : {}) } }
                    : { transform: `rotate(${index * step + (readsUpsideDown(index * step + rotation) ? 180 : 0)} ${lx} ${ly})` })}
                  aria-hidden="true"
                >
                  {option.image && (
                    <image
                      className="guild-wheel__die-image"
                      href={option.image}
                      x={lx - 10}
                      y={ly - 15}
                      width="20"
                      height="20"
                      preserveAspectRatio="xMidYMid meet"
                    />
                  )}
                  {option.image ? (
                    <text className="guild-wheel__die-label" x={lx} y={ly + 10} textAnchor="middle" dominantBaseline="central">
                      {option.short || option.label}
                    </text>
                  ) : option.short ? (
                    <text x={lx} y={option.pips ? ly - 4 : ly} textAnchor="middle" dominantBaseline="central">{option.short}</text>
                  ) : ringLabels[index].lines.map((line) => (
                    // Each line sits on its own radius, measured up the wedge's centre line.
                    <text
                      key={line.text}
                      className="guild-wheel__label"
                      x={lx}
                      y={ly - (line.radius - LABEL_RADIUS) - (option.pips ? 4 : 0)}
                      textAnchor="middle"
                      dominantBaseline="central"
                      style={{ fontSize: `${ringLabels[index].size}px` }}
                      {...(line.squeeze ? { textLength: line.squeeze, lengthAdjust: 'spacingAndGlyphs' } : {})}
                    >
                      {line.text}
                    </text>
                  ))}
                  {/* Optional dots under the label, e.g. spell slots left of a level. */}
                  {option.pips && Array.from({ length: Math.min(9, Number(option.pips.total) || 0) }, (_, pip) => {
                    const total = Math.min(9, Number(option.pips.total) || 0);
                    return (
                      <circle
                        key={pip}
                        className={`guild-wheel__pip${pip < (Number(option.pips.left) || 0) ? ' is-lit' : ''}`}
                        cx={lx + (pip - (total - 1) / 2) * 5.2}
                        cy={ly + 6}
                        r={1.8}
                      />
                    );
                  })}
                </g>
              </g>
            );
          })}
        </g>
        <path className="guild-wheel__pointer" d="M -7 -97 L 7 -97 L 0 -86 Z" aria-hidden="true" />
        {hasInnerRing && (
          <g className="guild-wheel__inner-modes" aria-label="Roll mode">
            {innerOptions.map((mode, index) => {
              const chosen = mode.id === innerValue;
              return (
                <g
                  key={mode.id}
                  role="button"
                  tabIndex={mode.disabled ? -1 : 0}
                  aria-pressed={chosen}
                  aria-disabled={mode.disabled ? 'true' : undefined}
                  aria-label={mode.label}
                  data-testid={mode.testId || undefined}
                  className={`guild-wheel__inner-mode${chosen ? ' is-selected' : ''}${mode.disabled ? ' is-disabled' : ''}`}
                  onClick={() => { if (!mode.disabled) onInnerChange?.(mode.id); }}
                  onKeyDown={(event) => {
                    // Inner mode controls own their keys; Enter must not
                    // bubble to the outer wheel and roll the die immediately.
                    const direction = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1
                      : ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 0;
                    if (direction) {
                      event.preventDefault();
                      event.stopPropagation();
                      let next = index;
                      for (let tries = 0; tries < innerOptions.length; tries += 1) {
                        next = (next + direction + innerOptions.length) % innerOptions.length;
                        if (!innerOptions[next].disabled) {
                          onInnerChange?.(innerOptions[next].id);
                          break;
                        }
                      }
                    } else if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      event.stopPropagation();
                      if (!mode.disabled) onInnerChange?.(mode.id);
                    }
                  }}
                >
                  <path d={segmentPath(index, 360 / innerOptions.length, 47, 25)} />
                  {(() => {
                    const [ax, ay] = polar(index * (360 / innerOptions.length) + 180 / innerOptions.length, 27);
                    const [bx, by] = polar(index * (360 / innerOptions.length) + 180 / innerOptions.length, 45);
                    return (
                      <g aria-hidden="true">
                        <line className="guild-wheel__divider-glow" x1={ax} y1={ay} x2={bx} y2={by} filter={`url(#${uid}-line)`} />
                        <line className="guild-wheel__divider" x1={ax} y1={ay} x2={bx} y2={by} />
                      </g>
                    );
                  })()}
                  {(() => {
                    // The word follows its own arc so a full word such as
                    // "Disadvantage" fits the narrow ring without crossing the
                    // centre. Arcs in the lower half run the other way, so
                    // every word reads left to right.
                    const centre = index * (360 / innerOptions.length);
                    const half = Math.min(54, 180 / innerOptions.length - 6);
                    const lower = Math.cos((centre * Math.PI) / 180) < 0;
                    const from = polar(lower ? centre + half : centre - half, INNER_LABEL_RADIUS);
                    const to = polar(lower ? centre - half : centre + half, INNER_LABEL_RADIUS);
                    const arcId = `${uid}-mode-${index}`;
                    return (
                      <>
                        <path id={arcId} d={`M ${from[0]} ${from[1]} A ${INNER_LABEL_RADIUS} ${INNER_LABEL_RADIUS} 0 0 ${lower ? 0 : 1} ${to[0]} ${to[1]}`} fill="none" stroke="none" />
                        <text className="guild-wheel__inner-word" dominantBaseline="central" aria-hidden="true">
                          <textPath href={`#${arcId}`} startOffset="50%" textAnchor="middle">{mode.short || mode.label}</textPath>
                        </text>
                      </>
                    );
                  })()}
                </g>
              );
            })}
          </g>
        )}
        <polygon className="guild-wheel__core" points={hexPoints(coreRadius)} />
        <polygon className="guild-wheel__glow guild-wheel__glow--core" points={hexPoints(coreRadius)} clipPath={`url(#${uid}-core)`} filter={`url(#${uid}-blur)`} />
        {caption && <text className="guild-wheel__caption" x="0" y="-18" textAnchor="middle" aria-hidden="true">{caption}</text>}
        <text className={`guild-wheel__name${nameClass}${hasInnerRing ? ' is-inner-centre' : ''}`} x="0" y={caption ? 6 : 0} textAnchor="middle" dominantBaseline="central" aria-hidden="true">{name}</text>
        {onConfirm && !hasInnerRing && <text className="guild-wheel__confirm-label" x="0" y="27" textAnchor="middle" aria-hidden="true">{confirmLabel}</text>}
        {!onConfirm && centreNote && <text className="guild-wheel__note" x="0" y="28" textAnchor="middle" aria-hidden="true">{centreNote}</text>}
      </svg>
      {/* The centre hexagon as a real button laid over the drawing, so it is
          reachable and announced on its own rather than inside the ring. */}
      {onConfirm && options[selectedIndex] && (
        <button
          type="button"
          className="guild-wheel__confirm"
          onClick={() => onConfirm(options[selectedIndex].id)}
          aria-label={confirmAria || `Confirm ${options[selectedIndex].label}`}
          data-testid={confirmTestId}
        />
      )}
      <p className="guild-wheel__status" role="status" aria-live="polite" data-testid="guild-choice-wheel-status">
        {options[selectedIndex]?.label} selected
      </p>
    </div>
  );
}
