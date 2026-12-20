/**
 * A character-sheet animation and its remote campaign event must share the
 * same physical dice. The 2026-11 roll endpoint accepts structured DieResult
 * objects, not the numeric damage arrays used inside the sheet.
 */
import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import DiceRollFlicker from './DiceRollFlicker';
import apiClient from '@/lib/apiClient';
import { recordRemoteRoll } from '@/lib/sessionRollStats';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));
jest.mock('@/lib/sessionRollStats', () => ({
  recordRemoteRoll: jest.fn(() => Promise.resolve({ id: 'recorded' })),
}));

let originalMatchMedia;

function signIn(sub) {
  localStorage.setItem('dm_token', ['fixture', btoa(JSON.stringify({ sub })), 'fixture'].join('.'));
}

beforeEach(() => {
  signIn('player-a');
  jest.clearAllMocks();
  originalMatchMedia = window.matchMedia;
  window.matchMedia = () => ({
    matches: true, addEventListener: () => {}, removeEventListener: () => {},
  });
  apiClient.get.mockImplementation(url => Promise.resolve({
    data: { id: url.split('/').pop(), name: 'Test Hero', campaign_id: 'test-campaign' },
  }));
});

afterEach(() => {
  localStorage.clear();
  window.matchMedia = originalMatchMedia;
  window.history.replaceState({}, '', '/');
});

function showCharacterRoll(id, props) {
  window.history.replaceState({}, '', `/characters/${id}`);
  return render(
    <DiceRollFlicker isOpen rollId={id} theme="player" onClose={() => {}} {...props} />
  );
}

test('damage rolls send exactly the structured dice faces shown to the player', async () => {
  showCharacterRoll('damage-structured-1', {
    label: 'Longsword Damage',
    modifier: 4,
    total: 9,
    rolls: [{ sides: 8, result: 5 }],
  });

  await waitFor(() => expect(recordRemoteRoll).toHaveBeenCalledTimes(1));
  const [campaignId, event] = recordRemoteRoll.mock.calls[0];
  expect(campaignId).toBe('test-campaign');
  expect(event.total).toBe(9);
  expect(event.rolls).toEqual([{
    sides: 8, result: 5, sign: 1, dropped: false, exploded: false,
  }]);
  expect(event.visibleRolls).toEqual(event.rolls);
  expect(screen.getByTestId('flat-dice-overlay')).toBeInTheDocument();
});

test('a dropped advantage die remains recorded but does not count as visible', async () => {
  showCharacterRoll('advantage-structured-2', {
    label: 'Attack',
    modifier: 3,
    total: 20,
    rolls: [
      { sides: 20, result: 3, dropped: true },
      { sides: 20, result: 17, dropped: false },
    ],
  });

  await waitFor(() => expect(recordRemoteRoll).toHaveBeenCalledTimes(1));
  const event = recordRemoteRoll.mock.calls[0][1];
  expect(event.rolls).toHaveLength(2);
  expect(event.rolls[0]).toMatchObject({ sides: 20, result: 3, dropped: true });
  expect(event.visibleRolls).toEqual([
    { sides: 20, result: 17, sign: 1, dropped: false, exploded: false },
  ]);
});

test('fixed Unarmed Strike damage has no fabricated d2 and no invalid d1 wire die', async () => {
  showCharacterRoll('fixed-damage-3', {
    label: 'Unarmed Damage',
    modifier: 4,
    total: 5,
    rolls: [{ sides: 1, result: 1 }],
  });

  await waitFor(() => expect(recordRemoteRoll).toHaveBeenCalledTimes(1));
  const event = recordRemoteRoll.mock.calls[0][1];
  expect(event.notation).toBe('Fixed damage');
  expect(event.total).toBe(5);
  expect(event.rolls).toEqual([]);
  expect(event.visibleRolls).toEqual([]);
  expect(screen.getByText(/Fixed damage: 1 \+ 4 = 5/)).toBeInTheDocument();
  expect(screen.queryByText(/d2:/i)).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Individual dice results')).not.toBeInTheDocument();
});

const testDie = { label: 'Stealth', rolls: [{ sides: 20, result: 11 }], total: 11 };

