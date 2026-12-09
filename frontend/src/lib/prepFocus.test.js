import { peekPrepFocus, requestPrepFocus, takePrepFocus } from './prepFocus';

beforeEach(() => localStorage.clear());

test('a request is read by the matching kind once, and ignored by other kinds', () => {
  requestPrepFocus('c1', { kind: 'npc', id: 'n1', name: 'Mara' });
  expect(peekPrepFocus('c1', 'location')).toBe('');
  expect(takePrepFocus('c1', 'quest')).toBe('');
  expect(peekPrepFocus('c1', 'npc')).toBe('n1');
  expect(takePrepFocus('c1', 'npc')).toBe('n1');
  expect(takePrepFocus('c1', 'npc')).toBe('');
});

test('requests are per campaign and need an id', () => {
  requestPrepFocus('c1', { kind: 'quest', id: 'q1' });
  requestPrepFocus('c2', { kind: 'quest' });
  expect(takePrepFocus('c2', 'quest')).toBe('');
  expect(takePrepFocus('c1', 'quest')).toBe('q1');
});

test('bad stored data is ignored', () => {
  localStorage.setItem('gm.prepFocus.c1', '{not json');
  expect(takePrepFocus('c1', 'npc')).toBe('');
});
