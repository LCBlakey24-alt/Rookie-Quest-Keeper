import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import apiClient from '@/lib/apiClient';
import LiveMapsPanel, { visitedLocationIds } from './LiveMapsPanel';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
}));
jest.mock('sonner', () => {
  const toast = jest.fn();
  toast.success = jest.fn();
  toast.error = jest.fn();
  return { __esModule: true, toast };
});

const locations = [
  { id: 'loc-1', name: 'Balderin Docks', location_type: 'District' },
  { id: 'loc-2', name: 'Old Mill', location_type: 'Ruin' },
];

function mockLoad(events = []) {
  apiClient.get.mockImplementation((url) => {
    if (url.endsWith('/locations')) return Promise.resolve({ data: locations });
    if (url.endsWith('/maps')) return Promise.resolve({ data: [] });
    if (url.endsWith('/timeline')) return Promise.resolve({ data: { events } });
    return Promise.reject(new Error(`unexpected ${url}`));
  });
}

async function openLocation(name) {
  render(<LiveMapsPanel campaignId="camp-1" />);
  fireEvent.click(await screen.findByText(name));
}

describe('marking a location visited in Live Play', () => {
  beforeEach(() => jest.clearAllMocks());

  test('reads visited locations from the timeline', () => {
    const ids = visitedLocationIds([
      { event_type: 'location', related_location_id: 'loc-1' },
      { type: 'location', related_location_id: 'loc-3' },
      { event_type: 'npc_met', related_location_id: 'loc-2' },
      { type: 'location' },
    ]);
    expect([...ids].sort()).toEqual(['loc-1', 'loc-3']);
  });

  test('asks first, adds a player-visible timeline entry, and can undo it', async () => {
    mockLoad();
    apiClient.post.mockResolvedValue({ data: { id: 'evt-9' } });
    apiClient.delete.mockResolvedValue({ data: {} });
    await openLocation('Old Mill');

    fireEvent.click(screen.getByTestId('mark-visited-loc-2'));
    // Nothing is written until the GM confirms.
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(screen.getByTestId('visit-confirm')).toHaveTextContent('timeline your players can see');

    fireEvent.click(screen.getByTestId('visit-confirm-yes'));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/campaigns/camp-1/timeline', {
      type: 'location',
      title: 'Visited Old Mill',
      related_location_id: 'loc-2',
    }));
    expect(await screen.findByTestId('visited-pill-loc-2')).toBeInTheDocument();
    expect(screen.queryByTestId('mark-visited-loc-2')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('visit-undo'));
    await waitFor(() => expect(apiClient.delete).toHaveBeenCalledWith('/campaigns/camp-1/timeline/evt-9'));
    await waitFor(() => expect(screen.queryByTestId('visited-pill-loc-2')).not.toBeInTheDocument());
  });

  test('cancel writes nothing, and a location already on the timeline shows as visited', async () => {
    mockLoad([{ type: 'location', related_location_id: 'loc-1' }]);
    await openLocation('Old Mill');
    expect(await screen.findByTestId('visited-pill-loc-1')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('mark-visited-loc-2'));
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByTestId('visit-confirm')).not.toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  test('asks the timeline for location events only, so old visits are not cut off', async () => {
    mockLoad();
    render(<LiveMapsPanel campaignId="camp-1" />);
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith('/campaigns/camp-1/timeline', { params: { has_location: true } }));
  });

  test('switching campaign mid-save does not leave the new campaign stuck', async () => {
    let finish;
    mockLoad();
    apiClient.post.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const view = render(<LiveMapsPanel campaignId="camp-1" />);
    fireEvent.click(await screen.findByText('Old Mill'));
    fireEvent.click(screen.getByTestId('mark-visited-loc-2'));
    fireEvent.click(screen.getByTestId('visit-confirm-yes'));
    view.rerender(<LiveMapsPanel campaignId="camp-2" />);
    await screen.findByText('Old Mill');
    if (!screen.queryByTestId('mark-visited-loc-2')) fireEvent.click(screen.getByText('Old Mill'));
    expect(await screen.findByTestId('mark-visited-loc-2')).not.toBeDisabled();
    finish({ data: { id: 'evt-1' } });
    await waitFor(() => expect(screen.queryByTestId('visited-pill-loc-2')).not.toBeInTheDocument());
  });

  test('a failed save leaves the location unmarked', async () => {
    mockLoad();
    apiClient.post.mockRejectedValue(new Error('offline'));
    await openLocation('Old Mill');
    fireEvent.click(screen.getByTestId('mark-visited-loc-2'));
    fireEvent.click(screen.getByTestId('visit-confirm-yes'));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalled());
    expect(screen.queryByTestId('visited-pill-loc-2')).not.toBeInTheDocument();
    expect(screen.getByTestId('visit-confirm')).toBeInTheDocument();
  });

  test('a timeline that will not load still shows the locations', async () => {
    apiClient.get.mockImplementation((url) => {
      if (url.endsWith('/locations')) return Promise.resolve({ data: locations });
      if (url.endsWith('/maps')) return Promise.resolve({ data: [] });
      return Promise.reject(new Error('timeline down'));
    });
    render(<LiveMapsPanel campaignId="camp-1" />);
    expect(await screen.findByText('Balderin Docks')).toBeInTheDocument();
    expect(screen.queryByTestId('live-maps-load-warning')).not.toBeInTheDocument();
  });
});
