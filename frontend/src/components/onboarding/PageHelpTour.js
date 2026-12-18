import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import './PageHelpTour.css';

// Spotlight guide: dims the page, cuts a window around one element and shows
// a short card beside it. Only opens when the user asks (the Help button).

const PAD = 8;
const CARD_GAP = 14;
const CARD_HEIGHT_GUESS = 210;

function findTarget(selector) {
  if (!selector || typeof document === 'undefined') return null;
  try {
    const nodes = Array.from(document.querySelectorAll(selector));
    return nodes.find((node) => {
      const box = node.getBoundingClientRect();
      return box.width > 0 && box.height > 0;
    }) || null;
  } catch {
    return null;
  }
}

function visibleSteps(steps) {
  // Steps without a target are page-wide notes; steps whose target is not on
  // screen (for example a list that is empty) are skipped.
  return steps.filter((step) => step && (step.title || step.body) && (!step.target || findTarget(step.target)));
}

function measure(node) {
  if (!node) return null;
  const raw = node.getBoundingClientRect();
  if (!raw.width || !raw.height) return null;
  const left = Math.max(6, raw.left - PAD);
  const top = Math.max(6, raw.top - PAD);
  const right = Math.min(window.innerWidth - 6, raw.right + PAD);
  const bottom = Math.min(window.innerHeight - 6, raw.bottom + PAD);
  if (right <= left || bottom <= top) return null;
  return { top, left, width: right - left, height: bottom - top };
}

function cardPosition(rect) {
  const width = Math.min(380, window.innerWidth - 32);
  if (!rect) return { width, left: (window.innerWidth - width) / 2, top: Math.max(16, (window.innerHeight - CARD_HEIGHT_GUESS) / 2) };
  const left = Math.max(16, Math.min(window.innerWidth - width - 16, rect.left + rect.width / 2 - width / 2));
  const below = rect.top + rect.height + CARD_GAP;
  if (below + CARD_HEIGHT_GUESS < window.innerHeight) return { width, left, top: below };
  const above = rect.top - CARD_GAP - CARD_HEIGHT_GUESS;
  if (above > 16) return { width, left, top: above };
  // Tall targets: sit the card at the bottom of the screen over the target.
  return { width, left, top: Math.max(16, window.innerHeight - CARD_HEIGHT_GUESS - 16) };
}

function prefersReducedMotion() {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

export default function PageHelpTour({ open, title = 'Help', steps = [], onClose }) {
  const [shown, setShown] = useState([]);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState(null);
  const cardRef = useRef(null);
  const nextRef = useRef(null);

  useLayoutEffect(() => {
    if (!open) return;
    const visible = visibleSteps(steps);
    // Never open to nothing: fall back to the first step as a centred note.
    setShown(visible.length ? visible : steps.slice(0, 1).map((step) => ({ ...step, target: undefined })));
    setIndex(0);
  }, [open, steps]);

  const current = shown[index] || null;
  const isLast = index >= shown.length - 1;

  const close = useCallback(() => { onClose?.(); }, [onClose]);

  useEffect(() => {
    if (!open || !current) return undefined;
    const node = current.target ? findTarget(current.target) : null;
    node?.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    const update = () => setRect(measure(node));
    update();
    const settle = window.setTimeout(update, 320);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.clearTimeout(settle);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, current]);

  useEffect(() => {
    if (open && current) nextRef.current?.focus();
  }, [open, current]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); close(); return; }
      if (event.key !== 'Tab' || !cardRef.current) return;
      const controls = Array.from(cardRef.current.querySelectorAll('button:not([disabled])'));
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, close]);

  const position = useMemo(() => (open ? cardPosition(rect) : null), [open, rect]);

  if (!open || !current) return null;

  return (
    <div className="rqk-help-tour" data-testid="page-help-tour">
      <div className="rqk-help-tour-scrim" onClick={close} aria-hidden="true" data-has-spotlight={rect ? 'true' : undefined} />
      {rect && <div className="rqk-help-tour-spotlight" style={rect} aria-hidden="true" />}
      <section
        ref={cardRef}
        className="rqk-help-tour-card"
        style={position}
        role="dialog"
        aria-modal="true"
        aria-labelledby="rqk-help-tour-title"
        aria-describedby="rqk-help-tour-body"
      >
        <button type="button" className="rqk-help-tour-close" onClick={close} aria-label="Close help">
          <X size={18} aria-hidden="true" />
        </button>
        <p className="rqk-help-tour-eyebrow">{title} · {index + 1} of {shown.length}</p>
        <h2 id="rqk-help-tour-title" className="rqk-help-tour-title">{current.title}</h2>
        <p id="rqk-help-tour-body" className="rqk-help-tour-body">{current.body}</p>
        <div className="rqk-help-tour-actions">
          {index > 0 && (
            <button type="button" className="rqk-help-tour-button" onClick={() => setIndex((value) => Math.max(0, value - 1))}>Back</button>
          )}
          <button
            ref={nextRef}
            type="button"
            className="rqk-help-tour-button rqk-help-tour-button--primary"
            // Opts out of the layered flat-button rule so the ember fill shows.
            data-rq-colour-swatch="true"
            onClick={() => (isLast ? close() : setIndex((value) => value + 1))}
          >
            {isLast ? 'Done' : 'Next'}
          </button>
        </div>
      </section>
    </div>
  );
}
