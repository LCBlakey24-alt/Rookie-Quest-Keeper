import React, { useMemo, useState } from 'react';

import { SKILLS } from '@/components/clean-sheet/cleanSheetUtils';
import { skillModifier } from '@/data/skillModifiers';
import { deriveWalkingSpeed } from '@/data/characterCombatDerivations';
import { formatModifier } from './hexSheetModel';
import { recoveryState } from './recoveryModel';
import './hexSheetBoard.css';

/** The panel's tabs on a big screen, in order. */
export const BOARD_TABS = [
  { id: 'actions', label: 'Actions' },
  { id: 'magic', label: 'Magic' },
  { id: 'equipment', label: 'Equipment' },
  { id: 'traits', label: 'Traits' },
  { id: 'notes', label: 'Notes' },
];

/** Dice the board's dice row offers; the d20 is drawn larger. */
export const BOARD_DICE = [4, 6, 8, 10, 12, 20, 100];

/**
 * Every skill with its modifier, from the shared skill rules
 * (proficiency, Expertise, Jack of All Trades).
 */
export function boardSkillRows(character, proficiencyBonus) {
  return SKILLS.map(([skill, ability]) => ({ skill, ability, ...skillModifier(character, skill, ability, proficiencyBonus) }));
}

/** 10 + Perception, the number a GM asks for. */
export function passivePerception(skillRows) {
  const perception = skillRows.find((row) => row.skill === 'Perception');
  return 10 + (perception ? perception.modifier : 0);
}

/**
 * The character sheet laid out for a tablet or desktop: everything is on
 * screen at once instead of behind the wheel.
 *
 * Top row: hit points, AC, initiative, speed, proficiency, Hit Dice and
 * conditions. Below: abilities and saving throws, skills, and a panel with
 * tabs for actions, magic, equipment, traits and notes, with the dice row
 * underneath. Every number rolls exactly as it does on the wheel, through
 * the same handlers; the panels are the same components the wheel opens.
 *
 * It only lays things out: the sheet owns the character, saving and rolls.
 */
