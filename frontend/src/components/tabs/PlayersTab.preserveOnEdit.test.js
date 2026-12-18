/**
 * Regression: editing a player from the GM party roster used to send
 * hp = max HP (healing them) and rebuild notes from the Race/Background/Traits
 * template (wiping the GM's own notes). Edits must preserve both.
 */
import { preservedCurrentHp, preservedGmNotes } from './PlayersTab';

describe('preservedCurrentHp', () => {
  test('a new player starts at full HP', () => {
    expect(preservedCurrentHp(null, 24)).toBe(24);
  });

  test('an edit keeps the player at their current HP', () => {
    expect(preservedCurrentHp({ hp: 9 }, 24)).toBe(9);
  });

  test('an unconscious player stays at 0, not healed to max', () => {
    expect(preservedCurrentHp({ hp: 0 }, 24)).toBe(0);
  });

  test('current HP is clamped when the new maximum is lower', () => {
    expect(preservedCurrentHp({ hp: 30 }, 24)).toBe(24);
  });

  test('a record without a usable hp falls back to the new maximum', () => {
    expect(preservedCurrentHp({ hp: undefined }, 24)).toBe(24);
    expect(preservedCurrentHp({ hp: 'n/a' }, 24)).toBe(24);
  });
});

describe('preservedGmNotes', () => {
  const stored = 'Race: High Elf (Wood)\nBackground: Sage\nTraits: Darkvision, Fey Ancestry\nOwes the party 50gp.\nAfraid of spiders.';

  test('keeps the GM’s own lines and drops only the templated ones', () => {
    expect(preservedGmNotes(stored)).toBe('Owes the party 50gp.\nAfraid of spiders.');
  });

  test('a GM line starting with a template label survives when it is not in the leading block', () => {
    const notes = 'Race: Dwarf\nBackground: Soldier\nTraits: Stonecunning\nTraits: immune to fear (cursed amulet)\nBackground: secretly a spy for the duke';
    expect(preservedGmNotes(notes)).toBe('Traits: immune to fear (cursed amulet)\nBackground: secretly a spy for the duke');
  });

  test('template-only notes leave nothing extra', () => {
    expect(preservedGmNotes('Race: Dwarf\nBackground: Soldier\nTraits: Stonecunning')).toBe('');
  });

  test('empty or missing notes are safe', () => {
    expect(preservedGmNotes('')).toBe('');
    expect(preservedGmNotes(undefined)).toBe('');
  });
});
