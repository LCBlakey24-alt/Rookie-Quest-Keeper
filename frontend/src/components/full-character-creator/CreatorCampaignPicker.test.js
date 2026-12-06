import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

import apiClient from '@/lib/apiClient';
import CreatorCampaignPicker, { activeJoinedCampaigns } from './CreatorCampaignPicker';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn() } }));

function ShowSearch() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function renderAt(url, campaignId = '') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/characters/new" element={<><CreatorCampaignPicker campaignId={campaignId} /><ShowSearch /></>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('activeJoinedCampaigns', () => {
  test('keeps active memberships only', () => {
    expect(activeJoinedCampaigns([
      { id: 'c1', name: 'Tia-Karta' },
      { id: 'c2', name: 'Pending', member_status: 'pending' },
      { id: 'c3', name: 'Gone', member_status: 'removed' },
      { name: 'No id' },
    ])).toEqual([{ id: 'c1', name: 'Tia-Karta' }]);
  });
});

describe('CreatorCampaignPicker', () => {
  beforeEach(() => jest.clearAllMocks());

  test('is hidden when the player has joined no campaigns', async () => {
    apiClient.get.mockResolvedValueOnce({ data: [] });
    renderAt('/characters/new');
    await screen.findByTestId('search');
    await Promise.resolve();
    expect(screen.queryByTestId('creator-campaign-picker')).not.toBeInTheDocument();
  });

  test('choosing a campaign puts it in the address so its homebrew loads', async () => {
    apiClient.get.mockResolvedValueOnce({ data: [{ id: 'c1', name: 'Tia-Karta' }] });
    renderAt('/characters/new?step=race');

    fireEvent.change(await screen.findByTestId('creator-campaign-select'), { target: { value: 'c1' } });
    expect(screen.getByTestId('search')).toHaveTextContent('?step=race&campaign_id=c1');

    fireEvent.change(screen.getByTestId('creator-campaign-select'), { target: { value: '' } });
    expect(screen.getByTestId('search')).toHaveTextContent('?step=race');
    expect(screen.getByTestId('search')).not.toHaveTextContent('campaign_id');
  });

  test('shows the campaign already chosen in the address', async () => {
    apiClient.get.mockResolvedValueOnce({ data: [{ id: 'c1', name: 'Tia-Karta' }] });
    renderAt('/characters/new?campaign_id=c1', 'c1');
    expect(await screen.findByTestId('creator-campaign-select')).toHaveValue('c1');
  });
});
