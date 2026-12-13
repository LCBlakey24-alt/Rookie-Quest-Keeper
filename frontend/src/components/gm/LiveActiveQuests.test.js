import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import LiveActiveQuests from './LiveActiveQuests';
import apiClient from '@/lib/apiClient';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn(), put: jest.fn() } }));

beforeEach(() => { apiClient.get.mockReset(); apiClient.put.mockReset(); window.localStorage.clear(); });

test('shows active quests and opens the runner focused on one', async () => {
  apiClient.get.mockResolvedValue({ data: [
    { id: 'q1', title: 'The Ship Without a Crew', status: 'active', objectives: [{ title: 'Search the ship', status: 'upcoming' }], linked_npc_ids: ['n1'] },
  ] });
  const onOpenQuests = jest.fn();
  render(<LiveActiveQuests campaignId="camp-1" onOpenQuests={onOpenQuests} />);
  expect(await screen.findByText('The Ship Without a Crew')).toBeInTheDocument();
  expect(screen.getByText('Next: Search the ship')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('live-run-quest-q1'));
  expect(window.localStorage.getItem('gm.liveQuestFocus.camp-1')).toBe('q1');
  expect(onOpenQuests).toHaveBeenCalled();
});

test('stays out of the way when there are no quests or the request fails', async () => {
  apiClient.get.mockResolvedValueOnce({ data: [] });
  const { container, unmount } = render(<LiveActiveQuests campaignId="camp-1" />);
  await waitFor(() => expect(apiClient.get).toHaveBeenCalledTimes(1));
  expect(container).toBeEmptyDOMElement();
  unmount();
  apiClient.get.mockRejectedValueOnce(new Error('offline'));
  const second = render(<LiveActiveQuests campaignId="camp-1" />);
  await waitFor(() => expect(apiClient.get).toHaveBeenCalledTimes(2));
  expect(second.container).toBeEmptyDOMElement();
});

const QUEST = {
  id: 'q1', title: 'The Ship Without a Crew', status: 'active',
  objectives: [
    { id: 'o1', title: 'Search the ship', status: 'upcoming' },
    { id: 'o2', title: 'Find the captain', status: 'upcoming' },
  ],
};
const withStatus = (status) => ({ ...QUEST, objectives: [{ ...QUEST.objectives[0], status }, QUEST.objectives[1]] });

test('ticking off the next objective needs a confirm, then shows the next step and can be undone', async () => {
  apiClient.get.mockResolvedValue({ data: [QUEST] });
  apiClient.put.mockResolvedValueOnce({ data: withStatus('completed') });
  render(<LiveActiveQuests campaignId="camp-1" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Mark done: Search the ship' }));
  // Nothing is saved until the GM confirms.
  expect(apiClient.put).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm done' }));
  await waitFor(() => expect(apiClient.put).toHaveBeenCalledWith(
    '/campaigns/camp-1/quests/q1/objectives/o1', { status: 'completed' },
  ));
  expect(await screen.findByText('Next: Find the captain')).toBeInTheDocument();
  expect(screen.getByText('1 of 2 objectives done')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('Done: Search the ship');

  apiClient.put.mockResolvedValueOnce({ data: withStatus('upcoming') });
  fireEvent.click(screen.getByRole('button', { name: /Undo/ }));
  await waitFor(() => expect(apiClient.put).toHaveBeenLastCalledWith(
    '/campaigns/camp-1/quests/q1/objectives/o1', { status: 'upcoming' },
  ));
  expect(await screen.findByText('Next: Search the ship')).toBeInTheDocument();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

test('cancel leaves the quest alone, and a failed save keeps the quest as it was', async () => {
  apiClient.get.mockResolvedValue({ data: [QUEST] });
  render(<LiveActiveQuests campaignId="camp-1" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Mark done: Search the ship' }));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(apiClient.put).not.toHaveBeenCalled();

  apiClient.put.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(screen.getByRole('button', { name: 'Mark done: Search the ship' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm done' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was changed');
  expect(screen.getByText('Next: Search the ship')).toBeInTheDocument();
});

test('no Done button when every objective is resolved', async () => {
  apiClient.get.mockResolvedValue({ data: [{ ...QUEST, objectives: [{ id: 'o1', title: 'Search the ship', status: 'completed' }] }] });
  render(<LiveActiveQuests campaignId="camp-1" />);
  expect(await screen.findByText('Next: Every objective is done')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Mark done/ })).not.toBeInTheDocument();
});

test('a save whose reply failed but did land shows the new state, not an error', async () => {
  apiClient.get.mockResolvedValueOnce({ data: [QUEST] }).mockResolvedValueOnce({ data: [withStatus('completed')] });
  apiClient.put.mockRejectedValueOnce(new Error('reply lost'));
  render(<LiveActiveQuests campaignId="camp-1" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Mark done: Search the ship' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm done' }));
  expect(await screen.findByText('Next: Find the captain')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('Done: Search the ship');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('when the outcome cannot be checked, it says so instead of claiming nothing changed', async () => {
  apiClient.get.mockResolvedValueOnce({ data: [QUEST] }).mockRejectedValueOnce(new Error('offline'));
  apiClient.put.mockRejectedValueOnce(new Error('offline'));
  render(<LiveActiveQuests campaignId="camp-1" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Mark done: Search the ship' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm done' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm whether that objective was updated');
});

test('a save still pending when the GM switches campaign does not touch the new campaign', async () => {
  const other = { ...QUEST, id: 'q9', title: 'The Lighthouse', objectives: [{ id: 'o9', title: 'Climb the tower', status: 'upcoming' }] };
  apiClient.get.mockImplementation((url) => Promise.resolve({ data: url.includes('camp-2') ? [other] : [QUEST] }));
  let rejectSave;
  apiClient.put.mockImplementationOnce(() => new Promise((_, reject) => { rejectSave = reject; }));
  const { rerender } = render(<LiveActiveQuests campaignId="camp-1" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Mark done: Search the ship' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm done' }));
  rerender(<LiveActiveQuests campaignId="camp-2" />);
  expect(await screen.findByText('The Lighthouse')).toBeInTheDocument();
  rejectSave(new Error('reply lost'));
  await waitFor(() => expect(apiClient.put).toHaveBeenCalledTimes(1));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(screen.getByText('The Lighthouse')).toBeInTheDocument();
  expect(screen.queryByText('The Ship Without a Crew')).not.toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
