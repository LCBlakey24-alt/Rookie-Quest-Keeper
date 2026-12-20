import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import PlayerDisplayPage from './PlayerDisplayPage';
import apiClient from '@/lib/apiClient';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));
jest.mock('@/lib/liveDisplayBus', () => ({
  isOfflineResponse: response => response?.rqkOffline === true,
  currentDisplayAccount: () => 'synthetic-account',
  loadDisplayState: () => ({ mode: 'blank', payload: {} }),
  subscribeDisplayState: () => () => {},
  subscribeRemoteDisplayState: () => () => {},
}));
jest.mock('@/data/campaignCharacterBridge', () => ({
  normalizeCampaignCharacter: value => value,
}));
jest.mock('@/components/gm/GroupCheckDisplay', () => () => null);

const roster = (...party) => ({ data: { id: 'example', party } });
const arin = { id: 'arin', character_name: 'Arin', character_class: 'Ranger', level: 4 };
const flush = async (ms = 0) => act(async () => { jest.advanceTimersByTime(ms); });

function showDisplay() {
  return render(
    <MemoryRouter initialEntries={['/campaign/example/player-display']}>
      <Routes>
        <Route path="/campaign/:campaignId/player-display" element={<PlayerDisplayPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('player display party polling', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    apiClient.get.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('members read the scoped public directory with no invented statistics or private fields', async () => {
    apiClient.get.mockResolvedValue(roster(
      { ...arin, hp: 9, maxHp: 10, ac: 20, notes: 'private fixture', portrait_url: '/private-portrait' },
      { id: 'b', name: 'Bryn' },
    ));
    showDisplay();
    await flush();
    expect(apiClient.get).toHaveBeenCalledWith('/player/campaign/example', {
      rqkExpectedAuthScope: 'user:synthetic-account',
    });
    const sidebar = screen.getByTestId('standing-tv-party-sidebar');
    expect(sidebar).toHaveTextContent('Arin');
    expect(sidebar).toHaveTextContent('Lv 4');
    expect(sidebar).toHaveTextContent('Ranger');
    expect(sidebar).toHaveTextContent('Bryn');
    expect(sidebar).not.toHaveTextContent(/private fixture|HP|AC|INIT|Lv 1|0\/0|9\/10/);
    expect(sidebar.querySelector('img')).toBeNull();
  });

  test.each([401, 403, 404])('a %s drops the directory even if the next poll is offline', async status => {
    apiClient.get.mockResolvedValueOnce(roster(arin))
      .mockRejectedValueOnce({ response: { status } })
      .mockResolvedValue({ ...roster(arin), rqkOffline: true });
    showDisplay();
    await flush();
    expect(screen.getByText('Arin')).toBeVisible();
    await flush(15000);
    expect(screen.queryByText('Arin')).toBeNull();
    await flush(15000);
    expect(screen.queryByText('Arin')).toBeNull();
    expect(screen.getByRole('status')).not.toHaveTextContent('last-known roster');
  });

  test.each([
    { data: { id: 'other', party: [{ id: 'a', name: 'Other' }] } },
    { data: { id: 'example', party: null } },
    roster({ name: { invalid: true } }),
    { ...roster(), rqkOffline: true },
  ])('bad data or an offline reply cannot replace a valid roster %#', async response => {
    apiClient.get.mockResolvedValueOnce(roster(arin))
      .mockResolvedValueOnce(response).mockResolvedValueOnce(roster());
    showDisplay();
    await flush();
    await flush(15000);
    expect(screen.getByText('Arin')).toBeVisible();
    expect(screen.queryByText('Other')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('last-known roster');
    await flush(15000);
    expect(screen.queryByText('Arin')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  test('a failed refresh leaves last-known players visible and marks sync unavailable', async () => {
    apiClient.get
      .mockResolvedValueOnce(roster(arin))
      .mockRejectedValueOnce(new Error('network offline'));
    const view = showDisplay();
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText('Arin')).toBeInTheDocument();

    await act(async () => {
      jest.advanceTimersByTime(15000);
      await Promise.resolve();
    });
    expect(screen.getByText('Arin')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Party sync unavailable · last-known roster shown');
    view.unmount();
  });

  test('a slow successful response cannot refill a directory cleared by a newer refusal', async () => {
    let finish;
    apiClient.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockRejectedValueOnce({ response: { status: 403 } });
    showDisplay();
    await flush(15000);
    await act(async () => { finish(roster(arin)); });
    expect(screen.queryByText('Arin')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Party sync unavailable');
  });

  test('a late old response cannot overwrite a newer party refresh', async () => {
    let finishOldRequest;
    apiClient.get
      .mockImplementationOnce(() => new Promise(resolve => { finishOldRequest = resolve; }))
      .mockResolvedValueOnce(roster({ id: 'current', name: 'Current Hero' }));
    const view = showDisplay();

    await act(async () => {
      jest.advanceTimersByTime(15000);
      await Promise.resolve();
    });
    expect(screen.getByText('Current Hero')).toBeInTheDocument();

    await act(async () => {
      finishOldRequest(roster({ id: 'old', name: 'Old Hero' }));
      await Promise.resolve();
    });
    expect(screen.getByText('Current Hero')).toBeInTheDocument();
    expect(screen.queryByText('Old Hero')).not.toBeInTheDocument();
    view.unmount();
  });
});
