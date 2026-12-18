import { groupNotesByDay, recapText } from './noteDays';
import { buildMentionIndex } from './mentions';

const notes = [
  { id: 'c', content: 'Late on day two', created_at: '2026-12-05T21:30:00' },
  { id: 'b', content: 'Early on day two', created_at: '2026-12-05T19:00:00' },
  { id: 'a', content: 'Day one', created_at: '2026-11-28T19:00:00' },
  { id: 'd', content: 'Written for a set date', session_date: '2026-11-28', created_at: '2026-12-06T10:00:00' },
  { id: 'e', content: 'No date at all' },
];

describe('notes by day', () => {
  test('newest day first, notes in writing order within a day, undated last', () => {
    const days = groupNotesByDay(notes, 'en-GB');
    expect(days.map((day) => day.key)).toEqual(['2026-12-05', '2026-11-28', 'undated']);
    expect(days[0].notes.map((note) => note.id)).toEqual(['b', 'c']);
    expect(days[1].notes.map((note) => note.id).sort()).toEqual(['a', 'd']);
    expect(days[0].label).toMatch(/5 Dec 2026/);
    expect(days[2].label).toBe('Undated');
  });

  test('handles no notes and bad dates', () => {
    expect(groupNotesByDay([])).toEqual([]);
    expect(groupNotesByDay([{ id: 'x', content: 'x', created_at: 'not a date' }])[0].key).toBe('undated');
  });
});

describe('copying a recap', () => {
  test('lists the day\'s notes and drops "@" from linked names only', () => {
    const index = buildMentionIndex({ npcs: [{ id: 'n1', name: 'Mara Quill' }] });
    const day = { label: 'Fri, 5 Dec 2026', notes: [
      { content: 'Met @Mara Quill at the docks.' },
      { content: 'Emailed gm@example.com\nabout loot.' },
      { content: '   ' },
    ] };
    expect(recapText(day, index)).toBe([
      'Session notes: Fri, 5 Dec 2026',
      '',
      '- Met Mara Quill at the docks.',
      '- Emailed gm@example.com\n  about loot.',
    ].join('\n'));
  });
});
