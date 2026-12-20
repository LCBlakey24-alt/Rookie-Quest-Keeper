import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, render, screen } from '@testing-library/react';
import apiClient from '@/lib/apiClient';
import PlayerDisplayPage from './PlayerDisplayPage';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }));

test('the TV link reads the public display by code, with no sign-in', async () => {
  apiClient.post.mockResolvedValue({ data: {
    campaign_name: 'Synthetic One',
    state: { campaign_id: 'camp', mode: 'title', updated_at: '2026-11-18T20:00:00Z', payload: { title: 'The Gilded Anchor' } },
    party: [{ id: 'p1', name: 'Synthetic Ranger', character_class: 'Ranger', level: 3 }],
  } });
  render(<MemoryRouter><PlayerDisplayPage tvCode="ABCD2345" /></MemoryRouter>);
  expect(await screen.findByText('The Gilded Anchor')).toBeInTheDocument();
  expect(apiClient.post).toHaveBeenCalledWith('/tv/display-state', { code: 'ABCD2345' });
  expect(apiClient.get).not.toHaveBeenCalled();
  const roster = screen.getByTestId('standing-tv-party-sidebar');
  expect(roster).toHaveTextContent('Synthetic Ranger');
  expect(roster).toHaveTextContent('Lv 3');
  expect(roster).not.toHaveTextContent(/HP|AC|INIT|0\/0/);
});

test('a code that is no longer active shows a clear notice', async () => {
  apiClient.post.mockRejectedValue({ response: { status: 404 } });
  render(<MemoryRouter><PlayerDisplayPage tvCode="OLDCODE2" /></MemoryRouter>);
  expect(await screen.findByText('This TV code is not active')).toBeInTheDocument();
});

test('a slow older reply never replaces a newer scene', async () => {
  jest.useFakeTimers();
  try {
    const replies = [];
    apiClient.post.mockImplementation(() => new Promise((resolve) => replies.push(resolve)));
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
  apiClient.post.mockResolvedValue({ data: { state: { campaign_id: 'camp', mode: 'blank', payload: {} }, party: [] } });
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
    apiClient.post.mockImplementation(async () => ({ data: { state: {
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

describe('versioned TV screen confirmations', () => {
  const scene = (title = 'Synthetic scene', version = '2026-11-18T20:00:00.000001Z') => ({
    data: {
      state: { campaign_id: 'camp', mode: 'title', sequence: 4, sync_id: 'same', updated_at: version, payload: { title } },
      party: [],
    },
  });
  const receipts = () => apiClient.post.mock.calls.filter(([url]) => url.endsWith('/ack'));
  const tick = ms => act(async () => { jest.advanceTimersByTime(ms); });
  const show = async () => {
    await act(async () => {
      render(<MemoryRouter initialEntries={['/tv?target=virtual-table#ABCD2345']}><PlayerDisplayPage tvCode="ABCD2345" /></MemoryRouter>);
    });
  };
  const dismiss = () => act(async () => { screen.getByRole('button', { name: 'Not now' }).click(); });

  beforeEach(() => {
    jest.useFakeTimers();
    apiClient.post.mockReset();
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('the fullscreen prompt and hidden tabs cannot confirm the scene', async () => {
    let current = scene();
    const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    apiClient.post.mockImplementation(async url => url.endsWith('/ack') ? { data: {} } : current);
    await show();
    await tick(11000);
    expect(receipts()).toHaveLength(0);
    await dismiss();
    await tick(100);
    expect(receipts()).toEqual([['/tv/display-state/ack', {
      code: 'ABCD2345', sync_id: 'same', updated_at: current.data.state.updated_at, display_target: 'virtual-table',
    }]]);
    await tick(3000);
    expect(receipts()).toHaveLength(1);
    visibility.mockReturnValue('hidden');
    await tick(12000);
    expect(receipts()).toHaveLength(1);
    visibility.mockReturnValue('visible');
    current = scene('Next result', '2026-11-18T20:00:00.000002Z');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await tick(200);
    expect(screen.getByText('Next result')).toBeVisible();
    expect(receipts().at(-1)[1].updated_at).toBe(current.data.state.updated_at);
    await tick(10500);
    expect(receipts()).toHaveLength(3);
  });

  test('a slow connection can still render a reply while a newer poll is pending', async () => {
    const requests = [];
    apiClient.post.mockImplementation(() => new Promise(resolve => requests.push(resolve)));
    await show();
    await tick(7800);
    expect(requests).toHaveLength(2);
    await act(async () => { requests[0](scene()); });
    expect(screen.getByText('Synthetic scene')).toBeVisible();
    await act(async () => { requests[1](scene('Latest', '2026-11-18T20:01:00Z')); });
    expect(screen.getByText('Latest')).toBeVisible();
  });

  test('invalid, cached or cross-campaign replies cannot masquerade as a successful refresh', async () => {
    let response = scene();
    apiClient.post.mockImplementation(async url => url.endsWith('/ack') ? { data: {} } : response);
    await show();
    await dismiss();
    await tick(200);
    const other = scene('Wrong campaign');
    other.data.state.campaign_id = 'different';
    for (response of [{ data: {} }, other, { ...scene('Offline'), rqkOffline: true }, scene('Old', '2026-11-17T00:00:00Z')]) {
      await tick(2600);
      expect(screen.getByText('Synthetic scene')).toBeVisible();
      expect(screen.getByText(/Not synced/)).toBeInTheDocument();
    }
    expect(receipts()).toHaveLength(1);
  });

  test('access refusal hides the prompt, clears content and stops all requests, even with a read outstanding', async () => {
    let finish;
    apiClient.post.mockResolvedValueOnce(scene())
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockRejectedValueOnce({ response: { status: 403 } });
    await show();
    await tick(5200);
    expect(screen.queryByTestId('present-fullscreen')).toBeNull();
    expect(screen.getByTestId('player-display-access')).toBeVisible();
    await act(async () => finish(scene('Late')));
    await tick(15000);
    expect(screen.queryByText('Late')).toBeNull();
    expect(screen.queryByText('Synthetic scene')).toBeNull();
    expect(apiClient.post).toHaveBeenCalledTimes(3);
  });

  test('changing codes never leaves the previous campaign on the new screen', async () => {
    apiClient.post.mockResolvedValueOnce(scene()).mockImplementation(() => new Promise(() => {}));
    const view = render(<MemoryRouter><PlayerDisplayPage tvCode="ABCD2345" /></MemoryRouter>);
    await act(async () => {});
    expect(screen.getByText('Synthetic scene')).toBeVisible();
    view.rerender(<MemoryRouter><PlayerDisplayPage tvCode="WXYZ6789" /></MemoryRouter>);
    expect(screen.queryByText('Synthetic scene')).toBeNull();
  });
});
