import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import apiClient from '@/lib/apiClient';
import EnvironmentControl from './EnvironmentControl';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn(), put: jest.fn() } }));
const saved = { weather: 'rain', lighting: 'dusk', mood: 'neutral', location: 'Harbour', notes: 'Low tide', background_image: '/scene.png' };
beforeEach(() => { jest.resetAllMocks(); });

test('a failed read offers retry before the GM can save any defaults', async () => {
  apiClient.get.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce({ data: saved });
  render(<EnvironmentControl campaignId="test" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('could not load');
  expect(screen.queryByRole('button', { name: 'Save environment' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByLabelText('Location')).toHaveValue('Harbour');
  expect(apiClient.get).toHaveBeenCalledWith('/campaigns/test/environment');
  expect(apiClient.put).not.toHaveBeenCalled();
});

test('save failure keeps the scene draft and success follows the confirmed retry', async () => {
  apiClient.get.mockResolvedValue({ data: saved });
  let finish;
  apiClient.put.mockRejectedValueOnce(new Error('unavailable')).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<EnvironmentControl campaignId="test" />);
  const location = await screen.findByLabelText('Location');
  const save = screen.getByRole('button', { name: 'Save environment' });
  expect(save).toBeDisabled();
  fireEvent.click(within(screen.getByRole('group', { name: 'Weather' })).getByLabelText('Fog'));
  fireEvent.change(location, { target: { value: 'Quay' } });
  fireEvent.click(save);
  expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved');
  expect(location).toHaveValue('Quay');
  fireEvent.click(save);
  expect(location).toBeDisabled();
  expect(screen.queryByText('Environment saved')).toBeNull();
  expect(apiClient.put).toHaveBeenLastCalledWith('/campaigns/test/environment', expect.objectContaining({ weather: 'fog', location: 'Quay', background_image: '/scene.png', notes: 'Low tide' }));
  await act(async () => finish({ data: { ...saved, weather: 'fog', location: 'Quay' } }));
  expect(screen.getByRole('status')).toHaveTextContent('Environment saved');
  expect(save).toBeDisabled();
});

test('cached scenes can be read and become editable only after a fresh load', async () => {
  apiClient.get.mockResolvedValueOnce({ data: saved, rqkOffline: true }).mockResolvedValueOnce({ data: { ...saved, location: 'Ferry' } });
  render(<EnvironmentControl campaignId="test" />);
  expect(await screen.findByLabelText('Location')).toBeDisabled();
  expect(screen.getByLabelText('Location')).toHaveValue('Harbour');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByDisplayValue('Ferry')).toBeEnabled();
});

test('a failed reconnect preserves the cached scene', async () => {
  apiClient.get.mockResolvedValueOnce({ data: saved, rqkOffline: true }).mockRejectedValueOnce(new Error('offline'));
  render(<EnvironmentControl campaignId="test" />);
  await screen.findByDisplayValue('Harbour');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('Offline copy · reconnect to edit');
  expect(screen.getByLabelText('Location')).toHaveValue('Harbour');
  expect(screen.getByLabelText('Location')).toBeDisabled();
});
