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

  expect(onOpenTool).toHaveBeenCalledWith('npcs', { focus: { id: 'n1' } });
  expect(localStorage.getItem('gm.liveNpcFocus.c1')).toBeNull();
  expect(localStorage.getItem('gm.liveNpcSearch.c1')).toBeNull();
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
  expect(onOpenTool).toHaveBeenCalledWith('maps', { focus: { id: 'l1' } });
  expect(localStorage.getItem('gm.liveLocationFocus.c1')).toBeNull();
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

function signIn(sub = 'fixture-one') {
  localStorage.setItem('dm_token', ['header', btoa(JSON.stringify({ sub, exp: 4102444800 })), 'fixture'].join('.'));
}

test('a slow or failed list never masks good results or claims there are no matches, and retry only reads that list', async () => {
  let rejectNpcs;
  apiClient.get.mockImplementationOnce(() => new Promise((resolve, reject) => { rejectNpcs = reject; }));
  const onOpenTool = jest.fn();
  render(<LiveCampaignFinder campaignId="c1" onOpenTool={onOpenTool} />);
  const input = screen.getByRole('searchbox');
  fireEvent.change(input, { target: { value: 'quill' } });
  expect(await screen.findByText('The Missing Quill')).toBeVisible();
  expect(screen.getByText(/Looking up/)).toBeVisible();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onOpenTool).not.toHaveBeenCalled();
  rejectNpcs(new Error('network'));
  expect(await screen.findByText('Could not load NPCs.')).toBeVisible();
  fireEvent.change(input, { target: { value: 'mara' } });
  expect(screen.queryByText(/Nothing in this campaign/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('Mara Quill')).toBeVisible();
  expect(apiClient.get).toHaveBeenCalledTimes(10);
  expect(apiClient.get).toHaveBeenLastCalledWith('/campaigns/c1/npcs');
});

test('a malformed list and cached records are labelled separately and refreshed', async () => {
  apiClient.get.mockResolvedValueOnce({ data: {} }).mockResolvedValueOnce({ data: [{ name: 'Old Pier' }], rqkOffline: true });
  render(<LiveCampaignFinder campaignId="c1" />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'pier' } });
  expect(await screen.findByText('Old Pier')).toBeVisible();
  expect(screen.getByText('Could not load NPCs. Offline copy of Places.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText(/Nothing in this campaign/)).toBeVisible();
  expect(apiClient.get).toHaveBeenCalledTimes(11);
});

test('only pin references persist and names are resolved for the current account and campaign', async () => {
  signIn();
  const { unmount } = render(<LiveCampaignFinder campaignId="c1" />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'mara' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Pin Mara Quill (NPC)' }));
  expect(screen.getByText('Pinned on this device')).toBeVisible();
  const key = Object.keys(localStorage).find(name => name.startsWith('gm.livePins.'));
  expect(JSON.parse(localStorage.getItem(key))).toEqual([{ kind: 'npc', id: 'n1' }]);
  unmount();
  apiClient.get.mockClear();
  signIn('fixture-two');
  const next = render(<LiveCampaignFinder campaignId="c1" />);
  expect(screen.queryByText(/Pinned/)).not.toBeInTheDocument();
  signIn();
  next.rerender(<LiveCampaignFinder campaignId="c2" />);
  expect(apiClient.get).not.toHaveBeenCalled();
  apiClient.get.mockResolvedValueOnce({ data: [{ id: 'n1', name: 'Updated name' }] });
  next.rerender(<LiveCampaignFinder campaignId="c1" />);
  expect(await screen.findByText('Updated name')).toBeVisible();
  expect(apiClient.get).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Unpin Updated name (NPC)' }));
  expect(localStorage.getItem(key)).toBeNull();
  expect(apiClient.post).not.toHaveBeenCalled();
  expect(apiClient.delete).not.toHaveBeenCalled();
});

test('a failed pin write does not indicate success or open the record', async () => {
  signIn();
  const open = jest.fn();
  render(<LiveCampaignFinder campaignId="c1" onOpenTool={open} />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ledger' } });
  const pin = await screen.findByRole('button', { name: 'Pin Dock Ledger (Handout)' });
  const blocked = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
  try {
    fireEvent.click(pin);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save pins');
    expect(screen.queryByText('Pinned on this device')).not.toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
  } finally { blocked.mockRestore(); }
});

test('old requests and names disappear when the campaign changes', async () => {
  signIn();
  let finish;
  apiClient.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = render(<LiveCampaignFinder campaignId="c1" />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'dock' } });
  await screen.findByText('Dock Ledger');
  view.rerender(<LiveCampaignFinder campaignId="c2" />);
  finish({ data: [{ id: 'n1', name: 'Dock worker' }] });
  expect(screen.getByRole('searchbox')).toHaveValue('');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'dock' } });
  await screen.findByText(/Nothing in this campaign/);
  expect(screen.queryByText('Dock Ledger')).not.toBeInTheDocument();
  expect(screen.queryByText('Dock worker')).not.toBeInTheDocument();
});

