import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import apiClient from '@/lib/apiClient';
import { requestPrepFocus } from '@/lib/prepFocus';
import CampaignToolFinder from './CampaignToolFinder';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock('@/lib/prepFocus', () => ({ requestPrepFocus: jest.fn() }));

const lists = {
  npcs: [{ id: 'n1', name: 'Mara Quill', updated_at: '2026-12-14T09:00:00Z' }],
  locations: [{ id: 'l1', name: 'Balderin Docks', updated_at: '2026-12-15T09:00:00Z' }],
  quests: [{ id: 'q1', title: 'The Missing Ledger' }],
  'combat-scenarios': [],
  handouts: [],
};

describe('GM tool finder: recently edited records', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    apiClient.get.mockImplementation((url) => Promise.resolve({ data: lists[url.split('/').pop()] || [] }));
  });

  test('with nothing typed, shows the newest edits and opens one', async () => {
    const onSelect = jest.fn();
    render(<CampaignToolFinder campaignId="c1" campaignName="Tia-Karta" activeTab="command-centre" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: 'Find a campaign tool' }));
    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByText('Recently edited')).toBeInTheDocument();
    const docks = within(dialog).getByTestId('finder-record-location-Balderin Docks');
    const mara = within(dialog).getByTestId('finder-record-npc-Mara Quill');
    // Newest first; a record with no edit time is not listed.
    expect(docks.compareDocumentPosition(mara) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(dialog).queryByText('The Missing Ledger')).not.toBeInTheDocument();

    fireEvent.click(docks);
    expect(requestPrepFocus).toHaveBeenCalledWith('c1', expect.objectContaining({ kind: 'location', id: 'l1' }));
    expect(onSelect).toHaveBeenCalledWith('maps');
  });

  test('typing switches back to matching records', async () => {
    render(<CampaignToolFinder campaignId="c1" campaignName="Tia-Karta" activeTab="command-centre" onSelect={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Find a campaign tool' }));
    await screen.findByText('Recently edited');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ledger' } });
    expect(await screen.findByText('In this campaign')).toBeInTheDocument();
    expect(screen.getByText('The Missing Ledger')).toBeInTheDocument();
    expect(screen.queryByText('Recently edited')).not.toBeInTheDocument();
  });
});
