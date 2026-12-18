import { ROLL_HISTORY_LIMIT, addToHistory, historyEntry, rollBreakdown } from './rollHistory';

describe('roll breakdown', () => {
  test('a d20 check shows the die and the modifier', () => {
    expect(rollBreakdown([{ result: 14, sides: 20 }], 3)).toBe('14 + 3');
    expect(rollBreakdown([{ result: 9, sides: 20 }], -1)).toBe('9 − 1');
  });

  test('several dice are summed and dropped dice are left out', () => {
    expect(rollBreakdown([{ result: 4 }, { result: 6 }, { result: 2 }], 0)).toBe('4 + 6 + 2');
    expect(rollBreakdown([{ result: 17 }, { result: 5, dropped: true }], 2)).toBe('17 + 2');
  });
});

describe('history entry', () => {
  test('keeps the label, total and sum', () => {
    const entry = historyEntry({ rollId: 'a', label: 'Stealth', rolls: [{ result: 12 }], modifier: 5, total: 17, d20: 12, sides: 20 });
    expect(entry).toEqual({ id: 'a', label: 'Stealth', total: 17, breakdown: '12 + 5', outcome: 'normal' });
  });

  test('a bare single die shows no sum', () => {
    expect(historyEntry({ rollId: 'b', label: 'd8', rolls: [{ result: 6 }], modifier: 0, total: 6, d20: null, sides: 8 }).breakdown).toBe('');
  });

  test('marks a natural 20 and a natural 1 on a single d20 only', () => {
    expect(historyEntry({ rollId: 'c', label: 'Attack', rolls: [{ result: 20 }], modifier: 4, total: 24, d20: 20, sides: 20 }).outcome).toBe('crit');
    expect(historyEntry({ rollId: 'd', label: 'Attack', rolls: [{ result: 1 }], modifier: 4, total: 5, d20: 1, sides: 20 }).outcome).toBe('fumble');
    expect(historyEntry({ rollId: 'e', label: '2d20', rolls: [{ result: 20 }, { result: 3 }], modifier: 0, total: 23, d20: null, sides: 20 }).outcome).toBe('normal');
  });

  test('ignores a roll with no total', () => {
    expect(historyEntry(null)).toBeNull();
    expect(historyEntry({ label: 'x' })).toBeNull();
  });
});

describe('history list', () => {
  const entry = (n) => ({ id: `r${n}`, label: 'd20', total: n, breakdown: '', outcome: 'normal' });

  test('newest first and capped at the limit', () => {
    let list = [];
    for (let n = 1; n <= ROLL_HISTORY_LIMIT + 3; n += 1) list = addToHistory(list, entry(n));
    expect(list).toHaveLength(ROLL_HISTORY_LIMIT);
    expect(list[0].total).toBe(ROLL_HISTORY_LIMIT + 3);
  });

  test('the same roll is never listed twice', () => {
    const list = addToHistory(addToHistory([], entry(1)), entry(1));
    expect(list).toHaveLength(1);
  });

  test('nothing to add leaves the list alone', () => {
    const list = [entry(1)];
    expect(addToHistory(list, null)).toBe(list);
  });
});