test('closing the panel after reveal still logs the same roll once when the lookup completes', async () => {
  let complete;
  apiClient.get.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  const view = showCharacterRoll('quick-close', testDie);
  await waitFor(() => expect(apiClient.get).toHaveBeenCalled());
  expect(recordRemoteRoll).not.toHaveBeenCalled();
  view.unmount();
  window.history.replaceState({}, '', '/characters/different-sheet');
  await act(async () => { complete({ data: { id: 'quick-close', campaign_id: 'original' } }); });
  expect(recordRemoteRoll).toHaveBeenCalledTimes(1);
  expect(recordRemoteRoll).toHaveBeenCalledWith('original', expect.objectContaining({ character_id: 'quick-close' }));
});

test('a session switch during the lookup cannot post an earlier roll as the new user', async () => {
  let complete;
  apiClient.get.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  showCharacterRoll('pending-roll', testDie);
  await waitFor(() => expect(apiClient.get).toHaveBeenCalled());
  signIn('player-b');
  await act(async () => { complete({ data: { id: 'pending-roll', campaign_id: 'original' } }); });
  expect(recordRemoteRoll).not.toHaveBeenCalled();
});

test('the initial sheet and owner stay bound to an animation in progress', async () => {
  jest.useFakeTimers();
  try {
    showCharacterRoll('before-reveal', testDie);
    signIn('player-b');
    window.history.replaceState({}, '', '/characters/switched');
    await act(async () => { jest.advanceTimersByTime(200); });
    expect(apiClient.get).not.toHaveBeenCalled();
    expect(recordRemoteRoll).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

test('moving a character between campaigns cannot reuse the previous campaign for a later throw', async () => {
  const first = showCharacterRoll('campaign-change', testDie);
  await waitFor(() => expect(recordRemoteRoll).toHaveBeenCalledTimes(1));
  first.unmount();
  apiClient.get.mockResolvedValueOnce({ data: { id: 'campaign-change', campaign_id: 'new-campaign' } });
  showCharacterRoll('campaign-change', { ...testDie, rollId: 'second' });
  await waitFor(() => expect(recordRemoteRoll).toHaveBeenCalledTimes(2));
  expect(recordRemoteRoll.mock.calls.map(([id]) => id)).toEqual(['test-campaign', 'new-campaign']);
  expect(apiClient.get).toHaveBeenLastCalledWith('/characters/campaign-change', { rqkExpectedAuthScope: 'user:player-a' });
});

test.each([
  ['wrong character', { id: 'elsewhere', campaign_id: 'wrong' }],
  ['wrong owner', { id: 'lookup', user_id: 'player-b', campaign_id: 'wrong' }],
  ['missing character identifier', { campaign_id: 'wrong' }],
])('a lookup with %s cannot record a throw', async (_, data) => {
  apiClient.get.mockResolvedValueOnce({ data });
  showCharacterRoll('lookup', testDie);
  await waitFor(() => expect(apiClient.get).toHaveBeenCalledTimes(1));
  expect(recordRemoteRoll).not.toHaveBeenCalled();
});

test('an already loaded character supplies the link without a second character request', async () => {
  showCharacterRoll('loaded', {
    ...testDie, rollCharacter: { id: 'loaded', user_id: 'player-a', campaign_id: 'current', name: 'Lantern' },
  });
  await waitFor(() => expect(recordRemoteRoll).toHaveBeenCalledWith('current',
    expect.objectContaining({ character_id: 'loaded', character_name: 'Lantern' })));
  expect(apiClient.get).not.toHaveBeenCalled();
});

test('a previous sheet cannot record its result for a different route', async () => {
  jest.useFakeTimers();
  try {
    showCharacterRoll('current', { ...testDie, rollCharacter: { id: 'previous', campaign_id: 'elsewhere' } });
    await act(async () => { jest.advanceTimersByTime(200); });
    expect(apiClient.get).not.toHaveBeenCalled();
    expect(recordRemoteRoll).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

test('a rerender cannot change the campaign or resubmit the throw', async () => {
  jest.useFakeTimers();
  try {
    const initial = { ...testDie, rollCharacter: { id: 'same', campaign_id: 'one' } };
    const view = showCharacterRoll('same', initial);
    const changed = <DiceRollFlicker isOpen rollId="same" theme="player" {...testDie}
      rollCharacter={{ id: 'same', campaign_id: 'two' }} />;
    view.rerender(changed);
    await act(async () => { jest.advanceTimersByTime(200); });
    view.rerender(changed);
    expect(recordRemoteRoll).toHaveBeenCalledTimes(1);
    expect(recordRemoteRoll).toHaveBeenCalledWith('one', expect.objectContaining({ total: 11 }));
  } finally {
    jest.useRealTimers();
  }
});
