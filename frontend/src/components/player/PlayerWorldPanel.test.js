import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import apiClient from '@/lib/apiClient';
import PlayerWorldPanel from './PlayerWorldPanel';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));

const mayor = {
  id: 'npc-1',
  name: 'Mayor Thessaly',
  portrait_url: 'https://img.example/mayor.png',
  player_summary: 'Runs the town council.',
};
const port = { id: 'loc-1', name: 'Balderin', location_type: 'settlement', player_summary: 'A busy river port.' };

function respond({ npcs = [], locations = [] } = {}) {
  apiClient.get.mockImplementation(path => {
    if (path.endsWith('/npcs')) return npcs instanceof Error ? Promise.reject(npcs) : Promise.resolve({ data: npcs });
    if (path.endsWith('/locations')) return locations instanceof Error ? Promise.reject(locations) : Promise.resolve({ data: locations });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}

beforeEach(() => {
  jest.clearAllMocks();
});

test('shows the people and places the GM has revealed', async () => {
  respond({ npcs: [mayor], locations: [port] });
  render(<PlayerWorldPanel campaignId="campaign-1" />);

  expect(await screen.findByText('Mayor Thessaly')).toBeInTheDocument();
  expect(screen.getByText('Runs the town council.')).toBeInTheDocument();
  expect(screen.getByText('Balderin')).toBeInTheDocument();
  expect(screen.getByText('Settlement')).toBeInTheDocument();
  expect(screen.getByText('A busy river port.')).toBeInTheDocument();
  expect(apiClient.get).toHaveBeenCalledWith('/player/campaign/campaign-1/npcs');
  expect(apiClient.get).toHaveBeenCalledWith('/player/campaign/campaign-1/locations');
  // Only player endpoints: never fall back to the GM's full records.
  expect(apiClient.get.mock.calls.every(([path]) => path.startsWith('/player/'))).toBe(true);
});

test('never renders GM-only fields even if a server sends them', async () => {
  const secret = 'SECRET: the mayor leads the cult';
  respond({
    npcs: [{ ...mayor, description: secret, backstory: secret, notes: secret, role: 'Cult leader', location: 'Hidden shrine' }],
    locations: [{ ...port, description: secret, notes: secret, notable_npcs: secret, places_of_interest: [{ name: 'Vault', description: secret }] }],
  });
  const { container } = render(<PlayerWorldPanel campaignId="campaign-1" />);

  await screen.findByText('Mayor Thessaly');
  expect(container).not.toHaveTextContent('SECRET');
  expect(container).not.toHaveTextContent('Cult leader');
  expect(container).not.toHaveTextContent('Hidden shrine');
  expect(container).not.toHaveTextContent('Vault');
});

test('explains empty lists before anything is revealed', async () => {
  respond();
  render(<PlayerWorldPanel campaignId="campaign-1" />);

  expect(await screen.findByText('No one has been introduced yet.')).toBeInTheDocument();
  expect(screen.getByText('No places have been revealed yet.')).toBeInTheDocument();
});

test('one failed list does not hide the other', async () => {
  respond({ npcs: new Error('down'), locations: [port] });
  render(<PlayerWorldPanel campaignId="campaign-1" />);

  expect(await screen.findByText('Balderin')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('Could not load people');
  expect(screen.queryByText('No one has been introduced yet.')).not.toBeInTheDocument();
});

test('keeps loaded entries visible when a refresh fails', async () => {
  respond({ npcs: [mayor], locations: [port] });
  render(<PlayerWorldPanel campaignId="campaign-1" />);
  await screen.findByText('Mayor Thessaly');

  respond({ npcs: new Error('down'), locations: new Error('down') });
  fireEvent.click(screen.getByRole('button', { name: /refresh/i }));

  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Could not load people or places'));
  expect(screen.getByText('Mayor Thessaly')).toBeInTheDocument();
  expect(screen.getByText('Balderin')).toBeInTheDocument();
});
