import React, { useCallback, useEffect, useRef, useState } from 'react';

import {
  INNER_RADIUS,
  OUTER_RADIUS,
  READING_ORDER,
  RING_OUTER,
  fitFontSize,
  CASE_RADIUS, circlePoints, hexVertices,
  pointsAttribute,
  polarPoint,
  slotAngle,
  slotSegment,
  wheelViewBox,
} from './hexGeometry';
import WheelNotches from './WheelNotches';
import GlowPolygon, { GlowFilter, useSvgId } from './GlowPolygon';
import D20Glyph from '@/components/guild-motif/D20Glyph';
import { angleStep, pointerAngle } from '@/components/guild-motif/choiceWheel';
import { GLIDE_EASING, addSpinSample, glideDuration, releaseVelocity, spinTarget, startSpinSamples } from '@/components/guild-motif/wheelSpin';

const CENTRE_RADIUS = INNER_RADIUS - 4;

const RING_INNER_EDGE = 42;
const DRAG_THRESHOLD = 6;
const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Changing view deals the new wedges out one at a time, clockwise from the
 * upper left, while the centre stays put. The whole wheel is in place well
 * inside a second: the last wedge starts at 5 x 60 ms and lands 200 ms later.
 */
export const DEAL_STAGGER_MS = 60;
export const DEAL_DURATION_MS = 200;

function activate(event, handler) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    handler?.();
  }
}

/**
 * The transforming wheel: a round ring of six wedges inside a hexagon, with
 * a hexagon button in the middle (the approved wheel, docs/DESIGN_SYSTEM.md
 * §6a). Each wedge faces one of the hexagon's sides.
 *
 * Every label stays upright (it is counter-turned when the wheel turns), so
 * no text is ever upside down. `variant="menu"` shows an optional icon over
 * the wedge's name. `variant="stat"` shows a small name over a large value
 * -- the Core Abilities layout, where the modifier is what matters.
 *
 * Wedges are real buttons for assistive tech and the keyboard: Tab reaches
 * them, Enter or Space selects, and the arrow keys move round the wheel.
 * Changing `viewKey` deals the wedges out again, so the player sees the
 * wheel transform rather than jump.
 */
