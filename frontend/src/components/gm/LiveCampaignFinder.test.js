import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import LiveCampaignFinder, { handOffRecord } from './LiveCampaignFinder';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn(), delete: jest.fn() } }));
const apiClient = require('@/lib/apiClient').default;

beforeEach(() => {
  localStorage.clear();
  jest.clearAllMocks();
  apiClient.get.mockImplementation(async (url) => ({
    data: {
      '/campaigns/c1/npcs': [{ id: 'n1', name: 'Mara Quill' }],
      '/campaigns/c1/locations': [{ id: 'l1', name: 'Balderin Docks' }],
      '/campaigns/c1/quests': [{ id: 'q1', title: 'The Missing Quill' }],
      '/campaigns/c1/combat-scenarios': [{ id: 'e1', name: 'Dock Ambush' }, { id: 'e0', name: 'Old Dock Fight', legacy: true }],
      '/campaigns/c1/handouts': [{ id: 'h1', title: 'Dock Ledger' }],
    }[url] || [],
  }));
});

test('typing a name finds NPCs, places and quests; picking an NPC opens that NPC without writing anything', async () => {
  const onOpenTool = jest.fn();
  render(<LiveCampaignFinder campaignId="c1" onOpenTool={onOpenTool} />);
  const input = screen.getByRole('searchbox', { name: 'Find in campaign' });
  fireEvent.change(input, { target: { value: 'q' } });
  expect(apiClient.get).not.toHaveBeenCalled();

  fireEvent.change(input, { target: { value: 'quill' } });
  expect(await screen.findByTestId('live-find-npc-Mara Quill')).toHaveTextContent('NPC');
  expect(screen.getByTestId('live-find-quest-The Missing Quill')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('live-find-npc-Mara Quill'));

  expect(onOpenTool).toHaveBeenCalledWith('npcs', {});
  expect(localStorage.getItem('gm.liveNpcFocus.c1')).toBe('n1');
  expect(localStorage.getItem('gm.liveNpcSearch.c1')).toBe('Mara Quill');
  expect(apiClient.post).not.toHaveBeenCalled();
  expect(apiClient.put).not.toHaveBeenCalled();
  expect(apiClient.patch).not.toHaveBeenCalled();
});

test('Enter opens the best match, and an unknown name says so', async () => {
  const onOpenTool = jest.fn();
  render(<LiveCampaignFinder campaignId="c1" onOpenTool={onOpenTool} />);
  const input = screen.getByRole('searchbox');
  fireEvent.change(input, { target: { value: 'nobody here' } });
  expect(await screen.findByText(/Nothing in this campaign matches/)).toBeInTheDocument();
  fireEvent.change(input, { target: { value: 'balderin' } });
  await screen.findByTestId('live-find-location-Balderin Docks');
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onOpenTool).toHaveBeenCalledWith('maps', {});
  expect(JSON.parse(localStorage.getItem('gm.liveLocationFocus.c1'))).toEqual({ id: 'l1', name: 'Balderin Docks' });
});

test('hand-offs use the keys each Live Play tool already reads', () => {
  expect(handOffRecord(localStorage, 'c1', { kind: 'quest', id: 'q1', name: 'Q' })).toBe('story');
  expect(localStorage.getItem('gm.liveQuestFocus.c1')).toBe('q1');
  expect(handOffRecord(null, 'c1', { kind: 'npc', id: 'n1', name: 'N' })).toBe('npcs');
});

test('encounters open straight in Encounter Review and handouts open Handouts; legacy encounters are left out', async () => {
  const onOpenTool = jest.fn();
  render(<LiveCampaignFinder campaignId="c1" onOpenTool={onOpenTool} />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'dock' } });
  expect(await screen.findByTestId('live-find-encounter-Dock Ambush')).toHaveTextContent('Encounter');
  expect(screen.getByTestId('live-find-handout-Dock Ledger')).toHaveTextContent('Handout');
  expect(screen.queryByTestId('live-find-encounter-Old Dock Fight')).not.toBeInTheDocument();
  fireEvent.click(screen.getByTestId('live-find-encounter-Dock Ambush'));
  expect(onOpenTool).toHaveBeenCalledWith('combat', { encounterId: 'e1' });
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ledger' } });
  fireEvent.click(await screen.findByTestId('live-find-handout-Dock Ledger'));
  expect(onOpenTool).toHaveBeenLastCalledWith('handouts', { handoutId: 'h1' });
  expect(apiClient.post).not.toHaveBeenCalled();
});
