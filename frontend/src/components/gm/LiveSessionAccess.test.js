import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import apiClient from '@/lib/apiClient';
import LiveSessionWithSecondScreenPage from './LiveSessionWithSecondScreenPage';

jest.mock('@/lib/apiClient', () => ({ get: jest.fn() }));
jest.mock('./LiveStoryFocusPanel', () => () => null);
jest.mock('./PlayerDisplayDeliveryStatus', () => () => null);
jest.mock('./LiveSecondScreenDock', () => () => <div>Private display tools</div>);
jest.mock('./LiveSessionGridMode', () => ({ onOpenSingleTab, players }) => (
  <button onClick={() => onOpenSingleTab('combat')}>Refresh encounter for {players[0]?.name || 'nobody'}</button>
));

const good = {
  campaign: { id: 'one', name: 'Vale' }, players: [{ id: 'p1', name: 'Ranger' }],
  notes: [], scenarios: [], calendar: null,
};
const refusal = { response: { status: 404 } };
const renderLive = () => render(
  <MemoryRouter initialEntries={['/gm-screen/one']}>
    <Routes>
      <Route path="/gm-screen/:campaignId" element={<LiveSessionWithSecondScreenPage />} />
      <Route path="/campaigns" element={<p>My campaigns</p>} />
    </Routes>
  </MemoryRouter>,
);
const refresh = () => fireEvent.click(screen.getByRole('button', { name: /Refresh encounter/ }));
const retry = () => fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
const checkHidden = () => {
  expect(screen.queryByText('Private display tools')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Display controls' })).toBeNull();
  expect(screen.queryByTestId('send-group-check-request')).toBeNull();
  expect(screen.queryByText(/Refresh encounter/)).toBeNull();
};

beforeEach(() => {
  localStorage.clear();
  apiClient.get.mockReset();
});

test('the display dock waits for GM access too, and a refused account can go back', async () => {
  let refuse;
  apiClient.get.mockImplementationOnce(() => new Promise((resolve, reject) => { refuse = reject; }));
  renderLive();
  checkHidden();
  await act(async () => { refuse(refusal); });
  expect(screen.getByRole('alert')).toHaveTextContent(/access/i);
  checkHidden();
  expect(apiClient.get).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: /campaigns/i }));
  expect(screen.getByText('My campaigns')).toBeVisible();
});

test('malformed success and mixed identity cannot open tools, a valid retry can', async () => {
  apiClient.get.mockResolvedValueOnce({ data: {} })
    .mockResolvedValueOnce({ data: { ...good, campaign: { id: 'two', name: 'Other' } } })
    .mockResolvedValueOnce({ data: good });
  renderLive();
  expect(await screen.findByTestId('live-session-unavailable')).toBeVisible();
  checkHidden();
  retry();
  await screen.findByTestId('live-session-unavailable');
  checkHidden();
  expect(screen.queryByText('Other')).toBeNull();
  retry();
  expect(await screen.findByText('Private display tools')).toBeVisible();
  expect(screen.getByTestId('send-group-check-request')).toBeEnabled();
});

test('a refreshed refusal closes even an open display, and recovery cannot revive old party data', async () => {
  apiClient.get.mockResolvedValueOnce({ data: good }).mockRejectedValueOnce(refusal)
    .mockResolvedValueOnce({ data: { ...good, players: null } });
  renderLive();
  fireEvent.click(await screen.findByRole('button', { name: 'Display controls' }));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  refresh();
  await screen.findByTestId('live-session-unavailable');
  checkHidden();
  retry();
  expect(await screen.findByText('Refresh encounter for nobody')).toBeVisible();
  expect(screen.queryByText(/no linked/i)).toBeNull();
  expect(screen.getByTestId('send-group-check-request')).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Display controls' })).toHaveAttribute('aria-expanded', 'false');
});

test('partial errors preserve previously loaded data and prevent a stale request until recovery', async () => {
  apiClient.get.mockResolvedValueOnce({ data: good })
    .mockResolvedValueOnce({ data: { ...good, players: null } })
    .mockResolvedValueOnce({ data: { ...good, players: [] } });
  renderLive();
  await screen.findByText('Private display tools');
  refresh();
  expect(await screen.findByTestId('live-data-warning')).toHaveTextContent(/party/i);
  expect(screen.getByText('Refresh encounter for Ranger')).toBeVisible();
  expect(screen.getByTestId('send-group-check-request')).toBeDisabled();
  retry();
  expect(await screen.findByText(/No linked/)).toBeVisible();
  expect(screen.queryByTestId('live-data-warning')).toBeNull();
});

test('a last saved offline copy is identified, with an explicit way to refresh', async () => {
  apiClient.get.mockResolvedValueOnce({ data: good, rqkOffline: true })
    .mockResolvedValueOnce({ data: good });
  renderLive();
  expect(await screen.findByText(/saved copy/i)).toBeVisible();
  expect(screen.getByTestId('send-group-check-request')).toBeDisabled();
  retry();
  await waitFor(() => expect(screen.queryByText(/saved copy/i)).toBeNull());
  expect(screen.getByTestId('send-group-check-request')).toBeEnabled();
});

test('a slow earlier reply cannot reopen tools after a newer access refusal', async () => {
  let release;
  apiClient.get.mockResolvedValueOnce({ data: good })
    .mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
    .mockRejectedValueOnce(refusal);
  renderLive();
  await screen.findByText('Private display tools');
  refresh();
  refresh();
  await screen.findByTestId('live-session-unavailable');
  await act(async () => { release({ data: good }); });
  checkHidden();
});