export default function HexSheetBoard({
  character,
  rows,
  vitals,
  proficiencyBonus,
  conditions,
  panels,
  lastRoll,
  onRoll,
  onRollDie,
  onOpenHp,
  onOpenDeathSaves,
  onMoreDice,
}) {
  const [tab, setTab] = useState('actions');
  const skills = useMemo(() => boardSkillRows(character, proficiencyBonus), [character, proficiencyBonus]);
  const recovery = recoveryState(character);
  const hitDiceLeft = recovery.hitDiceRemaining;
  const hpShare = vitals.maxHp > 0 ? Math.max(0, Math.min(1, vitals.currentHp / vitals.maxHp)) : 0;
  const hpTone = hpShare <= 0.25 ? 'is-low' : hpShare <= 0.5 ? 'is-mid' : '';

  return (
    <div className="hex-board" data-testid="hex-board">
      <section className="hex-board__vitals" aria-label="Vital statistics">
        <button
          type="button"
          className={`hex-board__card hex-board__hp ${hpTone}`.trim()}
          onClick={onOpenHp}
          data-testid="hex-board-hp"
          aria-label={`Hit points ${vitals.currentHp} of ${vitals.maxHp}${vitals.tempHp ? `, plus ${vitals.tempHp} temporary` : ''}. Adjust hit points, rest or spend Hit Dice.`}
        >
          <span className="hex-board__label">Hit points</span>
          <span className="hex-board__hp-value"><strong>{vitals.currentHp}</strong> / {vitals.maxHp}{vitals.tempHp > 0 && <em> +{vitals.tempHp} temp</em>}</span>
          <span className="hex-board__hp-bar" aria-hidden="true"><i style={{ width: `${Math.round(hpShare * 100)}%` }} /></span>
          <span className="hex-board__hint">Adjust · Rest</span>
        </button>
        <div className="hex-board__card hex-board__stat" role="group" aria-label={`Armour class ${vitals.armorClass}`}>
          <span className="hex-board__label">AC</span><strong>{vitals.armorClass}</strong>
        </div>
        <button type="button" className="hex-board__card hex-board__stat" onClick={() => onRoll('Initiative', vitals.initiative)} data-testid="hex-board-initiative" aria-label={`Initiative ${formatModifier(vitals.initiative)}. Roll initiative.`}>
          <span className="hex-board__label">Initiative</span><strong>{formatModifier(vitals.initiative)}</strong>
        </button>
        <div className="hex-board__card hex-board__stat" role="group" aria-label={`Speed ${deriveWalkingSpeed(character)} feet`}>
          <span className="hex-board__label">Speed</span><strong>{deriveWalkingSpeed(character)}</strong>
        </div>
        <div className="hex-board__card hex-board__stat" role="group" aria-label={`Proficiency bonus ${formatModifier(proficiencyBonus)}`}>
          <span className="hex-board__label">Proficiency</span><strong>{formatModifier(proficiencyBonus)}</strong>
        </div>
        <div className="hex-board__card hex-board__stat" role="group" aria-label={`Hit Dice ${hitDiceLeft} of ${recovery.hitDiceTotal} left`}>
          <span className="hex-board__label">Hit Dice</span><strong>{hitDiceLeft}/{recovery.hitDiceTotal}</strong>
        </div>
        <div className="hex-board__card hex-board__conditions">
          <span className="hex-board__label">Conditions</span>
          {conditions}
          {recovery.showDeathSaves && (
            <button type="button" className="hex-board__death" onClick={onOpenDeathSaves} data-testid="hex-board-death-saves">
              {recovery.currentHp <= 0 ? 'Dying: death saves' : 'Death saves'}
            </button>
          )}
        </div>
      </section>

      <div className="hex-board__columns">
        <section className="hex-board__card hex-board__abilities" aria-label="Abilities and saving throws">
          <div className="hex-board__head"><h2>Abilities</h2><span className="hex-board__label">Tap to roll</span></div>
          <div className="hex-board__ability-grid">
            {rows.map((row) => (
              <button key={row.key} type="button" className="hex-board__ability" onClick={() => onRoll(`${row.name} Check`, row.check)} data-testid={`hex-board-ability-${row.key}`} aria-label={`${row.name} ${row.score}: roll a check, ${formatModifier(row.check)}`}>
                <strong>{formatModifier(row.check)}</strong>
                <span>{row.short}</span>
                <em>{row.score}</em>
              </button>
            ))}
          </div>
          <div className="hex-board__head hex-board__head--gap"><h2>Saving throws</h2></div>
          <ul className="hex-board__rows">
            {rows.map((row) => (
              <li key={row.key}>
                <button type="button" onClick={() => onRoll(`${row.name} Save`, row.save)} data-testid={`hex-board-save-${row.key}`} aria-label={`${row.name} saving throw ${formatModifier(row.save)}${row.saveProficient ? ', proficient' : ''}. Roll.`}>
                  <i className={`hex-board__dot${row.saveProficient ? ' is-on' : ''}`} aria-hidden="true" />
                  <span>{row.name}</span>
                  <strong>{formatModifier(row.save)}</strong>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="hex-board__card hex-board__skills" aria-label="Skills">
          <div className="hex-board__head"><h2>Skills</h2><span className="hex-board__label">Passive Perception {passivePerception(skills)}</span></div>
          <ul className="hex-board__rows">
            {skills.map((row) => (
              <li key={row.skill}>
                <button type="button" onClick={() => onRoll(row.skill, row.modifier)} data-testid={`hex-board-skill-${row.skill.toLowerCase().replace(/\s+/g, '-')}`} aria-label={`${row.skill} ${formatModifier(row.modifier)}${row.expertise ? ', expertise' : row.proficient ? ', proficient' : ''}. Roll.`}>
                  <i className={`hex-board__dot${row.expertise ? ' is-expert' : row.proficient ? ' is-on' : ''}`} aria-hidden="true" />
                  <span>{row.skill}</span>
                  <strong>{formatModifier(row.modifier)}</strong>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="hex-board__card hex-board__panel" aria-label="Actions, magic, equipment, traits and notes">
          <div className="hex-board__tabs" role="tablist" aria-label="Sheet sections">
            {BOARD_TABS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="tab"
                id={`hex-board-tab-${entry.id}`}
                aria-selected={tab === entry.id}
                aria-controls="hex-board-tabpanel"
                className={tab === entry.id ? 'is-on' : ''}
                onClick={() => setTab(entry.id)}
                data-testid={`hex-board-tab-${entry.id}`}
              >
                {entry.label}
              </button>
            ))}
          </div>
          <div className="hex-board__tabpanel" role="tabpanel" id="hex-board-tabpanel" aria-labelledby={`hex-board-tab-${tab}`} data-testid="hex-board-tabpanel">
            {panels[tab]}
          </div>
          <div className="hex-board__dice" role="group" aria-label="Roll dice">
            {BOARD_DICE.map((sides) => (
              <button key={sides} type="button" className={sides === 20 ? 'is-d20' : ''} onClick={() => onRollDie(sides)} data-testid={`hex-board-die-${sides}`} aria-label={`Roll a d${sides}`}>d{sides}</button>
            ))}
            <button type="button" className="hex-board__more-dice" onClick={onMoreDice} data-testid="hex-board-more-dice">More dice</button>
            <span className="hex-board__last" aria-live="polite" data-testid="hex-board-last-roll">
              {lastRoll ? <>Last roll: {lastRoll.label} <strong>{lastRoll.total}</strong>{lastRoll.breakdown ? ` (${lastRoll.breakdown})` : ''}</> : 'No rolls yet'}
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}