export default function HexWheel({ wedges = [], centre, variant = 'menu', viewKey = 'main', label = 'Character wheel', glowingFrame = false, turnable = false, onPreview }) {
  const wedgeRefs = useRef({});
  const filterId = useSvgId('hex-glow');
  const svgRef = useRef(null);
  const dragRef = useRef(null);
  const suppressClick = useRef(false);
  const rotationRef = useRef(0);
  const [rotation, setRotation] = useState(0);
  const [glideMs, setGlideMs] = useState(0);
  const bySlot = new Map(wedges.map((wedge) => [wedge.slot, wedge]));
  // Optional: tell the parent which wedge is being looked at (hovered,
  // focused, or turned to 12 o'clock) without opening it.
  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  const bySlotRef = useRef(bySlot);
  bySlotRef.current = bySlot;
  useEffect(() => {
    if (!turnable || !previewRef.current) return;
    const offset = (((rotation - 30) % 60) + 60) % 60;
    if (offset > 0.01 && offset < 59.99) return; // still between wedges
    const slot = ((Math.round((-rotation - 30) / 60) % 6) + 6) % 6;
    const wedge = bySlotRef.current.get(slot);
    if (wedge && rotation !== 0) previewRef.current(wedge.id);
  }, [rotation, turnable]);

  const turnTo = useCallback((next, duration = 0) => {
    rotationRef.current = next;
    setGlideMs(duration);
    setRotation(next);
  }, []);
  // The unturned wheel starts with a divider at 12 o'clock. Rest with a
  // wedge centred there after the first turn, then move one wedge at a time.
  const stepWheel = useCallback(direction => {
    const position = (rotationRef.current - 30) / 60;
    const next = direction > 0 ? Math.floor(position + 1e-6) + 1 : Math.ceil(position - 1e-6) - 1;
    turnTo(30 + next * 60, 240);
  }, [turnTo]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!turnable || !svg) return undefined;
    let wheelDelta = 0;
    let lastWheelAt = 0;
    const onWheel = event => {
      // Ctrl+wheel is browser zoom (including a trackpad pinch), not a turn.
      if (event.ctrlKey || !event.target.closest?.('[data-slot]')) return;
      const delta = (event.deltaY || event.deltaX) * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 800 : 1);
      if (!delta) return;
      event.preventDefault();
      const now = clock();
      if (now - lastWheelAt > 200) wheelDelta = 0;
      lastWheelAt = now;
      wheelDelta += delta;
      // Trackpads emit a stream of small events; accumulate them so a single
      // gesture does not turn a full wedge for every tiny movement.
      if (Math.abs(wheelDelta) >= 80) {
        stepWheel(wheelDelta > 0 ? 1 : -1);
        wheelDelta = 0;
      }
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [turnable, stepWheel]);

  const centreOfWheel = () => {
    const rect = svgRef.current.getBoundingClientRect();
    return [rect.left + rect.width / 2, rect.top + rect.height / 2];
  };

  const onPointerDown = event => {
    if (!turnable || event.button > 0 || !event.target.closest?.('[data-slot]')) return;
    const [x, y] = centreOfWheel();
    dragRef.current = { id: event.pointerId, last: pointerAngle(event.clientX, event.clientY, x, y), start: rotationRef.current, travelled: 0, dragging: false, samples: startSpinSamples(clock(), rotationRef.current) };
    setGlideMs(0);
  };

  const onPointerMove = event => {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    const [x, y] = centreOfWheel();
    const angle = pointerAngle(event.clientX, event.clientY, x, y);
    drag.travelled += angleStep(drag.last, angle);
    drag.last = angle;
    if (!drag.dragging && Math.abs(drag.travelled) < DRAG_THRESHOLD) return;
    if (!drag.dragging) { drag.dragging = true; svgRef.current.setPointerCapture?.(event.pointerId); }
    const next = drag.start + drag.travelled;
    turnTo(next);
    drag.samples = addSpinSample(drag.samples, clock(), next);
  };

  const onPointerEnd = event => {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    dragRef.current = null;
    if (!drag.dragging) return;
    suppressClick.current = true;
    if (svgRef.current.hasPointerCapture?.(event.pointerId)) svgRef.current.releasePointerCapture(event.pointerId);
    const target = spinTarget(rotationRef.current - 30, drag.start - 30, releaseVelocity(drag.samples, clock()), 60) + 30;
    turnTo(target, glideDuration(rotationRef.current, target));
    // A drag's synthetic click follows pointerup in the same task.
    setTimeout(() => { suppressClick.current = false; }, 0);
  };

  const onPointerCancel = event => {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    dragRef.current = null;
    // A cancelled gesture has no intentional release velocity. Settle in
    // place rather than continuing to spin or opening a destination.
    if (drag.dragging) turnTo(Math.round((rotationRef.current - 30) / 60) * 60 + 30);
  };

  const moveFocus = (slot, step) => {
    const order = READING_ORDER;
    const start = order.indexOf(slot);
    for (let offset = 1; offset <= order.length; offset += 1) {
      const next = order[(start + step * offset + order.length * 6) % order.length];
      const target = wedgeRefs.current[next];
      if (target && bySlot.get(next) && !bySlot.get(next).disabled) {
        target.focus();
        return;
      }
    }
  };

  const onWedgeKey = (event, wedge) => {
    if (turnable && ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      stepWheel(event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      moveFocus(wedge.slot, 1);
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveFocus(wedge.slot, -1);
      return;
    }
    if (!wedge.disabled) activate(event, wedge.onSelect);
  };

  return (
    <svg
      ref={svgRef}
      className={`hex-wheel hex-wheel--${variant} is-dividers`}
      viewBox={wheelViewBox()}
      data-hex-radius={CASE_RADIUS}
      role="group"
      aria-label={turnable ? `${label}. Drag or scroll to turn; use arrow keys when focused on a section.` : label}
      data-testid="hex-wheel"
      data-view={viewKey}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerCancel}
      onClickCapture={event => {
        if (suppressClick.current) { event.preventDefault(); event.stopPropagation(); suppressClick.current = false; }
      }}
    >
      <GlowFilter id={filterId} />
      {glowingFrame ? (
        <g aria-hidden="true">
          <GlowPolygon className="hex-wheel__frame hex-wheel__frame--glowing" points={pointsAttribute(circlePoints(CASE_RADIUS))} filterId={filterId} />
        </g>
      ) : (
        <polygon className="hex-wheel__frame" points={pointsAttribute(circlePoints(CASE_RADIUS))} aria-hidden="true" />
      )}
      <WheelNotches />
      <circle className="hex-wheel__inner-rim" r={RING_INNER_EDGE} aria-hidden="true" />
      <g className="hex-wheel__view" key={viewKey} style={turnable ? { transform: `rotate(${rotation}deg)`, transitionDuration: `${glideMs}ms`, transitionTimingFunction: GLIDE_EASING } : undefined}>
        {READING_ORDER.map((slot, order) => {
          const deal = { animationDelay: `${order * DEAL_STAGGER_MS}ms`, animationDuration: `${DEAL_DURATION_MS}ms` };
          const wedge = bySlot.get(slot);
          // Line-only wheel: the wedges are invisible tap areas that meet exactly,
          // and a glowing line marks each join (owner decision, 18 Nov 2026).
          const polygon = pointsAttribute(slotSegment(slot, { gap: 0 }));
          if (!wedge) {
            return (
              <g key={slot} className="hex-wheel__deal hex-wheel__slot--empty" style={deal} data-deal-order={order} aria-hidden="true">
                <GlowPolygon className="hex-wheel__wedge hex-wheel__wedge--empty" points={polygon} filterId={filterId} />
              </g>
            );
          }
          const [cx, cy] = polarPoint(slotAngle(slot), 63);
          // Labels stay upright: on a turning wheel they turn back by the
          // same amount, on the same glide, so they never tip over.
          const upright = turnable ? {
            transform: `rotate(${-rotation}deg)`,
            transformOrigin: `${cx}px ${cy}px`,
            transformBox: 'view-box',
            transitionProperty: 'transform',
            transitionDuration: `${glideMs}ms`,
            transitionTimingFunction: GLIDE_EASING,
          } : undefined;
          const Icon = wedge.icon;
          return (
            <g
              key={slot}
              ref={(node) => { wedgeRefs.current[slot] = node; }}
              className={`hex-wheel__deal hex-wheel__slot${wedge.disabled ? ' is-disabled' : ''}${wedge.active ? ' is-active' : ''}${wedge.className ? ` ${wedge.className}` : ''}`}
              role="button"
              aria-pressed={wedge.pressed === undefined ? undefined : Boolean(wedge.pressed)}
              tabIndex={wedge.disabled ? -1 : 0}
              aria-label={wedge.ariaLabel || wedge.label}
              aria-disabled={wedge.disabled ? 'true' : undefined}
              data-slot={slot}
              data-deal-order={order}
              style={deal}
              data-testid={`hex-wedge-${wedge.id}`}
              onClick={() => { if (!wedge.disabled) wedge.onSelect?.(); }}
              onKeyDown={(event) => onWedgeKey(event, wedge)}
              onFocus={onPreview ? () => onPreview(wedge.id) : undefined}
              onPointerEnter={onPreview ? (event) => { if (event.pointerType === 'mouse' && !dragRef.current) onPreview(wedge.id); } : undefined}
            >
              <GlowPolygon className="hex-wheel__wedge" points={polygon} filterId={filterId} />
              <g className="hex-wheel__content" style={upright} aria-hidden="true">
                {variant === 'menu' && (
                  <>
                    {Icon && <Icon className="hex-wheel__icon" x={cx - 6} y={cy - 17} width={12} height={12} />}
                    <text
                      className="hex-wheel__label"
                      x={cx}
                      y={Icon ? cy + 5 : cy}
                      fontSize={fitFontSize(wedge.label, 54, 7.4)}
                      textAnchor="middle"
                      dominantBaseline="central"
                    >
                      {wedge.label}
                    </text>
                  </>
                )}
                {variant === 'stat' && (
                  <>
                    <text className="hex-wheel__edge-label" x={cx} y={cy - 13} fontSize={fitFontSize(wedge.edgeLabel || wedge.label, 36, 5.2, 4.4)} textAnchor="middle" dominantBaseline="central">
                      {String(wedge.edgeLabel || wedge.label).toUpperCase()}
                    </text>
                    <text className="hex-wheel__value" x={cx} y={wedge.sublabel ? cy + 1 : cy + 3} fontSize={17} textAnchor="middle" dominantBaseline="central">
                      {wedge.value}
                    </text>
                    {wedge.sublabel && (
                      <text className="hex-wheel__sublabel" x={cx} y={cy + 14} fontSize={5.4} textAnchor="middle" dominantBaseline="central">
                        {wedge.sublabel}
                      </text>
                    )}
                  </>
                )}
              </g>
            </g>
          );
        })}
        {(
          <g className="hex-wheel__dividers" aria-hidden="true">
            {[0, 1, 2, 3, 4, 5].map((index) => {
              const [ax, ay] = polarPoint(index * 60, RING_INNER_EDGE);
              const [bx, by] = polarPoint(index * 60, RING_OUTER);
              return (
                <line key={index} className="hex-wheel__divider" x1={ax} y1={ay} x2={bx} y2={by} />
              );
            })}
          </g>
        )}
      </g>
      {centre && (
        <g
          className={`hex-wheel__centre${centre.icon === 'd20' ? ' is-d20' : ''}`}
          role="button"
          tabIndex={0}
          aria-label={centre.ariaLabel || centre.label}
          data-testid="hex-centre"
          onClick={() => centre.onSelect?.()}
          onKeyDown={(event) => activate(event, centre.onSelect)}
        >
          <GlowPolygon className="hex-wheel__centre-shape" points={pointsAttribute(hexVertices(CENTRE_RADIUS))} filterId={filterId} />
          {centre.icon === 'd20' ? (
            <D20Glyph radius={CENTRE_RADIUS - 1} />
          ) : (
            <text className="hex-wheel__centre-label" x={0} y={centre.sublabel ? -4 : 0} fontSize={fitFontSize(centre.label, 52, 15)} textAnchor="middle" dominantBaseline="central" aria-hidden="true">
              {centre.label}
            </text>
          )}
          {centre.sublabel && (
            <text className="hex-wheel__centre-sublabel" x={0} y={11} fontSize={6} textAnchor="middle" dominantBaseline="central" aria-hidden="true">
              {centre.sublabel}
            </text>
          )}
        </g>
      )}
    </svg>
  );
}
