/**
 * Recent rolls on the character sheet.
 *
 * The list lives in memory for as long as the sheet is open. Nothing is
 * saved to the character or the server: it only answers "what did I get?"
 */

export const ROLL_HISTORY_LIMIT = 10;

const resultOf = (roll) => (typeof roll === 'object' && roll !== null ? Number(roll.result) : Number(roll));
const isDropped = (roll) => typeof roll === 'object' && roll !== null && Boolean(roll.dropped);

/** "14 + 3" for a d20 check, "4 + 6 + 2" for 3d6, "17" for a bare die. */
export function rollBreakdown(rolls = [], modifier = 0) {
  const kept = rolls.filter((roll) => !isDropped(roll)).map(resultOf).filter(Number.isFinite);
  const bonus = Number(modifier) || 0;
  let text = kept.join(' + ');
  if (bonus > 0) text += ` + ${bonus}`;
  if (bonus < 0) text += ` − ${Math.abs(bonus)}`;
  return text;
}

/** Turn a roll the sheet showed (its "burst") into one history line. */
export function historyEntry(burst) {
  if (!burst || !Number.isFinite(Number(burst.total))) return null;
  const single20 = burst.sides === 20 && Number.isFinite(Number(burst.d20));
  const breakdown = rollBreakdown(burst.rolls, burst.modifier);
  return {
    id: burst.rollId || `${burst.label}-${burst.total}`,
    label: String(burst.label || 'Roll'),
    total: Number(burst.total),
    // A bare single die needs no sum beside its total.
    breakdown: breakdown === String(Number(burst.total)) ? '' : breakdown,
    outcome: single20 && Number(burst.d20) === 20 ? 'crit' : single20 && Number(burst.d20) === 1 ? 'fumble' : 'normal',
  };
}

/** Newest first, no duplicates, capped at the limit. */
export function addToHistory(history = [], entry, limit = ROLL_HISTORY_LIMIT) {
  if (!entry) return history;
  return [entry, ...history.filter((item) => item.id !== entry.id)].slice(0, limit);
}
