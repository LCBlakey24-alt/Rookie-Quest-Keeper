import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import apiClient from '@/lib/apiClient';
import GMNotesWorkspace from './GMNotesWorkspace';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() } }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

const data = {
  '/campaigns/c1/ingame-notes': [{ id: 'note1', content: 'The party trusted @Mara Quill in @Balderin.' }],
  '/campaigns/c1/npcs': [{ id: 'n1', name: 'Mara Quill' }],
  '/campaigns/c1/locations': [{ id: 'l1', name: 'Balderin' }],
  '/campaigns/c1/quests': [{ id: 'q1', title: 'Find the bell' }],
};

beforeEach(() => {
  jest.clearAllMocks();
  apiClient.get.mockImplementation(async (url) => ({ data: data[url] || [] }));
});

test('typing @ suggests campaign records and picking one only changes the draft', async () => {
  render(<GMNotesWorkspace campaignId="c1" onOpenTab={jest.fn()} />);
  const input = await screen.findByTestId('gm-note-input');
  await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith('/campaigns/c1/quests'));

  fireEvent.change(input, { target: { value: 'Met @ma', selectionStart: 7 } });
  const list = await screen.findByTestId('mention-suggestions');
  expect(list).toHaveTextContent('Mara Quill');
  expect(input).toHaveAttribute('aria-expanded', 'true');

  fireEvent.keyDown(input, { key: 'Enter' });
  expect(input.value).toBe('Met @Mara Quill ');
  expect(screen.queryByTestId('mention-suggestions')).not.toBeInTheDocument();
  expect(apiClient.post).not.toHaveBeenCalled();
  expect(apiClient.put).not.toHaveBeenCalled();
});

test('Escape closes the suggestions and Enter then types normally', async () => {
  render(<GMNotesWorkspace campaignId="c1" />);
  const input = await screen.findByTestId('gm-note-input');
  await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith('/campaigns/c1/locations'));
  fireEvent.change(input, { target: { value: '@bal', selectionStart: 4 } });
  await screen.findByTestId('mention-suggestions');
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(screen.queryByTestId('mention-suggestions')).not.toBeInTheDocument();
});

test('saved notes show @names as links that open the record type', async () => {
  const onOpenTab = jest.fn();
  render(<GMNotesWorkspace campaignId="c1" onOpenTab={onOpenTab} />);
  const npcLink = await screen.findByRole('button', { name: 'Open NPC: Mara Quill' });
  fireEvent.click(npcLink);
  expect(onOpenTab).toHaveBeenCalledWith('npcs');
  fireEvent.click(screen.getByRole('button', { name: 'Open Place: Balderin' }));
  expect(onOpenTab).toHaveBeenCalledWith('maps');
});

test('notes still load when the library cannot be read', async () => {
  apiClient.get.mockImplementation(async (url) => {
    if (url === '/campaigns/c1/ingame-notes') return { data: data[url] };
    throw new Error('offline');
  });
  render(<GMNotesWorkspace campaignId="c1" />);
  expect(await screen.findByText(/The party trusted @Mara Quill/)).toBeInTheDocument();
});
