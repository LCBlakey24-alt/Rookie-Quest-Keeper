import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import CalendarTab from './CalendarTab';
import apiClient from '@/lib/apiClient';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn(), put: jest.fn() } }));

test('a GM can opt one custom month into weather while keeping its name, season and events', async () => {
  const stored = {
    current_year: 8, current_month: 1, current_day: 1, days_per_week: 5, calendar_type: 'custom',
    custom_months: [{ name: 'Longrain', season: 'Floodtide', days: 48 }, { name: 'Hearth', days: 2 }],
    weather_patterns: ['rainy', 'winter'],
  };
  apiClient.get.mockImplementation(async path => ({ data: path.endsWith('/calendar-events') ? [] : stored }));
  apiClient.put.mockImplementation(async (_, patch) => {
    Object.assign(stored, patch, { seasonal_forecast: { weather: 'rain', current_weather: 'rain' } });
    return { data: stored };
  });
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    render(<CalendarTab campaignId="fixture" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit custom calendar structure' }));
    expect(screen.getByLabelText('Month 2 weather pattern')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Month 1 weather pattern'), { target: { value: 'rainy' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save custom calendar' }));
    await waitFor(() => expect(screen.getByText(/Today’s weather/)).toHaveTextContent('rain'));
    expect(apiClient.put).toHaveBeenCalledWith('/campaigns/fixture/calendar', {
      calendar_type: 'custom', days_per_week: 5,
      custom_months: [{ name: 'Longrain', season: 'Floodtide', days: 48, weather_pattern: 'rainy' },
        { name: 'Hearth', season: '', days: 2 }],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Next in-game month' }));
    expect(screen.getByText(/Today’s weather/)).toHaveTextContent('rain');
    expect(apiClient.put).toHaveBeenCalledTimes(1);
  } finally {
    confirm.mockRestore();
  }
});
