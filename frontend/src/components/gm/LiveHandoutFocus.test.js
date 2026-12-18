import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import LiveSessionGridPage from './LiveSessionGridPage';
import { GMHandoutsTab } from '@/components/tabs/HandoutsTab';
import apiClient from '@/lib/apiClient';

jest.mock('@/lib/apiClient', () => ({ get: jest.fn(), post: jest.fn() }));
jest.mock('./LiveStoryFocusPanel', () => () => null);
jest.mock('./LiveActiveQuests', () => () => null);
jest.mock('./GroupCheckRequestPanel', () => () => null);
jest.mock('@/components/RookFormFillPanel', () => () => null);

const entries = [
  { id: 'a', title: 'Ledger', content: 'A different entry.' },
  { id: 'b', title: 'Ledger', content: 'The harbour. '.repeat(30) + 'Last line.' },
];
beforeEach(() => {
  localStorage.clear();
  jest.resetAllMocks();
  apiClient.get.mockImplementation(async path => {
    if (path.endsWith('/live-bootstrap')) return { data: { campaign: { id: 'c1' } } };
    if (path === '/campaigns/c1/handouts') return { data: entries };
    if (path === '/campaigns/c1/handout-recipients') return { data: { recipients: [{ username: 'fixture' }] } };
    return { data: [] };
  });
});

test('Live Play opens the exact result, even with matching titles, and never reveals it on open', async () => {
  render(<MemoryRouter initialEntries={['/gm-screen/c1']}>
    <Routes><Route path="/gm-screen/:campaignId" element={<LiveSessionGridPage />} /></Routes>
  </MemoryRouter>);
  fireEvent.change(await screen.findByRole('searchbox', { name: 'Find in campaign' }), { target: { value: 'ledger' } });
  fireEvent.click((await screen.findAllByTestId('live-find-handout-Ledger'))[1]);
  expect(await screen.findByText(/Last line\./)).toBeVisible();
  expect(screen.queryByText('A different entry.')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'All handouts' }));
  expect(screen.getByText('A different entry.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Read full handout' }));
  expect(screen.getByText(/Last line\./)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Back to overview' }));
  expect(screen.getByRole('searchbox', { name: 'Find in campaign' })).toBeVisible();
  expect(apiClient.post).not.toHaveBeenCalled();
});

test('list failure offers retry, and a missing handout never falls back to a different record', async () => {
  apiClient.get.mockResolvedValueOnce({ data: null });
  render(<GMHandoutsTab campaignId="c1" handoutId="missing" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Retry handouts' }));
  expect(await screen.findByText(/This handout is unavailable/)).toBeVisible();
  expect(screen.queryByText('No entries yet')).not.toBeInTheDocument();
  expect(screen.queryByText('A different entry.')).not.toBeInTheDocument();
});

test('a recipient failure allows reading but blocks reveal until a successful retry', async () => {
  apiClient.get.mockResolvedValueOnce({ data: entries }).mockRejectedValueOnce(new Error('offline'));
  render(<GMHandoutsTab campaignId="c1" handoutId="a" />);
  expect(await screen.findByText('A different entry.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Reveal all' })).toBeDisabled();
  expect(screen.queryByText(/No linked players/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry players' }));
  await screen.findByText('fixture');
  expect(screen.getByRole('button', { name: 'Reveal all' })).toBeEnabled();
  expect(apiClient.post).not.toHaveBeenCalled();
});

test('an offline handout never enables sharing against a stale copy', async () => {
  apiClient.get.mockResolvedValueOnce({ data: entries, rqkOffline: true });
  render(<GMHandoutsTab campaignId="c1" handoutId="a" />);
  expect(await screen.findByText(/Offline copy/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Reveal all' })).toBeDisabled();
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
});
