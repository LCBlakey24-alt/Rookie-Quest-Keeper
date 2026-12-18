import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import CampaignToolFinder from './CampaignToolFinder';
jest.mock('@/components/MapBuilder/MapCanvas', () => function MapStub({ mapData }) {
  if (mapData.background_image) throw new Error('Unexpected URL');
  return null;
});

describe('Guild Ledger GM tool finder', () => {
  const setup = () => {
    const onSelect = jest.fn();
    render(<CampaignToolFinder
      campaignName="Spilsby Wednesday"
      activeTab="command-centre"
      onSelect={onSelect}
    />);
    return { onSelect };
  };

  test('opens a properly named, campaign-specific search dialog', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Find a campaign tool' }));
    const dialog = screen.getByRole('dialog', { name: 'Find a workspace' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByText(/Spilsby Wednesday/)).toBeInTheDocument();
    expect(within(dialog).getByRole('searchbox', { name: 'Search campaign tools' })).toHaveFocus();
    expect(within(dialog).getByTestId('finder-tool-npcs')).toBeInTheDocument();
  });

  test('searches familiar words and opens the correct existing workspace', () => {
    const { onSelect } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Find a campaign tool' }));
    const input = screen.getByRole('searchbox', { name: 'Search campaign tools' });
    fireEvent.change(input, { target: { value: 'relationships' } });
    fireEvent.click(screen.getByTestId('finder-tool-npcs'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('npcs');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('Ctrl+K opens from the keyboard; Escape closes and restores focus', () => {
    setup();
    const trigger = screen.getByRole('button', { name: 'Find a campaign tool' });
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  test('Enter navigates to the highlighted calendar and unknown searches never navigate', () => {
    const { onSelect } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Find a campaign tool' }));
    const input = screen.getByRole('searchbox', { name: 'Search campaign tools' });
    fireEvent.change(input, { target: { value: 'calendar' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('chronicle');

    fireEvent.click(screen.getByRole('button', { name: 'Find a campaign tool' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'unfindable magical unicorn' } });
    expect(screen.getByText(/No matching tool/)).toBeInTheDocument();
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() } }));

describe('finding campaign records by name', () => {
  const apiClient = require('@/lib/apiClient').default;

  beforeEach(() => {
    apiClient.get.mockReset();
    apiClient.get.mockImplementation(async (url) => ({
      data: {
        '/campaigns/c1/npcs': [{ id: 'n1', name: 'Mara Quill' }],
        '/campaigns/c1/locations': [{ id: 'l1', name: 'Balderin Docks' }],
        '/campaigns/c1/quests': [{ id: 'q1', title: 'The Missing Quill' }],
        '/campaigns/c1/combat-scenarios': [{ id: 'e1', name: 'Quill Ambush' }],
      }[url] || [],
    }));
  });

  test('a name finds NPCs, places and quests, and choosing one opens its tab without writing anything', async () => {
    const onSelect = jest.fn();
    render(<CampaignToolFinder campaignId="c1" campaignName="Test" activeTab="command-centre" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: 'Find a campaign tool' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'quill' } });
    expect(await screen.findByTestId('finder-record-npc-Mara Quill')).toHaveTextContent('NPC · opens NPCs');
    expect(screen.getByTestId('finder-record-quest-The Missing Quill')).toBeInTheDocument();
    expect(screen.getByTestId('finder-record-encounter-Quill Ambush')).toHaveTextContent('Encounter · opens Encounters');
    expect(screen.getByText('In this campaign')).toBeInTheDocument();
    expect(screen.queryByTestId('finder-record-location-Balderin Docks')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('finder-record-quest-The Missing Quill'));
    expect(onSelect).toHaveBeenCalledWith('story-arcs');
    expect(JSON.parse(localStorage.getItem('gm.prepFocus.c1'))).toEqual({ kind: 'quest', id: 'q1' });
    expect(apiClient.get).toHaveBeenCalledTimes(9);
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(apiClient.put).not.toHaveBeenCalled();
  });

  test('Enter reaches a record when no tool matches, and the library is read only once', async () => {
    const onSelect = jest.fn();
    render(<CampaignToolFinder campaignId="c1" campaignName="Test" activeTab="command-centre" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: 'Find a campaign tool' }));
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'balderin' } });
    await screen.findByTestId('finder-record-location-Balderin Docks');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('maps');
    fireEvent.click(screen.getByRole('button', { name: 'Find a campaign tool' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'mara' } });
    expect(await screen.findByTestId('finder-record-npc-Mara Quill')).toBeInTheDocument();
    expect(apiClient.get).toHaveBeenCalledTimes(9);
  });
});

test('Prep reports a missing list and retries without rereading the rest', async () => {
  const client = require('@/lib/apiClient').default;
  client.get.mockReset().mockResolvedValue({ data: [] }).mockRejectedValueOnce(new Error('offline'));
  render(<CampaignToolFinder campaignId="practice" onSelect={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Find a campaign tool' }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'missing fixture' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  expect(await screen.findByText(/No matching tool/)).toBeVisible();
  expect(client.get).toHaveBeenCalledTimes(10);
  expect(client.get).toHaveBeenLastCalledWith('/campaigns/practice/npcs');
});

test('prep opens a private map preview without leaving the workspace or loading a remote image', async () => {
  const client = require('@/lib/apiClient').default;
  const onSelect = jest.fn();
  client.get.mockReset().mockImplementation(async url => ({ data: url.endsWith('/maps') ?
    [{ id: 'm9', name: 'Quiet pier', width: 20, height: 18, background_image: 'https://example.invalid/art' }] : [] }));
  render(<CampaignToolFinder campaignId="practice" onSelect={onSelect} />);
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
  expect(client.get).not.toHaveBeenCalledWith('/campaigns/practice/maps');
  expect(client.get).not.toHaveBeenCalledWith('/campaigns/practice/ingame-notes');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'quiet' } });
  fireEvent.click(await screen.findByTestId('finder-record-map-Quiet pier'));
  expect(screen.getByRole('img', { name: 'Saved layout of Quiet pier' })).toBeVisible();
  expect(screen.getByText(/External artwork hidden/)).toBeVisible();
  expect(screen.getByText('20 × 18 squares')).toBeVisible();
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.getByRole('searchbox')).toHaveValue('quiet');
  expect(screen.getByRole('searchbox')).toHaveFocus();
});
