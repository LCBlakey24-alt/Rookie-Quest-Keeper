import { activeMentionQuery, buildMentionIndex, insertMention, mentionMatches, splitMentions } from './mentions';

const index = buildMentionIndex({
  npcs: [{ id: 'n1', name: 'Mara Quill' }, { id: 'n2', name: 'Mara' }, { id: 'n3', name: '' }, { id: 'n4', name: 'Old Tom' }],
  locations: [{ id: 'l1', name: 'Balderin' }, { id: 'l2', name: 'Lantern Inn' }],
  quests: [{ id: 'q1', title: 'Find the bell' }, { id: 'q2', name: 'Escort Mara' }],
});

describe('mention index', () => {
  test('holds named NPCs, places and quests, longest names first, without blanks', () => {
    expect(index.map((row) => `${row.kind}:${row.name}`)).toEqual([
      'quest:Find the bell', 'quest:Escort Mara', 'location:Lantern Inn', 'npc:Mara Quill', 'location:Balderin', 'npc:Old Tom', 'npc:Mara',
    ]);
  });
});

describe('typing a mention', () => {
  test('finds the "@word" being typed at the caret', () => {
    expect(activeMentionQuery('Met @Mar', 8)).toEqual({ start: 4, query: 'Mar' });
    expect(activeMentionQuery('@', 1)).toEqual({ start: 0, query: '' });
    expect(activeMentionQuery('Met @Mara Qu', 12)).toEqual({ start: 4, query: 'Mara Qu' });
    expect(activeMentionQuery('(@Bal', 5)).toEqual({ start: 1, query: 'Bal' });
  });

  test('ignores email addresses, finished lines and long runs', () => {
    expect(activeMentionQuery('mail gm@example.com', 19)).toBeNull();
    expect(activeMentionQuery('@Mara\nnext', 10)).toBeNull();
    expect(activeMentionQuery('@a b c d e', 10)).toBeNull();
    expect(activeMentionQuery('no mention', 10)).toBeNull();
    expect(activeMentionQuery('@ Mara', 6)).toBeNull();
  });

  test('suggests names that start with the query first, then word starts, then anywhere', () => {
    expect(mentionMatches(index, 'mar').map((row) => row.name)).toEqual(['Mara', 'Mara Quill', 'Escort Mara']);
    expect(mentionMatches(index, 'inn').map((row) => row.name)).toEqual(['Lantern Inn']);
    expect(mentionMatches(index, 'ald').map((row) => row.name)).toEqual(['Balderin']);
    expect(mentionMatches(index, '', 3)).toHaveLength(3);
  });

  test('picking a name replaces the typed query and leaves one space after it', () => {
    expect(insertMention('Met @Mar at dawn', 4, 8, 'Mara Quill')).toEqual({ text: 'Met @Mara Quill at dawn', caret: 16 });
    expect(insertMention('@Ba', 0, 3, 'Balderin')).toEqual({ text: '@Balderin ', caret: 10 });
  });
});

describe('reading saved notes', () => {
  test('known @names become mentions; the longest name wins; other @words stay text', () => {
    const parts = splitMentions('@Mara Quill met @mara at @Balderin, then emailed gm@x.com about @Nobody.', index);
    expect(parts.filter((part) => part.mention).map((part) => `${part.mention.kind}:${part.mention.name}`)).toEqual([
      'npc:Mara Quill', 'npc:Mara', 'location:Balderin',
    ]);
    expect(parts.map((part) => part.text).join('')).toBe('@Mara Quill met @mara at @Balderin, then emailed gm@x.com about @Nobody.');
  });

  test('a name inside a longer word is not a mention', () => {
    expect(splitMentions('@Maradon arrived', index)).toEqual([{ text: '@Maradon arrived' }]);
  });

  test('without an index the text is returned whole', () => {
    expect(splitMentions('@Mara', [])).toEqual([{ text: '@Mara' }]);
  });
});
