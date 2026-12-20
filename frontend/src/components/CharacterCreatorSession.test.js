import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { toast } from 'sonner';
import { clearAuthToken, setAuthToken } from '@/lib/auth';
import apiClient from '@/lib/apiClient';
import Creator from '@/routes/CharacterCreatorRoute';
import { openCreatorDraft } from './full-character-creator/creatorDraft';

jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn() } }));
jest.mock('@/lib/apiClient', () => ({ post: jest.fn(), patch: jest.fn(), get: jest.fn() }));

function login(id) {
  setAuthToken(['fixture', btoa(JSON.stringify({
    sub: 'Player', account_id: id, exp: Date.now() / 1000 + 600,
  })), require('crypto').randomBytes(12).toString('hex')].join('.'));
}

beforeEach(() => {
  jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
  login('first');
  apiClient.get.mockImplementation(async path => ({
    data: path.startsWith('/player/rules/') ? { races: [], classes: [], backgrounds: [] } : [],
  }));
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  clearAuthToken();
  localStorage.clear();
  sessionStorage.clear();
});
async function mount() {
  const view = render(
    <MemoryRouter initialEntries={['/characters/new']}>
      <Routes>
        <Route path="/characters/new" element={<Creator />} />
        <Route path="/characters/confirmed" element={<div>Confirmed sheet</div>} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByTestId('creator-hub');
  return view;
}

test('opening and switching the live creator keeps choices private without patching shared API methods', async () => {
  const post = apiClient.post;
  const patch = apiClient.patch;
  localStorage.setItem('rqk.full_character_creator_v2.safe', JSON.stringify({ name: 'Unowned' }));
  sessionStorage.setItem('rqk.full_character_creator_v2.starting_level', '19');
  const view = await mount();
  expect(apiClient.post).toBe(post);
  expect(apiClient.patch).toBe(patch);
  expect(screen.getByTestId('creator-hub-level')).toHaveAttribute('aria-label', expect.stringMatching(/Level 1,/));
  fireEvent.click(screen.getByTestId('creator-hub-setup'));
  const field = screen.getByLabelText('Character name');
  expect(field).toHaveValue('');
  fireEvent.change(field, { target: { value: 'Pending hero' } });
  expect(openCreatorDraft().initial.draft.name).toBe('Pending hero');
  view.unmount();
  login('second');
  await mount();
  fireEvent.click(screen.getByTestId('creator-hub-setup'));
  expect(screen.getByLabelText('Character name')).toHaveValue('');
  expect(openCreatorDraft().initial.draft.name).toBe('');
});

test('the creator works without a persistence claim when device storage is full', async () => {
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('blocked'); });
  await mount();
  fireEvent.click(screen.getByTestId('creator-hub-setup'));
  fireEvent.change(screen.getByLabelText('Character name'), { target: { value: 'In memory' } });
  expect(screen.getByLabelText('Character name')).toHaveValue('In memory');
  expect(screen.getByText(/draft stays in this tab/i)).toBeVisible();
  expect(screen.queryByText(/saves automatically/i)).toBeNull();
});

async function ready() {
  const seed = await mount();
  seed.unmount();
  const session = openCreatorDraft();
  expect(session.write({
    ...session.initial,
    draft: {
      ...session.initial.draft, name: 'Hero', fighterFightingStyle: 'Defense',
      raceChosenLanguages: ['Elvish'], selectedSkills: ['Perception', 'Survival'],
    },
    targetLevel: 4, selectedSubclass: 'Champion',
    levelChoices: { 'asi-4': { mode: 'asi', abilityOne: 'strength', abilityTwo: 'constitution' } },
    detailChoices: { classSpecific: { fightingStyles: ['Defense'] } },
  })).toBe('saved');
  await mount();
  fireEvent.click(screen.getByRole('button', { name: /review summary/i }));
  return screen.getByRole('button', { name: 'Create Character' });
}

const receipt = data => ({
  status: 201,
  data: {
    success: true, character_id: 'confirmed',
    character: { ...data, id: 'confirmed', user_id: 'Player' },
  },
});

test('double press, incomplete receipt, then confirmed higher-level save', async () => {
  const button = await ready();
  apiClient.post.mockResolvedValueOnce({ status: 201, data: { success: true } });
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/not confirmed/)));
  expect(apiClient.post).toHaveBeenCalledTimes(1);
  expect(openCreatorDraft().initial.draft.name).toBe('Hero');
  expect(toast.success).not.toHaveBeenCalled();
  apiClient.post.mockImplementationOnce(async (_path, data) => receipt(data));
  fireEvent.click(button);
  await screen.findByText('Confirmed sheet');
  expect(apiClient.post).toHaveBeenLastCalledWith('/characters', expect.objectContaining({
    level: 4, strength: 17, subclass: 'Champion',
  }), expect.objectContaining({
    rqkCreationChoices: expect.objectContaining({ levelChoices: expect.objectContaining({ 'asi-4': expect.any(Object) }) }),
  }));
  expect(toast.success).toHaveBeenCalledTimes(1);
  expect(openCreatorDraft().initial).toEqual({});
});

test('a late save cannot clear work or open the sheet after the owner changes', async () => {
  const button = await ready();
  apiClient.post.mockImplementationOnce(async (_path, data, config) => {
    login('second');
    expect(config.rqkSessionCurrent()).toBe(false);
    return receipt(data);
  });
  fireEvent.click(button);
  await waitFor(() => expect(button).toBeEnabled());
  expect(screen.queryByText('Confirmed sheet')).toBeNull();
  expect(toast.success).not.toHaveBeenCalled();
  login('first');
  expect(openCreatorDraft().initial.draft.name).toBe('Hero');
});
