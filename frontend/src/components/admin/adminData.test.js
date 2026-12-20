import React from 'react';
import { render, fireEvent, screen } from '@testing-library/react';
import apiClient from '@/lib/apiClient';
import { getAuthToken } from '@/lib/auth';
import { adminRows, siteMetrics } from './adminData';
import AdminMissionBrief from './AdminMissionBrief';

jest.mock('@/lib/apiClient', () => ({ get: jest.fn() }));
jest.mock('@/lib/auth', () => ({ getAuthToken: jest.fn(), sessionSubject: token => token }));

beforeEach(() => {
  jest.resetAllMocks();
  getAuthToken.mockReturnValue('staff');
});

test('partial outage keeps working cards, retry can confirm empty lists', async () => {
  apiClient.get.mockImplementation(async (path, options) => {
    if (options.params.kind === 'testing') throw new Error('unavailable');
    if (path === '/admin/site-updates') return { status: 200, data: {} };
    const data = options.params.kind === 'feedback' ? [{ id: '1', title: 'Fixture issue' }] : [];
    return { status: 200, data };
  });
  render(<AdminMissionBrief />);
  expect(await screen.findByRole('alert')).toHaveTextContent('could not be checked');
  expect(screen.getByText('Testing notes unavailable.')).toBeVisible();
  expect(screen.getByText('Site updates unavailable.')).toBeVisible();
  expect(screen.getByText('Fixture issue')).toBeVisible();
  expect(screen.queryByText('No new testing notes.')).toBeNull();
  apiClient.get.mockResolvedValue({ status: 200, data: [] });
  fireEvent.click(screen.getByRole('button', { name: /refresh brief/i }));
  expect(await screen.findByText('No new testing notes.')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('four failed requests never give an all-clear', async () => {
  apiClient.get.mockRejectedValue(new Error('offline'));
  render(<AdminMissionBrief />);
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.getAllByText(/unavailable\.$/)).toHaveLength(4);
  expect(screen.queryByText(/no new|looks tidy|no recent/i)).toBeNull();
});

test('only use the legacy summary when the new endpoint is missing', async () => {
  apiClient.get.mockRejectedValueOnce({ response: { status: 404 } });
  apiClient.get.mockResolvedValueOnce({ status: 200, data: { users_count: 3, new_testing_notes_count: -1 } });
  await expect(siteMetrics()).resolves.toEqual({ users_count: 3 });
  expect(apiClient.get).toHaveBeenLastCalledWith('/admin/overview', { rqkExpectedAccount: 'staff' });
  apiClient.get.mockRejectedValueOnce({ response: { status: 503 } });
  await expect(siteMetrics()).rejects.toBeDefined();
  expect(apiClient.get).toHaveBeenCalledTimes(3);
});

test('partial lists and stale accounts cannot supply dashboard rows', async () => {
  apiClient.get.mockResolvedValueOnce({ status: 206, data: [] });
  await expect(adminRows('/reviews/all')).rejects.toThrow();
  apiClient.get.mockResolvedValueOnce({ status: 200, data: [{ id: 'item' }] });
  const request = adminRows('/reviews/all');
  getAuthToken.mockReturnValue('player');
  await expect(request).rejects.toThrow();
});
