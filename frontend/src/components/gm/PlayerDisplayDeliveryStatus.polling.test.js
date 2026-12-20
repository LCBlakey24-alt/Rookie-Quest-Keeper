import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import apiClient from '@/lib/apiClient';
import { currentDisplayAccount, subscribeDisplayState } from '@/lib/liveDisplayBus';
import PlayerDisplayDeliveryStatus from './PlayerDisplayDeliveryStatus';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn() } }));

jest.mock('@/lib/liveDisplayBus', () => ({
  currentDisplayAccount: jest.fn(),
  subscribeDisplayState: jest.fn(),
  isNewerState: jest.requireActual('@/lib/liveDisplayBus').isNewerState,
  isOfflineResponse: jest.requireActual('@/lib/liveDisplayBus').isOfflineResponse,
}));

const now = '2026-12-20T00:00:30Z';
const update = '2026-12-20T00:00:02.111001Z';
const receipt = { sync_id: 's1', updated_at: update, acknowledged_at: '2026-12-20T00:00:29Z', display_target: 'virtual-table' };
const scene = { campaign_id: 'one', checked_at: now, sync_id: 's1', sequence: 12, updated_at: update, delivery_ack: receipt };
const state = () => screen.getByTestId('player-display-delivery-status').dataset.deliveryState;
const click = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check now' })); });
const show = async () => {
  let view;
  await act(async () => { view = render(<PlayerDisplayDeliveryStatus campaignId="one" />); });
  return view;
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2030-01-01T14:00:00Z'));
  apiClient.get.mockReset().mockResolvedValue({ data: scene });
  currentDisplayAccount.mockReturnValue('synthetic-gm');
  subscribeDisplayState.mockReset().mockImplementation(() => jest.fn());
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('checks compact status immediately using server time even with a skewed GM clock', async () => {
  await show();
  expect(apiClient.get).toHaveBeenCalledWith('/campaigns/one/display-status', { rqkExpectedAuthScope: 'user:synthetic-gm' });
  expect(state()).toBe('received');
  expect(screen.getByRole('status')).toHaveTextContent(/virtual table/i);
  apiClient.get.mockResolvedValueOnce({ data: { ...scene, delivery_ack: {} } });
  await click();
  expect(state()).toBe('unacknowledged');
});

test.each([
  { data: {} }, { data: { ...scene, campaign_id: 'other' } }, { data: scene, rqkOffline: true },
  { data: scene, headers: { 'x-rqk-offline-cache': '1' } }, { data: { ...scene, checked_at: '' } },
  { data: { ...scene, delivery_ack: [] } },
])('a cached, malformed or misdirected reply cannot confirm receipt %#', async response => {
  apiClient.get.mockResolvedValue(response);
  await show();
  expect(state()).toBe('error');
});

test('drops the green confirmation immediately for a new local reveal or group-check version', async () => {
  await show();
  const onScene = subscribeDisplayState.mock.calls[0][1];
  act(() => onScene({ sync_id: 's1', sequence: 12, updated_at: '2026-12-20T00:00:02.111002Z' }));
  expect(state()).toBe('pending');
  await click();
  expect(state()).toBe('pending');
  act(() => onScene({ sync_id: 's2', sequence: 13, updated_at: update }));
  await click();
  expect(state()).toBe('pending');
  const next = { ...scene, sequence: 13, sync_id: 's2', delivery_ack: { ...receipt, sync_id: 's2' } };
  apiClient.get.mockResolvedValueOnce({ data: next });
  await click();
  expect(state()).toBe('received');
});

test('slow checks do not stack or leave a stale green indication', async () => {
  await show();
  apiClient.get.mockImplementation(() => new Promise(() => {}));
  await act(async () => { jest.advanceTimersByTime(22000); });
  expect(apiClient.get).toHaveBeenCalledTimes(2);
  expect(state()).toBe('stale');
});

test('a response from a previous campaign cannot mark the current display connected', async () => {
  let finish;
  apiClient.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ data: { ...scene, campaign_id: 'two', delivery_ack: {} } });
  const view = await show();
  await act(async () => { view.rerender(<PlayerDisplayDeliveryStatus campaignId="two" />); });
  await act(async () => finish({ data: scene }));
  expect(state()).toBe('unacknowledged');
});

test('show an unavailable check after a failure and recover on a verified retry', async () => {
  apiClient.get.mockRejectedValueOnce(new Error('network'));
  await show();
  expect(state()).toBe('error');
  await click();
  expect(state()).toBe('received');
});

test('a hidden tab pauses status reads and rechecks on return', async () => {
  const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  await show();
  visibility.mockReturnValue('hidden');
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  await act(async () => { jest.advanceTimersByTime(17000); });
  expect(apiClient.get).toHaveBeenCalledTimes(1);
  visibility.mockReturnValue('visible');
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(apiClient.get).toHaveBeenCalledTimes(2);
});

test('a server-generated blank does not look like an unsent first reveal', async () => {
  apiClient.get.mockResolvedValueOnce({
    data: { ...scene, sync_id: null, sequence: null, updated_at: null, delivery_ack: {} },
  });
  await show();
  const onScene = subscribeDisplayState.mock.calls[0][1];
  act(() => onScene({ mode: 'blank', sync_id: 'one-1000', sequence: 1000, updated_at: update }));
  expect(state()).toBe('waiting');
  act(() => onScene({ mode: 'title', sync_id: 'mine', sequence: 1001, updated_at: update }));
  expect(state()).toBe('pending');
});

test('a status from the previous GM cannot survive an account switch', async () => {
  const view = await show();
  expect(state()).toBe('received');
  currentDisplayAccount.mockReturnValue('other-gm');
  apiClient.get.mockRejectedValueOnce({ response: { status: 404 } });
  await act(async () => { view.rerender(<PlayerDisplayDeliveryStatus campaignId="one" />); });
  expect(state()).toBe('error');
  expect(screen.queryByText(/virtual table/i)).toBeNull();
});
