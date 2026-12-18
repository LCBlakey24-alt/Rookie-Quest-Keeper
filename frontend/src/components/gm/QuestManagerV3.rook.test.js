import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import apiClient from '@/lib/apiClient';
import QuestManagerV3, { QUEST_ROOK_FIELDS } from './QuestManagerV3';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn() } }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));

beforeEach(() => {
  apiClient.get.mockReset();
  apiClient.post.mockReset();
  apiClient.get.mockResolvedValue({ data: [] });
});

async function openCreate() {
  await act(async () => { render(<QuestManagerV3 campaignId="camp-1" onOpenTab={jest.fn()} />); });
  fireEvent.click(screen.getByRole('button', { name: /New Quest/ }));
}

test('Rook may draft the quest text boxes only, never status, objectives or links', () => {
  expect(QUEST_ROOK_FIELDS.map(field => field.name)).toEqual(['title', 'summary', 'hook', 'gm_notes']);
});

test('Rook fills the empty quest boxes, keeps the GM title, and nothing is created until Create', async () => {
  await openCreate();
  fireEvent.change(screen.getByRole('textbox', { name: 'New quest title' }), { target: { value: 'The Silent Bell' } });
  apiClient.post.mockResolvedValueOnce({ data: { suggestions: { summary: 'Find who stilled the bell.', hook: 'The bell misses dawn.' } } });

  fireEvent.click(screen.getByRole('button', { name: 'Fill 3 empty boxes' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(1));
  const [url, body] = apiClient.post.mock.calls[0];
  expect(url).toBe('/rook/form-fill');
  expect(body).toMatchObject({ section: 'gm_quest', campaign_id: 'camp-1', only_empty: true });
  expect(body.fields.map(field => field.name)).toEqual(['summary', 'hook', 'gm_notes']);
  expect(body.current_values.title).toBe('The Silent Bell');

  fireEvent.click(await screen.findByTestId('rook-form-fill-apply-all'));
  expect(screen.getByRole('textbox', { name: 'New quest summary' })).toHaveValue('Find who stilled the bell.');
  expect(screen.getByRole('textbox', { name: 'New quest hook' })).toHaveValue('The bell misses dawn.');
  expect(screen.getByRole('textbox', { name: 'New quest title' })).toHaveValue('The Silent Bell');
  // Only the Rook request has gone out; the quest itself is not saved yet.
  expect(apiClient.post).toHaveBeenCalledTimes(1);

  apiClient.post.mockResolvedValueOnce({ data: { id: 'q-new', title: 'The Silent Bell', status: 'available' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenLastCalledWith('/campaigns/camp-1/quests', expect.objectContaining({
    title: 'The Silent Bell', summary: 'Find who stilled the bell.', hook: 'The bell misses dawn.',
  })));
});
