import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, render, screen } from '@testing-library/react';
import apiClient from '@/lib/apiClient';
import PlayerDisplayPage from './PlayerDisplayPage';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }));

test('the TV link reads the public display by code, with no sign-in', async () => {
  apiClient.get.mockResolvedValue({ data: {
    campaign_name: 'Synthetic One',
    state: { campaign_id: 'camp', mode: 'title', updated_at: '2026-11-18T20:00:00Z', payload: { title: 'The Gilded Anchor' } },
    party: [{ id: 'p1', name: 'Synthetic Ranger', character_class: 'Ranger', level: 3 }],
  } });
  render(<MemoryRouter><PlayerDisplayPage tvCode="ABCD2345" /></MemoryRouter>);
  expect(await screen.findByText('The Gilded Anchor')).toBeInTheDocument();
  expect(apiClient.get).toHaveBeenCalledWith('/tv/ABCD2345/display-state');
  expect(apiClient.get).not.toHaveBeenCalledWith(expect.stringContaining('/campaigns/'));
});

test('a code that is no longer active shows a clear notice', async () => {
  apiClient.get.mockRejectedValue({ response: { status: 404 } });
  render(<MemoryRouter><PlayerDisplayPage tvCode="OLDCODE2" /></MemoryRouter>);
  expect(await screen.findByText('This TV code is not active')).toBeInTheDocument();
});

test('a slow older reply never replaces a newer scene', async () => {
  jest.useFakeTimers();
  try {
    const replies = [];
    apiClient.get.mockImplementation(() => new Promise((resolve) => replies.push(resolve)));
    const scene = (title, sequence) => ({ data: { state: { campaign_id: 'camp', mode: 'title', sequence, updated_at: '2026-11-19T10:00:00Z', payload: { title } }, party: [] } });
    render(<MemoryRouter><PlayerDisplayPage tvCode="ABCD2345" /></MemoryRouter>);
    await act(async () => { jest.advanceTimersByTime(2600); });
    expect(replies).toHaveLength(2);
    await act(async () => { replies[1](scene('New scene', 2)); });
    expect(screen.getByText('New scene')).toBeInTheDocument();
    await act(async () => { replies[0](scene('Old scene', 1)); });
    expect(screen.getByText('New scene')).toBeInTheDocument();
    expect(screen.queryByText('Old scene')).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

test('the TV window offers one big fullscreen button, and Not now hides it', async () => {
  apiClient.get.mockResolvedValue({ data: { state: { campaign_id: 'camp', mode: 'blank', payload: {} }, party: [] } });
  document.documentElement.requestFullscreen = jest.fn(() => Promise.resolve());
  render(<MemoryRouter><PlayerDisplayPage tvCode="ABCD2345" /></MemoryRouter>);
  const go = await screen.findByTestId('present-fullscreen');
  await act(async () => { go.click(); });
  expect(document.documentElement.requestFullscreen).toHaveBeenCalled();
  await act(async () => { screen.getByRole('button', { name: 'Not now' }).click(); });
  expect(screen.queryByTestId('present-fullscreen')).toBeNull();
});

describe('battle introduction and repeated display updates', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });
  async function present(start, mode = 'combat') {
    let sequence = 0;
    apiClient.get.mockImplementation(async () => ({ data: { state: {
      campaign_id: 'camp', mode, updated_at: new Date().toISOString(), sequence: ++sequence,
      payload: { battle_started_at: start, terrain_type: 'grass', round: sequence, tokens: [] },
    } } }));
    await act(async () => { render(<MemoryRouter><PlayerDisplayPage tvCode="ABCD2345" /></MemoryRouter>); });
  }

  test('phone rolls and turn updates leave the map mounted and the original countdown running', async () => {
    await present(Date.now());
    const map = screen.getByTestId('standing-tv-combat-hud');
    const warning = screen.getByTestId('battle-start-announcement');
    await act(async () => { jest.advanceTimersByTime(2700); });
    expect(screen.getByTestId('standing-tv-combat-hud')).toBe(map);
    expect(screen.getByTestId('battle-start-announcement')).toBe(warning);
    await act(async () => { jest.advanceTimersByTime(2501); });
    expect(screen.queryByTestId('battle-start-announcement')).toBeNull();
    expect(screen.getByTestId('standing-tv-combat-hud')).toBe(map);
  });

  test('a future clock cannot cover the map for more than one introduction', async () => {
    await present(Date.now() + 86400000);
    await act(async () => { jest.advanceTimersByTime(5300); });
    expect(screen.queryByTestId('battle-start-announcement')).toBeNull();
  });

  test('an old battle goes straight to the map', async () => {
    await present(Date.now() - 10000);
    expect(screen.queryByTestId('battle-start-announcement')).toBeNull();
    expect(screen.getByTestId('standing-tv-combat-hud')).toBeInTheDocument();
  });

  test('an explicit GM warning stays on screen until the GM changes scenes', async () => {
    await present(0, 'battle-start');
    await act(async () => { jest.advanceTimersByTime(8000); });
    expect(screen.getByTestId('battle-start-announcement')).toHaveTextContent('ROLL INITIATIVE');
  });
});
