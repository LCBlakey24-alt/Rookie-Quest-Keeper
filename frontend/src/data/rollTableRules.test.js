import {
  dieForTable,
  parseRollTableDie,
  parseRollTableRange,
  resolveRollTableResult,
} from './rollTableRules';

describe('GM roll table rules', () => {
  test('parses single values, normal ranges, and en-dash ranges', () => {
    expect(parseRollTableRange('7')).toEqual({ min: 7, max: 7 });
    expect(parseRollTableRange('10-12')).toEqual({ min: 10, max: 12 });
    expect(parseRollTableRange('20–18')).toEqual({ min: 18, max: 20 });
    expect(parseRollTableRange('A-B')).toBeNull();
  });

  test('accepts ordinary polyhedral table dice', () => {
    expect(parseRollTableDie('d20')).toBe(20);
    expect(parseRollTableDie('D100')).toBe(100);
    expect(parseRollTableDie('20')).toBeNull();
    expect(parseRollTableDie('d1')).toBeNull();
  });

  test('rolls through the shared die primitive and resolves the matching row', () => {
    const result = resolveRollTableResult({
      die: 'd20',
      entries: [
        { range: '1-5', text: 'Low' },
        { range: '6-15', text: 'Middle' },
        { range: '16-20', text: 'High' },
      ],
    }, () => 0.49);

    expect(result).toEqual({
      valid: true,
      error: '',
      sides: 20,
      roll: 10,
      entry: { range: '6-15', text: 'Middle' },
    });
  });

  test('does not silently substitute the last row when a table has a range gap', () => {
    const result = resolveRollTableResult({
      die: 'd20',
      entries: [
        { range: '1-9', text: 'Low' },
        { range: '11-20', text: 'High' },
      ],
    }, () => 0.49);

    expect(result.valid).toBe(false);
    expect(result.roll).toBe(10);
    expect(result.error).toMatch(/no table row covers/i);
    expect(result.entry).toBeUndefined();
  });

  test('rejects table ranges outside the declared die', () => {
    const result = resolveRollTableResult({
      die: 'd20',
      entries: [{ range: '1-100', text: 'Impossible on d20' }],
    }, () => 0);

    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/outside d20/i);
  });
});

describe('die selection and fair custom table outcomes', () => {
  const entries = (...ranges) => ranges.map(range => ({ range, text: String(range) }));
  test.each([
    [['1', '2', '3', '4'], '', 'd4'],
    [['1-2', '6–3'], '', 'd6'],
    [['1-2', '3-4'], 'd20', 'd20'],
    [['1-2', '3-4'], 'reference', 'reference'],
    [['1-4', '5-8'], 'd4', 'd8'],
    [['1-4', '5-8'], 'd8', 'd8'],
    [['1', '2', '3'], '', 'd3'],
    [['1'], '', 'reference'],
    [['1'], 'd8', 'd8'],
    [['1', 'Other'], '', 'reference'],
    [['1–100'], '', 'd100'],
    [['00000000000000004'], '', 'reference'],
  ])('selects the matching die for %p with prior choice %p', (ranges, prior, expected) => {
    expect(dieForTable(entries(...ranges), prior)).toBe(expected);
  });

  test('overlapping and mixed ranges never consume a roll', () => {
    const rng = jest.fn(() => 0.49);
    const result = resolveRollTableResult({ die: 'd4', entries: entries('1–2', '2-4') }, rng);
    expect(result.error).toMatch(/overlap/i);
    expect(resolveRollTableResult({ die: 'd4', entries: entries('1-2', 'Other') }, rng).valid).toBe(false);
    expect(rng).not.toHaveBeenCalled();
  });

  test('a gap returns the original uncovered roll exactly once', () => {
    const rng = jest.fn(() => 0.42);
    const result = resolveRollTableResult({ die: 'd6', entries: entries('1-2', '4-6') }, rng);
    expect(result).toMatchObject({ roll: 3, valid: false, sides: 6 });
    expect(rng).toHaveBeenCalledTimes(1);
  });

  test('the four-row starter can always land on a valid row', () => {
    const rows = entries('1', '2', '3', '4');
    for (let i = 0; i < 4; i += 1) {
      expect(resolveRollTableResult({ die: dieForTable(rows), entries: rows }, () => i / 4))
        .toMatchObject({ valid: true, roll: i + 1, entry: rows[i] });
    }
  });
});
