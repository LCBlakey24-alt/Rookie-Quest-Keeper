import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import LiveSessionGridPage from './LiveSessionGridPage';
import apiClient from '@/lib/apiClient';

jest.mock('@/lib/apiClient', () => ({ get: jest.fn(), put: jest.fn() }));
jest.mock('./LiveStoryFocusPanel', () => () => null);
jest.mock('./LiveActiveQuests', () => () => null);
jest.mock('./GroupCheckRequestPanel', () => () => null);

const forecast = { day: 2, month: 'Rainfall', year: 8, date: '8/1/2', season: 'Floodtide', weather: 'rain', overridden: false };
function openOverview(calendar) {
  apiClient.get.mockImplementation(async path => {
    if (path.endsWith('/live-bootstrap')) return { data: {
      calendar, campaign: { id: 'weather', campaign_environment: { weather: 'fog' } },
    } };
    if (path.endsWith('/environment')) return { data: { forecast, weather: 'rain' } };
    return { data: [] };
  });
  render(<MemoryRouter initialEntries={['/gm-screen/weather']}>
    <Routes><Route path="/gm-screen/:campaignId" element={<LiveSessionGridPage />} /></Routes>
  </MemoryRouter>);
}

beforeEach(() => {
  localStorage.clear();
  jest.resetAllMocks();
});

test('Run opens Environment and reflects only a confirmed change for the day', async () => {
  openOverview({
    current_day: 2, current_month: 1, current_year: 8, custom_months: [{ name: 'Rainfall', weather_pattern: 'rainy' }],
    seasonal_forecast: { ...forecast, current_weather: 'rain' },
  });
  const row = await screen.findByRole('button', { name: /2 Rainfall, 8 Floodtide Rain Open environment/ });
  expect(apiClient.get).not.toHaveBeenCalledWith('/campaigns/weather/environment');
  fireEvent.click(row);
  fireEvent.click(await screen.findByLabelText('Snow'));
  apiClient.put.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({
    data: { forecast: { ...forecast, overridden: true }, weather: 'snow' },
  });
  fireEvent.click(screen.getByText('Save environment'));
  await screen.findByText(/could not be saved/);
  fireEvent.click(screen.getByText('Back to overview'));
  fireEvent.click(screen.getByRole('button', { name: /Floodtide Rain Open environment/ }));
  fireEvent.click(await screen.findByLabelText('Snow'));
  fireEvent.click(screen.getByText('Save environment'));
  await screen.findByText('Environment saved');
  fireEvent.click(screen.getByText('Back to overview'));
  expect(screen.getByRole('button', { name: /Floodtide Snow GM override Open environment/ })).toBeVisible();
});

test('manual months show the scene weather alongside a custom season', async () => {
  openOverview({ current_day: 7, current_month: 1, current_year: 0, custom_months: [{ name: 'Hearth', season: 'Long Night' }] });
  expect(await screen.findByRole('button', { name: /7 Hearth, 0 Long Night Fog Open environment/ })).toBeVisible();
});
