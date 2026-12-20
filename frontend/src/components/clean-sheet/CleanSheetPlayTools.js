import React, { useRef, useState } from 'react';
import { Coffee, Dices, History, Moon, RotateCcw, Skull, Sparkles, Star } from 'lucide-react';
import { toast } from 'sonner';

import apiClient from '@/lib/apiClient';
import { restBlockReason } from '@/data/characterRestRules';
import { readRollCharacter, rollOwner } from '@/lib/rollCharacter';
import { recordRemoteRoll } from '@/lib/sessionRollStats';
import { COMMON_CONDITIONS, fmt, parseHitDie } from './cleanSheetUtils';
import { DeathSaveTrack } from './CleanSheetCommon';
import { currentCharacterId } from '@/lib/characterRoute';

const getCharacterIdFromPath = currentCharacterId;

export default function CleanSheetPlayTools({
  activeConditions,
  concentratingName,
  concentrationInput,
  currentHp,
  deathSaveFailures,
  deathSaveSuccesses,
  exhaustionLevel,
  hitDice,
  hitDiceRemaining,
  maxHp,
  passiveScores,
  rollBonus,
  rollHistory,
  rollMode,
  savingQuickState,
  showConditionPicker,
  showConcentrationInput,
  showDeathSaves,
  showRollHistory,
  onEndConcentration,
  onLongRest,
  onRollBonusChange,
  onRollDeathSave,
  onRollHistoryToggle,
  onRollModeChange,
  onSaveConcentration,
  onSetConcentrationInput,
  onShortRest,
  onSpendHitDie,
  onShowConditionPickerChange,
  onShowConcentrationInputChange,
  onToggleCondition,
  onToggleDeathSave,
  onToggleInspiration,
  onResetDeathSaves,
  hasInspiration,
}) {
  const [manualLabel, setManualLabel] = useState('Ability Check');
  const [manualD20, setManualD20] = useState('');
  const [manualTotal, setManualTotal] = useState('');
  const [loggingManualRoll, setLoggingManualRoll] = useState(false);
  const failedManualRollRef = useRef(null);
  const [checkingRest, setCheckingRest] = useState(false);

  const hitDieInfo = parseHitDie(hitDice);
  const hitDiceTotal = hitDieInfo.total;
  const hitDieLabel = `d${hitDieInfo.sides}`;
  const safeHitDiceRemaining = Math.max(0, Number(hitDiceRemaining) || 0);
  const passivePerception = passiveScores.find(([label]) => label === 'Perception')?.[1] ?? 10;
  const activeStatusCount = activeConditions.length + (exhaustionLevel > 0 ? 1 : 0);

  const saveConcentration = () => {
    const spellName = concentrationInput.trim();
    if (!spellName) return;
    onSaveConcentration(spellName);
  };

  const fetchCurrentCharacter = async () => {
    const characterId = getCharacterIdFromPath();
    if (!characterId) throw new Error('Could not find this character sheet');
    const response = await apiClient.get(`/characters/${characterId}`);
    return { characterId, character: response.data?.character || response.data || {} };
  };

  const runRest = async (type) => {
    const handler = type === 'long' ? onLongRest : onShortRest;
    if (!handler || checkingRest || savingQuickState) return;

    if (Number(currentHp) > 0) {
      handler();
      return;
    }

    setCheckingRest(true);
    try {
      const { character } = await fetchCurrentCharacter();
      const blocked = restBlockReason(character, type === 'long' ? 'long' : 'short');
      if (blocked) {
        toast.error(blocked);
        return;
      }
      handler();
    } catch (error) {
      toast.error(error?.response?.data?.detail || error?.message || 'Could not verify rest eligibility');
    } finally {
      setCheckingRest(false);
    }
  };

  const logManualRoll = async () => {
    if (loggingManualRoll) return;
    const d20 = Number(manualD20);
    const total = manualTotal === '' ? d20 : Number(manualTotal);
    if (!Number.isInteger(d20) || d20 < 1 || d20 > 20) {
      toast.error('Enter the d20 result from 1 to 20');
      return;
    }
    if (!Number.isSafeInteger(total)) {
      toast.error('Enter a whole-number total, or leave it blank to use the d20 result');
      return;
    }
    // Match the campaign roll endpoint's maximum modifier.
    if (Math.abs(total - d20) > 1_000_000) {
      toast.error('That modifier is too large to record. Check the total and try again.');
      return;
    }

    const characterId = getCharacterIdFromPath();
    if (!characterId) {
      toast.error('Could not find this character sheet');
      return;
    }

    const owner = rollOwner();
    if (!owner) {
      toast.error('Sign in to log a campaign roll');
      return;
    }
    setLoggingManualRoll(true);
    try {
      const link = await readRollCharacter(characterId, owner);
      if (owner !== rollOwner() || characterId !== getCharacterIdFromPath()) return;
      if (!link) {
        toast.error('Could not confirm this character sheet');
        return;
      }
      const { campaignId, characterName } = link;
      if (!campaignId) {
        toast.info('This character is not linked to a campaign yet', { description: 'Manual rolls only count towards campaign stats once the character is in a campaign.' });
        return;
      }

      const label = manualLabel.trim() || 'Physical d20 Roll';
      const signature = JSON.stringify([owner, campaignId, characterId, label, d20, total]);
      const retryId = failedManualRollRef.current?.signature === signature
        ? failedManualRollRef.current.id : '';
      const result = await recordRemoteRoll(campaignId, {
        actor: characterName,
        actor_type: 'player',
        character_id: characterId,
        character_name: characterName,
        label,
        ...(retryId ? { client_event_id: retryId } : {}),
        notation: 'physical d20',
        total,
        modifier: total - d20,
        rolls: [{ sides: 20, result: d20 }],
        visibleRolls: [{ sides: 20, result: d20 }],
        isCrit: d20 === 20,
        isFumble: d20 === 1,
        explosionCount: 0,
      });
      if (result?.staleAccount || owner !== rollOwner() || characterId !== getCharacterIdFromPath()) return;
      if (result?.syncFailed || (!result?.id && !result?.queued)) {
        failedManualRollRef.current = { signature, id: result?.id };
        toast.error('Could not sync physical roll', { description: 'The campaign did not confirm this roll. Try again with the same values.' });
      } else {
        failedManualRollRef.current = null;
        if (result?.queued) {
          toast.info('Physical roll saved offline', { description: 'It can sync when you are connected and signed in.' });
        } else {
          toast.success('Physical roll logged', { description: 'This will count towards the end-session stats.' });
        }
        setManualD20('');
        setManualTotal('');
      }
    } catch (error) {
      if (owner === rollOwner() && characterId === getCharacterIdFromPath()) toast.error('Could not log physical roll');
    } finally {
      setLoggingManualRoll(false);
    }
  };

  return (
    <>
      <section className="clean-sheet-turn-strip" data-testid="player-turn-strip">
        <div><span>Roll mode</span><strong>{rollMode === 'normal' ? 'Normal' : rollMode === 'advantage' ? 'Advantage' : 'Disadvantage'}</strong></div>
        <div><span>Passive Perception</span><strong>{passivePerception}</strong></div>
        <div><span>Status</span><strong>{activeStatusCount ? activeStatusCount : 'Clear'}</strong></div>
        <div><span>Hit Dice</span><strong>{safeHitDiceRemaining}/{hitDiceTotal} {hitDieLabel}</strong></div>
        <div><span>Concentration</span><strong>{concentratingName || 'None'}</strong></div>
      </section>

      <section className="clean-sheet-mobile-tools clean-sheet-turn-tools" data-testid="mobile-play-essentials">
        <div className="clean-sheet-status-row clean-sheet-status-row--single">
          <button type="button" className={`clean-sheet-inspiration ${hasInspiration ? 'active' : ''}`} onClick={onToggleInspiration} disabled={savingQuickState} data-testid="inspiration-toggle">
            <Star size={17} /> {hasInspiration ? 'Inspired' : 'Inspiration'}
          </button>
        </div>

        <div className="clean-sheet-roll-controls" data-testid="roll-controls">
          {/* role="radiogroup" so the aria-label is actually announced (a bare
            * div has no role), and aria-checked so the selected mode is exposed
            * to assistive tech — previously it was signalled by colour alone. */}
          <div className="clean-sheet-roll-mode-group" role="radiogroup" aria-label="Roll mode">
            {['normal', 'advantage', 'disadvantage'].map(mode => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={rollMode === mode}
                className={rollMode === mode ? 'active' : ''}
                onClick={() => onRollModeChange(mode)}
              >
                {mode === 'normal' ? 'Normal' : mode === 'advantage' ? 'Adv' : 'Dis'}
              </button>
            ))}
          </div>
          <label>
            <span>Bonus</span>
            <input type="number" value={rollBonus} onChange={(event) => onRollBonusChange(event.target.value)} aria-label="Custom roll bonus" />
          </label>
        </div>

        <div className="clean-sheet-recovery-panel" data-testid="rest-recovery-panel">
          <div className="clean-sheet-recovery-header">
            <span><Coffee size={16} /> Rest & Recovery</span>
            <strong>{safeHitDiceRemaining}/{hitDiceTotal} {hitDieLabel}</strong>
          </div>
          <div className="clean-sheet-recovery-actions clean-sheet-recovery-actions--rests">
            <button type="button" onClick={() => runRest('short')} disabled={savingQuickState || checkingRest} data-testid="short-rest-btn">
              <Coffee size={17} /> Short Rest
            </button>
            <button type="button" onClick={() => runRest('long')} disabled={savingQuickState || checkingRest} data-testid="long-rest-btn">
              <Moon size={17} /> Long Rest
            </button>
            <button
              type="button"
              onClick={onSpendHitDie}
              disabled={!onSpendHitDie || savingQuickState || safeHitDiceRemaining <= 0 || Number(currentHp) >= Number(maxHp)}
              data-testid="spend-hit-die-btn"
            >
              <Dices size={17} /> {savingQuickState ? 'Spending...' : `Spend ${hitDieLabel}`}
            </button>
          </div>
          <p className="clean-sheet-recovery-help">
            Short rest keeps HP as-is unless you spend Hit Dice. Long rest restores HP, clears temp HP, and recovers rest resources.
          </p>
        </div>

        <div className="clean-sheet-recovery-panel clean-sheet-concentration-panel" data-testid="concentration-row">
          <div className="clean-sheet-recovery-header">
            <span><Sparkles size={16} /> Concentration</span>
            <strong>{concentratingName || 'None'}</strong>
          </div>
          <div className="clean-sheet-concentration-actions">
            {concentratingName ? (
              <button type="button" onClick={onEndConcentration} disabled={savingQuickState}>
                End Concentration
              </button>
            ) : (
              <button type="button" onClick={() => onShowConcentrationInputChange(prev => !prev)} disabled={savingQuickState}>
                Set Concentration
              </button>
            )}
          </div>
          {showConcentrationInput && !concentratingName && (
            <div className="clean-sheet-concentration-input-row">
              <input
                type="text"
                placeholder="Spell name…"
                value={concentrationInput}
                onChange={event => onSetConcentrationInput(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter' && concentrationInput.trim()) saveConcentration(); }}
                className="clean-sheet-input"
              />
              <button type="button" disabled={!concentrationInput.trim() || savingQuickState} onClick={saveConcentration}>
                Save
              </button>
            </div>
          )}
        </div>

        <div className="clean-sheet-recovery-panel" data-testid="physical-roll-logger">
          <div className="clean-sheet-recovery-header">
            <span><Dices size={16} /> Log Physical Roll</span>
            <strong>Optional</strong>
          </div>
          <p className="clean-sheet-recovery-help">
            Rolling real dice? Log the d20 and total for end-session stats.
          </p>
          <div className="clean-sheet-manual-roll-grid">
            <label>
              <span>Roll</span>
              <input type="text" disabled={loggingManualRoll} value={manualLabel} onChange={event => setManualLabel(event.target.value)} placeholder="Attack, save, check..." />
            </label>
            <label>
              <span>d20</span>
              <input type="number" disabled={loggingManualRoll} min="1" max="20" value={manualD20} onChange={event => setManualD20(event.target.value)} placeholder="17" />
            </label>
            <label>
              <span>Total</span>
              <input type="number" disabled={loggingManualRoll} step="1" value={manualTotal} onChange={event => setManualTotal(event.target.value)} placeholder="21" />
            </label>
            <button type="button" onClick={logManualRoll} disabled={loggingManualRoll || !manualD20}>
              {loggingManualRoll ? 'Saving...' : 'Log'}
            </button>
          </div>
        </div>

        <div className="clean-sheet-condition-panel" data-testid="conditions-strip">
          <button type="button" onClick={() => onShowConditionPickerChange(prev => !prev)} className="clean-sheet-condition-toggle">
            Conditions {activeConditions.length > 0 ? `(${activeConditions.length})` : ''}
          </button>
          {exhaustionLevel > 0 && <span className="clean-sheet-condition-chip danger">Exhaustion {exhaustionLevel}</span>}
          {activeConditions.length === 0 && exhaustionLevel === 0 ? (
            <span className="clean-sheet-no-conditions">No active conditions</span>
          ) : (
            activeConditions.map(condition => <span key={condition} className="clean-sheet-condition-chip">{condition}</span>)
          )}
          {showConditionPicker && (
            <div className="clean-sheet-condition-picker">
              {COMMON_CONDITIONS.map(condition => (
                <button
                  key={condition}
                  type="button"
                  aria-pressed={activeConditions.includes(condition)}
                  className={activeConditions.includes(condition) ? 'active' : ''}
                  onClick={() => onToggleCondition(condition)}
                  disabled={savingQuickState}
                >
                  {condition}
                </button>
              ))}
            </div>
          )}
        </div>

        {showDeathSaves && (
          <div className="clean-sheet-death-saves" data-testid="death-saves-panel">
            <div className="clean-sheet-death-title"><Skull size={17} /> Death Saves</div>
            <DeathSaveTrack label="Successes" type="success" count={deathSaveSuccesses} onToggle={onToggleDeathSave} />
            <DeathSaveTrack label="Failures" type="failure" count={deathSaveFailures} onToggle={onToggleDeathSave} />
            <div className="clean-sheet-death-actions">
              <button type="button" onClick={onRollDeathSave}>Roll Death Save</button>
              <button type="button" onClick={onResetDeathSaves}><RotateCcw size={15} /> Reset</button>
            </div>
          </div>
        )}

        <div className="clean-sheet-roll-history-panel" data-testid="roll-history-panel">
          <button type="button" onClick={() => onRollHistoryToggle(prev => !prev)} className="clean-sheet-roll-history-toggle">
            <History size={16} /> Last Rolls {rollHistory.length > 0 ? `(${rollHistory.length})` : ''}
          </button>
          {showRollHistory && (
            <div className="clean-sheet-roll-history-list">
              {rollHistory.length === 0 ? (
                <p>No rolls yet.</p>
              ) : (
                rollHistory.map(entry => (
                  <div key={entry.id}>
                    <span>{entry.label}</span>
                    <strong>{entry.total}</strong>
                    <em>{entry.time} • {entry.mode === 'hit-die' ? `die ${entry.d20}` : `d20 ${entry.d20}`} {fmt(entry.modifier)}{entry.mode && entry.mode !== 'normal' && entry.mode !== 'hit-die' ? ` • ${entry.mode}` : ''}</em>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </section>
    </>
  );
}
