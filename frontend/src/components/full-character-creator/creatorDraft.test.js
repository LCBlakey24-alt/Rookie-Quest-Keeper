import { getAuthToken, setAuthToken, clearAuthToken } from '@/lib/auth';
import { DEMO_SESSION_KEY } from '@/preview/previewMode';
import { clearCreatorDraft, openCreatorDraft, savedCharacterId } from './creatorDraft';

const token = (id, name = 'Player', extra = {}) => [
  'fixture',
  btoa(JSON.stringify({ sub: name, account_id: id, exp: Date.now() / 1000 + 600, ...extra })),
  require('crypto').randomBytes(16).toString('hex'),
].join('.');
const signIn = (id, name, extra) => setAuthToken(token(id, name, extra));
const snapshot = (name = 'Hero') => ({
  draft: { name, scores: { strength: 15 }, backstory: 'Adventure', selectedSkills: ['Athletics'] },
  targetLevel: 6,
  selectedSubclass: 'Champion',
  levelChoices: { 'asi-4': { mode: 'asi' } },
  detailChoices: { classSpecific: { fightingStyles: ['Defense'] } },
});
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  signIn('one');
});
afterEach(() => {
  jest.restoreAllMocks();
  clearAuthToken();
  localStorage.clear();
  sessionStorage.clear();
});

test('the name, story and starting choices follow one stable account across renewals only', () => {
  const previous = openCreatorDraft();
  expect(previous.write(snapshot())).toBe('saved');
  signIn('two');
  expect(openCreatorDraft().initial).toEqual({});
  expect(previous.write(snapshot('Stale tab'))).toBe('changed');
  expect(previous.finish()).toBe(false);
  expect(openCreatorDraft().write(snapshot('New'))).toBe('saved');
  signIn('one', 'Player', { tv: 2 });
  expect(openCreatorDraft().initial).toMatchObject(snapshot());
  expect(openCreatorDraft().finish()).toBe(true);
  expect(openCreatorDraft().initial).toEqual({});
  signIn('two');
  expect(openCreatorDraft().initial).toMatchObject(snapshot('New'));
});

test('a draft from the shared creator cannot be adopted or discarded', () => {
  const oldKeys = ['rqk.full_character_creator_v2.safe', 'rq_character_builder_draft_v2'];
  oldKeys.forEach(key => localStorage.setItem(key, JSON.stringify(snapshot().draft)));
  sessionStorage.setItem('rqk.full_character_creator_v2.starting_level', '15');
  expect(openCreatorDraft().initial).toEqual({});
  openCreatorDraft().write(snapshot('New'));
  expect(clearCreatorDraft()).toBe(true);
  expect(openCreatorDraft().initial).toEqual({});
  oldKeys.forEach(key => expect(JSON.parse(localStorage.getItem(key))).toEqual(snapshot().draft));
  expect(sessionStorage.getItem('rqk.full_character_creator_v2.starting_level')).toEqual('15');
});

test('opening the demo never reuses an account draft or writes one', () => {
  const real = openCreatorDraft();
  real.write(snapshot());
  sessionStorage.setItem(DEMO_SESSION_KEY, '1');
  expect(real.current()).toBe(false);
  const demo = openCreatorDraft();
  expect(demo.initial).toEqual({});
  expect(demo.write(snapshot('Demo'))).toBe('temporary');
  expect(demo.canSubmit()).toBe(false);
  demo.finish();
  sessionStorage.clear();
  expect(openCreatorDraft().initial).toMatchObject(snapshot());
});

test.each([
  ['older account', undefined, {}],
  ['non-adult', 'one', { typ: 'child' }],
  ['no expiry', 'one', { exp: undefined }],
])('%s uses a tab-only draft', (label, id, extra) => {
  openCreatorDraft().write(snapshot());
  signIn(id, 'Player', extra);
  const session = openCreatorDraft();
  expect(session.initial).toEqual({});
  expect(session.write(snapshot('Other'))).toBe('temporary');
  signIn('one');
  expect(openCreatorDraft().initial).toMatchObject(snapshot());
});

test('a signed-out tab cannot commit a character or discard a saved draft', () => {
  const session = openCreatorDraft();
  session.write(snapshot());
  clearAuthToken();
  expect(session.canSubmit()).toBe(false);
  expect(openCreatorDraft().canSubmit()).toBe(false);
  expect(session.finish()).toBe(false);
  signIn('one');
  expect(openCreatorDraft().initial).toMatchObject(snapshot());
});

