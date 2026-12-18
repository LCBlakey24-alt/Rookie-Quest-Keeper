import { useRef, useState } from 'react';

import { DRAG_THRESHOLD_DEGREES, angleStep, pointerAngle } from './hpDial';
import { addSpinSample, glideDuration, releaseVelocity, spinTarget, startSpinSamples } from '@/components/guild-motif/wheelSpin';

const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Drag, flick and tap handling shared by the sheet's turning dials (the
 * combat wheel and the skills dial).
 *
 * A press on an element carrying `targetAttribute` starts a gesture; a press
 * inside `ignoreSelector` (the centre button) or elsewhere does not. Past a
 * small threshold the dial follows the finger; on release it carries on
 * with the flick's speed and locks on a step. A press that never passes the
 * threshold is a tap on that element.
 *
 * @param {object} options
 * @param {React.MutableRefObject<SVGSVGElement>} options.svgRef
 * @param {React.MutableRefObject<number>} options.rotationRef  current rotation (degrees)
 * @param {(rotation: number) => void} options.turnTo
 * @param {number} options.step              degrees between resting positions
 * @param {string} options.targetAttribute   e.g. 'data-sector'
 * @param {string} options.ignoreSelector    e.g. '[data-spin-centre]'
 * @param {(rotation: number, gesture: object) => void} [options.onTurn]  each move while dragging
 * @param {(rotation: number) => void} options.onSettle    where a flick comes to rest
 * @param {(target: string) => void} options.onTap         the pressed element's attribute value
 * @param {(gesture: object) => void} [options.onStart]   add fields to the gesture
 */
export default function useDialDrag({ svgRef, rotationRef, turnTo, step, targetAttribute, ignoreSelector, onTurn, onSettle, onTap, onStart }) {
  const [dragging, setDragging] = useState(false);
  const [glideMs, setGlideMs] = useState(0);
  const gestureRef = useRef(null);

  const centreOf = () => {
    const box = svgRef.current.getBoundingClientRect();
    return [box.left + box.width / 2, box.top + box.height / 2];
  };

  const onPointerDown = (event) => {
    if (event.button > 0 || event.target.closest(ignoreSelector)) return;
    // Only a touch on the dial's own segments turns it, not one near it.
    const target = event.target.closest(`[${targetAttribute}]`)?.getAttribute(targetAttribute);
    if (target === undefined || target === null) return;
    setGlideMs(0);
    const [cx, cy] = centreOf();
    gestureRef.current = {
      pointerId: event.pointerId,
      last: pointerAngle(event.clientX, event.clientY, cx, cy),
      start: rotationRef.current,
      travelled: 0,
      target,
      samples: startSpinSamples(clock(), rotationRef.current),
    };
    onStart?.(gestureRef.current);
  };

  const onPointerMove = (event) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const [cx, cy] = centreOf();
    const angle = pointerAngle(event.clientX, event.clientY, cx, cy);
    gesture.travelled += angleStep(gesture.last, angle);
    gesture.last = angle;
    if (!dragging && Math.abs(gesture.travelled) < DRAG_THRESHOLD_DEGREES) return;
    if (!dragging) {
      svgRef.current.setPointerCapture?.(event.pointerId);
      setDragging(true);
    }
    const next = gesture.start + gesture.travelled;
    turnTo(next);
    gesture.samples = addSpinSample(gesture.samples, clock(), next);
    onTurn?.(next, gesture);
  };

  const onPointerUp = (event) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    if (dragging) {
      svgRef.current.releasePointerCapture?.(event.pointerId);
      setDragging(false);
      // Carry on with the flick's speed, then lock on the step it stops at.
      const settled = spinTarget(rotationRef.current, gesture.start, releaseVelocity(gesture.samples, clock()), step);
      setGlideMs(glideDuration(rotationRef.current, settled));
      onSettle(settled);
      return;
    }
    onTap(gesture.target);
  };

  return {
    dragging,
    glideMs,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp },
  };
}
