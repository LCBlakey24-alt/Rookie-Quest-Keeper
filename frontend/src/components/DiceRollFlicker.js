import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Dices } from 'lucide-react';
import { toast } from 'sonner';
import { linkedCharacter, readRollCharacter, rollOwner } from '@/lib/rollCharacter';
import { recordRemoteRoll } from '@/lib/sessionRollStats';
import FlatDiceResultOverlay from '@/components/FlatDiceResultOverlay';
import { currentCharacterId } from '@/lib/characterRoute';
import { loadDiceTray3D } from '@/components/dice3d/loadDiceTray3D';
import { loadDiceStyle, loadTowerCamera, loadTowerSkinId, resolveTowerSkinId, subscribeDiceStyle, towerIntroMsFor } from '@/lib/diceStylePreference';
import './DiceRollFlicker.css';

// The last tower "Surprise me" picked, so the next roll gets a different one.
let lastSurpriseSkin = '';
const REVEAL_DELAY = 360;
// With the 3D tray the dice decide when the roll is over: the tray calls
// onRevealNow the moment they stop. The 360ms used for the flat card would
// put the total on screen while they were still in the air, and the
// auto-close that follows it could shut the panel as they landed. This is
// only a backstop for a throw that somehow never reports settling.
// The longest replay is MAX_STEPS at TIME_SCALE (dice3d/diceTrayScene.js
// longestReplayMs, 12.5 s) plus the pause before the total: wait for that.
const TRAY_REVEAL_CEILING = 13500;
// The tower's drop is longer: its longest replay (longestReplayMs('tower'),
// 20 s) plus the camera coming down to the dice and the pause.
const TOWER_REVEAL_CEILING = 28000; // includes the wide shot, which also covers planning the throw
const REDUCED_MOTION_REVEAL_DELAY = 90;
const HOLD_AFTER_REVEAL = 6000;

const formatModifier = (modifier) => {
  const value = Number(modifier) || 0;
  if (value === 0) return '';
  return value > 0 ? ` + ${value}` : ` - ${Math.abs(value)}`;
};

const clampSides = (value) => Math.max(2, Math.min(100, Math.floor(Number(value) || 20)));

function normalizeDice(rolls, fallbackTotal) {
  const dice = Array.isArray(rolls)
    ? rolls
      .filter((roll) => roll && Number.isFinite(Number(typeof roll === 'object' ? roll.result : roll)))
      .map((roll, index) => {
        const raw = typeof roll === 'object' ? roll : { result: roll };
        const sides = clampSides(raw.sides);
        const result = Math.max(1, Math.min(sides, Number(raw.result) || 1));
        const sign = Number(raw.sign) < 0 || Number(raw.contribution) < 0 ? -1 : 1;
        return {
          id: raw.id || `${raw.exploded ? 'x' : 'd'}-${sides}-${index}`,
          sides,
          result,
          sign,
          contribution: raw.dropped ? 0 : Number.isFinite(Number(raw.contribution)) ? Number(raw.contribution) : sign * result,
          dropped: Boolean(raw.dropped),
          exploded: Boolean(raw.exploded),
          originalIndex: index,
        };
      })
    : [];

  if (dice.length) return dice;

  const result = Math.max(1, Number(fallbackTotal) || 1);
  return [{ id: 'fallback', sides: Math.max(20, result), result, sign: 1, contribution: result, dropped: false, exploded: false, originalIndex: 0 }];
}

function getPrefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export default function DiceRollFlicker({
  isOpen,
  show,
  onClose,
  onComplete,
  onReveal,
  rolls = [],
  label,
  modifier = 0,
  total = 0,
  animationValue,
  rollId,
  rollCharacter,
  dyeId,
  isCrit = false,
  isFumble = false,
  theme = 'player',
  // 'hex' puts the 3D throw in a hexagon over the wheel matching anchorSelector.
  shape,
  anchorSelector,
  // Replaces the "dice + modifier = total" line under the result, for a
  // throw that is ceremony rather than arithmetic (the level-up reveal).
  resultCaption,
  // 'success' or 'failure' colours the result green or red, for a roll whose
  // number is a pass or a fail (a death save).
  resultTone,
}) {
  const visible = Boolean(isOpen ?? show);
  const onCloseRef = useRef(onClose || onComplete);
  const onRevealRef = useRef(onReveal);
  const revealedKeyRef = useRef('');
  const originRef = useRef(null);
  const numericTotal = Number(total);
  const numericAnimationValue = Number(animationValue);
  const finalTotal = Number.isFinite(numericTotal)
    ? numericTotal
    : Number.isFinite(numericAnimationValue)
      ? numericAnimationValue
      : 0;
  // Flat damage is a deterministic amount (for example 1 + STR), not a
  // one-sided die. Never turn its d1 storage representation into a fake d2.
  const isFixedDamage = Array.isArray(rolls) && rolls.length > 0
    && rolls.every(roll => roll && typeof roll === 'object' && Number(roll.sides) === 1);
  const fixedBase = isFixedDamage
    ? rolls.reduce((sum, roll) => sum + (Number(roll?.result) || 0), 0)
    : 0;
  const dice = useMemo(
    () => isFixedDamage ? [] : normalizeDice(rolls, finalTotal),
    [rolls, finalTotal, isFixedDamage],
  );
  // Sheet rerenders rebuild the rolls array. A stable fingerprint stops
  // unrelated state changes from cancelling an in-flight character roll.
  const diceFingerprint = dice.map((die) => [
    die.sides, die.result, die.sign, die.dropped ? 1 : 0, die.exploded ? 1 : 0,
  ].join(':')).join('|');
  const hasRawDice = Array.isArray(rolls) && rolls.length > 0;
  // Build the remote event from exactly the same displayed die faces, not
  // from the original numeric arrays. Only primitive fingerprint changes
  // invalidate it; the event cannot be cancelled by a fresh array reference.
  const reportableDice = useMemo(() => {
    if (isFixedDamage || !hasRawDice) return [];
    return diceFingerprint.split('|').map(fingerprint => {
      const [sides, result, sign, dropped, exploded] = fingerprint.split(':');
      return {
        sides: Number(sides), result: Number(result), sign: Number(sign),
        dropped: dropped === '1', exploded: exploded === '1',
      };
    });
  }, [diceFingerprint, isFixedDamage, hasRawDice]);
  const [showTotal, setShowTotal] = useState(false);
  const [revealedKey, setRevealedKey] = useState('');
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(getPrefersReducedMotion);
  const [trayLoadFailed, setTrayLoadFailed] = useState(false);

  // three.js and cannon-es are a large chunk, so they are only fetched once
  // a roll is actually shown, and never for a viewer on reduced motion.
  // While the chunk is loading, show a neutral "Preparing" status instead
  // of flashing the retired flat result before the physical throw appears.
  // A genuine load failure still falls back so a table never loses a roll.
  // The viewer's roller style (Settings): the tray or the tower.
  const [diceStyle, setDiceStyle] = useState(() => ({ style: loadDiceStyle(), towerSkin: loadTowerSkinId(), towerCamera: loadTowerCamera() }));
  useEffect(() => subscribeDiceStyle(setDiceStyle), []);
  const flatOnly = prefersReducedMotion;
  const rig = diceStyle.style === 'tower' ? 'tower' : 'tray';

  const [TrayOverlay, setTrayOverlay] = useState(null);
  useEffect(() => {
    if (flatOnly || !visible || TrayOverlay || isFixedDamage) return undefined;

    let cancelled = false;
    setTrayLoadFailed(false);
    loadDiceTray3D()
      .then((Overlay) => { if (!cancelled) setTrayOverlay(() => Overlay); })
      .catch(() => { if (!cancelled) setTrayLoadFailed(true); });

    return () => { cancelled = true; };
  }, [flatOnly, visible, TrayOverlay, isFixedDamage, rollId]);

  useEffect(() => { onCloseRef.current = onClose || onComplete; }, [onClose, onComplete]);
  useEffect(() => { onRevealRef.current = onReveal; }, [onReveal]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updatePreference = () => setPrefersReducedMotion(mediaQuery.matches);
    updatePreference();
    mediaQuery.addEventListener?.('change', updatePreference);
    return () => mediaQuery.removeEventListener?.('change', updatePreference);
  }, []);

  const keptDice = useMemo(() => {
    const kept = dice.filter((die) => !die.dropped);
    return kept.length ? kept : dice;
  }, [dice]);

  const rollDetail = useMemo(() => {
    if (isFixedDamage) return `Fixed damage: ${fixedBase}${formatModifier(modifier)}`;
    const base = dice.map((die) => {
      const chainPrefix = die.exploded ? '↳ ' : '';
      const signPrefix = die.sign < 0 ? '−' : '';
      const suffix = die.dropped ? ' dropped' : die.exploded ? ' exploding' : '';
      return `${chainPrefix}${signPrefix}d${die.sides}: ${die.result}${suffix}`;
    }).join(' • ');
    return `${base}${formatModifier(modifier)}`;
  }, [modifier, dice, isFixedDamage, fixedBase]);

  const diceSubtotal = useMemo(
    () => keptDice.reduce((sum, die) => sum + Number(die.contribution ?? ((die.sign || 1) * Number(die.result || 0))), 0),
    [keptDice],
  );
  const keptPositiveD20s = useMemo(() => keptDice.filter((die) => die.sides === 20 && die.sign > 0), [keptDice]);
  const natural20 = keptPositiveD20s.length === 1 && keptPositiveD20s[0].result === 20;
  const natural1 = keptPositiveD20s.length === 1 && keptPositiveD20s[0].result === 1;
  const finalCrit = Boolean(isCrit || natural20);
  const finalFumble = Boolean(!finalCrit && (isFumble || natural1));
  const revealKey = rollId || `${label}-${finalTotal}-${modifier}-${diceFingerprint}`;

  // The tower for this roll. "Surprise me" picks one design per roll (not per
  // render) and never the same one twice running.
  const towerSkinForRoll = useMemo(() => {
    const chosen = resolveTowerSkinId(diceStyle.towerSkin, lastSurpriseSkin);
    lastSurpriseSkin = chosen;
    return chosen;
    // revealKey is listed only to identify the roll: a new roll, a new pick.
  }, [diceStyle.towerSkin, revealKey]);
  const isResultRevealed = showTotal && revealedKey === revealKey;
  const revealNow = useCallback(() => {
    setShowTotal(true);
    setRevealedKey(revealKey);
    if (revealedKeyRef.current === revealKey) return;
    revealedKeyRef.current = revealKey;
    onRevealRef.current?.({
      total: finalTotal,
      isCrit: finalCrit,
      isFumble: finalFumble,
    });
  }, [revealKey, finalTotal, finalCrit, finalFumble]);

  // Bind the throw when it starts. A long 3D animation can outlive a
  // navigation, an account change, or a refresh of the sheet data.
  useEffect(() => {
    if (!visible || theme !== 'player') {
      originRef.current = null;
      return;
    }
    if (originRef.current?.key === revealKey) return;
    const id = currentCharacterId();
    const owner = id && rollOwner();
    originRef.current = {
      key: revealKey, id, owner, recorded: false,
      link: rollCharacter ? linkedCharacter(rollCharacter, id, owner) : undefined,
    };
  }, [visible, theme, revealKey, rollCharacter]);

  useEffect(() => {
    const origin = originRef.current;
    if (!isResultRevealed || !origin?.owner || origin.recorded || origin.owner !== rollOwner()) return;
    origin.recorded = true;
    const { id, owner } = origin;
    // A revealed roll is complete even if the tray closes immediately.
    // Sheet rolls already have the link. Only a standalone roller needs
    // a lookup, and a later throw must never inherit that response.
    const record = async () => {
      const link = origin.link === undefined ? await readRollCharacter(id, owner) : origin.link;
      if (!link?.campaignId || rollOwner() !== owner) return;
      const result = await recordRemoteRoll(link.campaignId, {
        actor: link.characterName,
        actor_type: 'player',
        character_id: link.characterId,
        character_name: link.characterName,
        label: label || 'Player Roll',
        notation: isFixedDamage ? 'Fixed damage' : label || '',
        total: finalTotal,
        modifier,
        rolls: reportableDice,
        visibleRolls: reportableDice.filter(die => !die.dropped),
        isCrit: finalCrit,
        isFumble: finalFumble,
        explosionCount: reportableDice.filter(die => die.exploded).length,
      });
      if (result?.syncFailed && !result.staleAccount && owner === rollOwner()) {
        toast.warning('Campaign roll could not be confirmed');
      }
    };
    record().catch(() => {
      if (owner === rollOwner()) toast.warning('Campaign roll could not be confirmed');
    });
  }, [isResultRevealed, revealKey, label, finalTotal, modifier, reportableDice, isFixedDamage, finalCrit, finalFumble]);

  useEffect(() => {
    if (!visible || typeof window === 'undefined') {
      setShowTotal(false);
      setRevealedKey('');
      revealedKeyRef.current = '';
      return undefined;
    }
    // Fixed damage has no dice to animate: reveal the result immediately.
    setShowTotal(false);
    if (isFixedDamage) {
      revealNow();
      return undefined;
    }
    const waitingForTray = !flatOnly && !TrayOverlay && !trayLoadFailed;
    if (waitingForTray) return undefined;
    const usingTray = !flatOnly && Boolean(TrayOverlay);
    const delay = prefersReducedMotion
      ? REDUCED_MOTION_REVEAL_DELAY
      : usingTray ? (rig === 'tower' ? TOWER_REVEAL_CEILING : TRAY_REVEAL_CEILING) : REVEAL_DELAY;

    const revealTimer = window.setTimeout(revealNow, delay);
    return () => window.clearTimeout(revealTimer);
  }, [visible, diceFingerprint, finalTotal, prefersReducedMotion, flatOnly, rig, TrayOverlay, trayLoadFailed, rollId, isFixedDamage, revealNow]);

  useEffect(() => {
    if (!visible || !isResultRevealed || typeof window === 'undefined') return undefined;
    const closeTimer = window.setTimeout(() => { onCloseRef.current?.(); }, HOLD_AFTER_REVEAL);
    return () => window.clearTimeout(closeTimer);
  }, [visible, isResultRevealed, finalTotal, rollId]);

  useEffect(() => {
    if (!visible || typeof window === 'undefined') return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current?.();
      }
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        revealNow();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [visible, revealNow]);

  if (!visible || typeof document === 'undefined') return null;

  const waitingForTray = !isFixedDamage && !flatOnly && !TrayOverlay && !trayLoadFailed;
  if (waitingForTray) {
    return createPortal(
      <div className="rq-dice-preparing" role="status" aria-live="polite" data-testid="dice-3d-preparing">
        <Dices size={18} aria-hidden="true" />
        <span>Preparing 3D dice…</span>
      </div>,
      document.body,
    );
  }

  const formulaText = resultCaption || (isFixedDamage
    ? `Fixed damage: ${fixedBase}${formatModifier(modifier)} = ${finalTotal}`
    : `${diceSubtotal}${formatModifier(modifier)} = ${finalTotal}`);

  // Physical tumbling dice by default; the flat overlay stays the
  // presentation for viewers who ask for reduced motion
  // (docs/UI_DESIGN_SYSTEM.md requires honouring prefers-reduced-motion),
  // and remains the honest fallback if the 3D chunk or WebGL cannot load.
  // Both take the same props.
  const Overlay = (!isFixedDamage && !flatOnly && TrayOverlay) || FlatDiceResultOverlay;

  return createPortal(
    <Overlay
      rollId={rollId}
      dyeId={dyeId}
      total={finalTotal}
      label={label}
      rollDetail={rollDetail}
      formulaText={formulaText}
      rolls={dice}
      isRevealed={isResultRevealed}
      isCrit={finalCrit}
      isFumble={finalFumble}
      isFixedDamage={isFixedDamage}
      resultTone={resultTone}
      onRevealNow={revealNow}
      onClose={() => onCloseRef.current?.()}
      shape={shape}
      anchorSelector={anchorSelector}
      rig={rig}
      towerSkin={towerSkinForRoll}
      towerIntroMs={towerIntroMsFor(diceStyle.towerCamera)}
    />,
    document.body,
  );
}