test('a second tab cannot overwrite newer edits or recreate a finished draft', () => {
  const first = openCreatorDraft();
  first.write(snapshot());
  const later = openCreatorDraft();
  later.write(snapshot('Updated'));
  expect(first.write(snapshot('Outdated'))).toBe('conflict');
  expect(first.finish()).toBe(false);
  expect(openCreatorDraft().initial).toMatchObject(snapshot('Updated'));
  expect(later.finish()).toBe(true);
  expect(later.write(snapshot())).not.toBe('saved');
  expect(first.write(snapshot('Outdated'))).toBe('changed');
  expect(openCreatorDraft().initial).toEqual({});
});

test.each(['{', 'null', '[]', '{"draft":null}', '{"draft":{"name":"Other"},"owner":"two"}'])('preserves unreadable or mismatched records (%s)', raw => {
  openCreatorDraft().write(snapshot());
  const key = Object.keys(localStorage).find(k => localStorage.getItem(k).includes('Adventure'));
  localStorage.setItem(key, raw);
  const session = openCreatorDraft();
  expect(session.initial).toEqual({});
  expect(session.write(snapshot())).toBe('conflict');
  session.finish();
  expect(localStorage.getItem(key)).toBe(raw);
});

test('quota failure leaves the last valid draft intact and can recover', () => {
  const session = openCreatorDraft();
  session.write(snapshot());
  const fail = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('blocked'); });
  expect(session.write(snapshot('Next'))).toBe('temporary');
  expect(openCreatorDraft().initial).toMatchObject(snapshot());
  fail.mockRestore();
  expect(session.write(snapshot('Next'))).toBe('saved');
  const locked = jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw Error('blocked'); });
  expect(session.finish()).toBe(false);
  locked.mockRestore();
  expect(openCreatorDraft().initial).toMatchObject(snapshot('Next'));
});

test('local draft records do not include the session credential', () => {
  openCreatorDraft().write(snapshot());
  const record = Object.entries(localStorage).find(([, value]) => value.includes('Adventure'));
  expect(Boolean(record)).toBe(true);
  expect(record.some(text => text.includes(getAuthToken()))).toBe(false);
});

const character = { id: 'created', name: 'Hero', user_id: 'Player', level: 6 };
const response = { status: 201, data: { character_id: 'created', success: true, character } };
const payload = { name: 'Hero', level: 6 };
test('creation requires a fresh, consistent receipt for the current player', () => {
  const session = openCreatorDraft();
  expect(savedCharacterId(session, response, payload)).toBe('created');
  expect(savedCharacterId(session, { status: 200, data: character }, payload, 'created')).toBe('created');
  expect(savedCharacterId(session, { status: 200, data: character }, payload, 'different')).toBe('');
  signIn('two');
  expect(savedCharacterId(session, response, payload)).toBe('');
});

test.each([
  {}, { status: 200 }, { rqkOffline: true }, { rqkQueued: true }, { data: {} },
  ...[{ success: false }, { character_id: 'other' }, { character: null },
    ...[{ id: '../other' }, { name: 'Different' }, { user_id: 'Someone' }, { level: 5 }]
      .map(change => ({ character: { ...character, ...change } })),
  ].map(change => ({ data: { ...response.data, ...change } })),
])('a missing, stale or mismatched receipt is not a success (%#)', change => {
  const reply = Object.keys(change).length ? { ...response, ...change } : {};
  expect(savedCharacterId(openCreatorDraft(), reply, payload)).toBe('');
});

test.each([{ selectedSkills: null }, { selectedSpells: 'Error' }, { ideal: [] }])('broken stored draft fields cannot crash the sheet (%#)', broken => {
  const sample = snapshot();
  openCreatorDraft().write({ ...sample, draft: { ...sample.draft, ...broken } });
  expect(openCreatorDraft().initial).toEqual({});
  expect(openCreatorDraft().status).toBe('conflict');
});

test('when a draft cannot be read, the new form stays in this tab even if access returns', () => {
  openCreatorDraft().write(snapshot());
  const read = Storage.prototype.getItem;
  const spy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(function (key) {
    if (key.startsWith('rqk.creator.')) throw Error('blocked');
    return read.call(this, key);
  });
  const temp = openCreatorDraft();
  expect(temp.initial).toEqual({});
  spy.mockRestore();
  expect(temp.write(snapshot('Temporary'))).toBe('temporary');
  expect(openCreatorDraft().initial).toMatchObject(snapshot());
});
