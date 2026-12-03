import React from 'react';

/**
 * The last few rolls made on this sheet, newest first, shown on the Dice
 * page. See rollHistory.js for what a line holds.
 */
export default function HexRollHistory({ history = [], onClear }) {
  if (!history.length) return null;
  return (
    <section className="hex-roll-history" aria-label="Recent rolls" data-testid="hex-roll-history">
      <header className="hex-roll-history__head">
        <h2>Recent rolls</h2>
        <button type="button" className="hex-roll-history__clear" onClick={onClear} data-testid="hex-roll-history-clear">Clear</button>
      </header>
      <ol className="hex-roll-history__list">
        {history.map((roll) => (
          <li key={roll.id} className={`hex-roll-history__row is-${roll.outcome}`}>
            <span className="hex-roll-history__label">{roll.label}</span>
            {roll.breakdown && <span className="hex-roll-history__sum">{roll.breakdown}</span>}
            <strong aria-label={`Total ${roll.total}${roll.outcome === 'crit' ? ', natural 20' : roll.outcome === 'fumble' ? ', natural 1' : ''}`}>{roll.total}</strong>
          </li>
        ))}
      </ol>
    </section>
  );
}
