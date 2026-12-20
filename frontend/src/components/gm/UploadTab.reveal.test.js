import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import { setAuthToken, clearAuthToken } from '@/lib/auth';
import { loadDisplayState } from '@/lib/liveDisplayBus';
import UploadTab from './UploadTab';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { put: jest.fn() } }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), warning: jest.fn(), error: jest.fn() } }));

const filename = 'secret-guild.png';
const image = 'data:image/png;base64,AA==';
const key = 'rqk.gm.assets.c';
const open = () => fireEvent.click(screen.getByRole('button', { name: /secret-guild/i }));
const send = () => screen.getByRole('button', { name: 'Second Screen' });
beforeEach(() => {
  jest.clearAllMocks();
  setAuthToken(`test.${btoa(JSON.stringify({ sub: 'fixture-gm' }))}.fixture`);
  localStorage.setItem(key, JSON.stringify([{
    id: 'test', type: 'map', name: filename, fileType: 'image/png', dataUrl: image, notes: 'Private plans',
  }]));
  render(<UploadTab campaignId="c" />);
  open();
});
afterEach(() => { clearAuthToken(); localStorage.clear(); });

test('a staged image shares neither filename nor notes, including in local fallback', async () => {
  apiClient.put.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(send());
  await waitFor(() => expect(apiClient.put).toHaveBeenCalled());
  const state = apiClient.put.mock.calls[0][1];
  expect(state.payload.image_url).toBe(image);
  expect(JSON.stringify(state)).not.toMatch(/secret-guild|Private plans/);
  expect(JSON.stringify(loadDisplayState('c'))).not.toMatch(/secret-guild|Private plans/);
  await waitFor(() => expect(toast.warning).toHaveBeenCalled());
  expect(toast.success).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem(key))[0].notes).toBe('Private plans');
});

test('only an explicit public caption is sent, with one outstanding request', async () => {
  let finish;
  apiClient.put.mockImplementationOnce((url, state) => new Promise(resolve => {
    finish = () => resolve({ status: 200, data: { ...state, campaign_id: 'c' } });
  }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Player caption' }), { target: { value: '  City gate  ' } });
  fireEvent.click(send());
  expect(send()).toBeDisabled();
  expect(toast.success).not.toHaveBeenCalled();
  expect(apiClient.put).toHaveBeenCalledTimes(1);
  expect(apiClient.put.mock.calls[0][2]).toEqual({ rqkExpectedAuthScope: 'user:fixture-gm' });
  const state = apiClient.put.mock.calls[0][1];
  expect(state.payload).toEqual({ image_url: image, display_target: 'standing-tv', caption: 'City gate', public_image_text: true });
  finish();
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  expect(send()).toBeEnabled();
});

test('missing confirmation cannot be reported as a successful remote save', async () => {
  apiClient.put.mockResolvedValueOnce({ status: 200, data: null });
  fireEvent.click(send());
  await waitFor(() => expect(toast.warning).toHaveBeenCalled());
  expect(toast.success).not.toHaveBeenCalled();
});
