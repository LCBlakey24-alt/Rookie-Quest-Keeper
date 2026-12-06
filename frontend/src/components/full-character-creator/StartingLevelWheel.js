import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

import GuildChoiceWheel from '@/components/guild-motif/GuildChoiceWheel';
import './StartingLevelWheel.css';

const LEVELS = Array.from({ length: 20 }, (_, index) => index + 1);

/** What a level means at the table, so the number is not chosen blind. */
export function levelTierNote(level) {
  const value = Number(level) || 1;
  if (value <= 1) return 'A new adventurer';
  if (value <= 4) return 'Local heroes';
  if (value <= 10) return 'Heroes of the realm';
  if (value <= 16) return 'Masters of the realm';
  return 'Masters of the world';
}

/**
 * The starting level on a wheel. It opens from a button, so the card stays
 * small for the usual level 1 character; the dropdown beside it remains the
 * list form of the same choice.
 *
 * @param {object} props
 * @param {number} props.level
 * @param {(level: number) => void} props.onChange
 * @param {boolean} [props.defaultOpen]  show the wheel straight away (the creator's own Level page)
 */
export default function StartingLevelWheel({ level, onChange, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  const options = useMemo(() => LEVELS.map((value) => ({ id: String(value), label: String(value) })), []);
  const current = Math.min(20, Math.max(1, Number(level) || 1));

  return (
    <div className="starting-level-wheel" data-testid="starting-level-wheel">
      <button
        type="button"
        className="starting-level-wheel__toggle"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        data-testid="starting-level-wheel-toggle"
        aria-label={open ? 'Hide the starting level wheel' : 'Choose the starting level on the wheel'}
      >
        {open ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
        {open ? 'Hide wheel' : 'Wheel'}
      </button>
      {open && (
        <div className="starting-level-wheel__stage">
          <GuildChoiceWheel
            compact
            tickOnTurn
            label="Starting level"
            caption="Start at level"
            options={options}
            value={String(current)}
            onChange={(id) => onChange?.(Number(id))}
            centreNote={levelTierNote(current)}
          />
        </div>
      )}
    </div>
  );
}
