import { rollDie } from './diceRoller';

function normaliseDash(value) {
  return String(value || '').replace(/–/g, '-');
}

export function parseRollTableRange(range) {
  const text = normaliseDash(range).trim();
  const match = text.match(/^(\d{1,16})(?:\s*-\s*(\d{1,16}))?$/);
  if (!match) return null;

  const first = Number(match[1]);
  const second = match[2] === undefined ? first : Number(match[2]);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(second)) return null;

  return {
    min: Math.min(first, second),
    max: Math.max(first, second),
  };
}

export function parseRollTableDie(die = '') {
  const match = String(die || '').trim().match(/^d(\d{1,16})$/i);
  if (!match) return null;
  const sides = Number(match[1]);
  return Number.isSafeInteger(sides) && sides >= 2 ? sides : null;
}

// New tables fit their rows. An existing explicit die can be wider than
// the rows (e.g. a d100 table with no event on some numbers).
export function dieForTable(entries = [], prior = '') {
  if (!entries.length || prior === 'reference') return 'reference';
  let sides = parseRollTableDie(prior) || 0;
  for (const entry of entries) {
    const range = parseRollTableRange(entry?.range);
    if (!range) return 'reference';
    sides = Math.max(sides, range.max);
  }
  return sides >= 2 ? `d${sides}` : 'reference';
}

export function resolveRollTableResult({ die = '', entries = [] } = {}, rng = Math.random) {
  const sides = parseRollTableDie(die);
  if (!sides) {
    return { valid: false, error: 'This table does not have a valid die such as d20 or d100.' };
  }

  const parsedEntries = (Array.isArray(entries) ? entries : [])
    .map((entry) => ({ entry, range: parseRollTableRange(entry?.range) }))
    .filter(({ range }) => range);

  if (!parsedEntries.length || parsedEntries.length !== entries.length) {
    return { valid: false, error: 'Every rollable table row needs a numeric range.' };
  }

  const outOfBounds = parsedEntries.find(({ range }) => range.min < 1 || range.max > sides);
  if (outOfBounds) {
    return {
      valid: false,
      error: `Range ${outOfBounds.entry?.range} falls outside d${sides}.`,
    };
  }

  parsedEntries.sort((a, b) => a.range.min - b.range.min);
  if (parsedEntries.some(({ range }, i) => i > 0 && range.min <= parsedEntries[i - 1].range.max)) {
    return { valid: false, error: 'Table ranges overlap. Give each roll a single outcome.' };
  }

  const roll = rollDie(sides, rng);
  const matched = parsedEntries.find(({ range }) => roll >= range.min && roll <= range.max);

  if (!matched) {
    return {
      valid: false,
      error: `Rolled ${roll} on d${sides}, but no table row covers that result.`,
      sides,
      roll,
    };
  }

  return {
    valid: true,
    error: '',
    sides,
    roll,
    entry: matched.entry,
  };
}