test('two same-named places hand off only the chosen ID and keep no location name in storage', async () => {
  apiClient.get.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: [
    { id: 'one', name: 'North Pier' }, { id: 'two', name: 'North Pier' },
  ] });
  const onOpenTool = jest.fn();
  render(<LiveCampaignFinder campaignId="c1" onOpenTool={onOpenTool} />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'north' } });
  fireEvent.click(await screen.findByRole('button', { name: 'North Pier Place 2 of 2' }));
  expect(onOpenTool).toHaveBeenCalledWith('maps', { focus: { id: 'two' } });
  expect(localStorage.getItem('gm.liveLocationFocus.c1')).toBeNull();
});

test('a missing pinned record cannot open a different record and can be unpinned', async () => {
  signIn();
  const first = render(<LiveCampaignFinder campaignId="c1" />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'dock' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Pin Dock Ledger (Handout)' }));
  first.unmount();
  apiClient.get.mockResolvedValueOnce({ data: [{ id: 'new-id', title: 'Dock Ledger' }] });
  render(<LiveCampaignFinder campaignId="c1" />);
  expect(await screen.findByTestId('live-find-handout-Unavailable')).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Unpin Unavailable (Handout)' }));
  expect(screen.queryByText('Pinned on this device')).not.toBeInTheDocument();
});

test('searches note bodies privately, pins only IDs and clears the preview when switching campaigns', async () => {
  signIn();
  const open = jest.fn();
  apiClient.get.mockImplementation(async url => ({ data: url.endsWith('/ingame-notes') ? [
    { id: 'n9', campaign_id: 'c1', content: 'Pier meeting\nA hidden lighthouse.' },
  ] : [] }));
  const view = render(<LiveCampaignFinder campaignId="c1" onOpenTool={open} />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'lighthouse' } });
  fireEvent.click(await screen.findByTestId('live-find-note-n9'));
  expect(screen.getByText(/A hidden lighthouse/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Results' })).toHaveFocus();
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  expect(screen.getByRole('searchbox')).toHaveFocus();
  expect(screen.getByRole('searchbox')).toHaveValue('lighthouse');
  expect(screen.queryByText('Other lighthouse')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Pin Pier meeting/ }));
  expect(JSON.stringify(localStorage)).not.toMatch(/Pier meeting|lighthouse/);
  fireEvent.click(screen.getByTestId('live-find-note-n9'));
  view.rerender(<LiveCampaignFinder campaignId="c2" onOpenTool={open} />);
  expect(screen.queryByText(/lighthouse/)).toBeNull();
  expect(open).not.toHaveBeenCalled();
  expect(apiClient.post).not.toHaveBeenCalled();
});

test('party items and custom items stay distinct and extra results remain reachable', async () => {
  apiClient.get.mockImplementation(async url => ({ data: url.endsWith('/inventory') ?
    Array.from({ length: 6 }, (_, id) => ({ id: String(id), name: 'Relic', notes: 'Keep secret', quantity: id })) :
    url.endsWith('/custom-items') ? [{ id: '0', name: 'Relic', properties: 'Moonlit', attunement: true }] : [] }));
  render(<LiveCampaignFinder campaignId="c1" />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'relic' } });
  fireEvent.click(await screen.findByText('Show more matches'));
  fireEvent.click(screen.getAllByText('Party item 1 of 6')[0]);
  expect(screen.getByText('Qty 0')).toBeVisible();
  expect(screen.getByText('Keep secret')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Results' }));
  fireEvent.click(screen.getByText('Custom item'));
  expect(screen.getByText('Moonlit')).toBeVisible();
  expect(screen.getByText('Requires attunement')).toBeVisible();
  expect(screen.queryByText('Keep secret')).toBeNull();
});
