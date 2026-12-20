import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import PlayerDisplayPage from './PlayerDisplayPage';
import apiClient from '@/lib/apiClient';
import { loadDisplayState } from '@/lib/liveDisplayBus';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));
jest.mock('@/lib/liveDisplayBus', () => ({
  isOfflineResponse: () => false,
  currentDisplayAccount: () => 'synthetic-account',
  loadDisplayState: jest.fn(),
  subscribeDisplayState: () => () => {},
  subscribeRemoteDisplayState: () => () => {},
}));
jest.mock('@/data/campaignCharacterBridge', () => ({
  normalizeCampaignCharacter: value => value,
}));
jest.mock('@/components/gm/GroupCheckDisplay', () => () => null);

function renderTable(mapUrl, tokens = [
  { id: 'goblin', name: 'Goblin', x: 50, y: 50 },
], linkTarget = 'virtual-table', broadcastTarget = 'virtual-table') {
  loadDisplayState.mockReturnValue({
    mode: 'combat',
    payload: { display_target: broadcastTarget, map_url: mapUrl, tokens },
  });
  return render(
    <MemoryRouter initialEntries={[`/campaign/example/player-display?target=${linkTarget}`]}>
      <Routes>
        <Route path="/campaign/:campaignId/player-display" element={<PlayerDisplayPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('visible map token alignment', () => {
  beforeEach(() => {
    apiClient.get.mockReset();
    apiClient.get.mockResolvedValue({ data: { id: 'example', party: [] } });
  });

  afterEach(() => jest.restoreAllMocks());

  test('each physical device keeps its requested TV/table layout', () => {
    const tv = renderTable('', undefined, 'standing-tv', 'virtual-table');
    expect(screen.getByTestId('player-display-page')).toHaveAttribute('data-display-target', 'standing-tv');
    expect(screen.getByTestId('standing-tv-combat-hud')).toBeInTheDocument();
    tv.unmount();
    renderTable('', undefined, 'virtual-table', 'standing-tv');
    expect(screen.getByTestId('player-display-page')).toHaveAttribute('data-display-target', 'virtual-table');
    expect(screen.getByTestId('virtual-table-combat-hud')).toBeInTheDocument();
  });

  test('a mapless encounter still renders without an image-size crash', () => {
    renderTable('');
    expect(screen.getByTestId('virtual-table-combat-hud')).toBeInTheDocument();
    expect(screen.getByText('Battle map waiting')).toBeInTheDocument();
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  test('a scene image can be retried without losing its public caption', async () => {
    loadDisplayState.mockReturnValue({
      mode: 'image',
      payload: { image_url: '/fixture-scene.png', title: 'Harbour', caption: 'At low tide' },
    });
    render(<MemoryRouter initialEntries={['/campaign/example/player-display']}>
      <Routes><Route path="/campaign/:campaignId/player-display" element={<PlayerDisplayPage />} /></Routes>
    </MemoryRouter>);
    fireEvent.error(await screen.findByRole('img', { name: 'Harbour' }));
    expect(screen.getByText('Scene image unavailable')).toBeVisible();
    expect(screen.getByText('At low tide')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Retry image' }));
    expect(screen.getByRole('img', { name: 'Harbour' })).toHaveAttribute('src', '/fixture-scene.png');
  });

  test('a failed map can be retried and tokens wait for its dimensions', () => {
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 960, bottom: 540, width: 960, height: 540,
    });
    renderTable('/fixture-map.png');
    const map = () => screen.getByRole('img', { name: 'Battle map' });
    fireEvent.error(map());
    expect(screen.getByRole('status', { name: 'Artwork' })).toHaveTextContent('Battle map unavailable');
    expect(screen.queryByTestId('combat-map-token-overlay')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry image' }));
    expect(map()).toHaveAttribute('src', '/fixture-map.png');
    expect(screen.queryByTestId('combat-map-token-overlay')).toBeNull();
    Object.defineProperty(map(), 'naturalWidth', { value: 960 });
    Object.defineProperty(map(), 'naturalHeight', { value: 540 });
    fireEvent.load(map());
    expect(screen.getByTestId('combat-map-token-goblin')).toBeVisible();
  });

  test('hidden enemies are absent from the player map, roster and token shelf', () => {
    renderTable('', [
      { id: 'hidden-map', name: 'Secret Beholder', x: 40, y: 40, hidden: true },
      { id: 'hidden-shelf', name: 'Secret Dragon', is_hidden: true },
      { id: 'invisible', name: 'Invisible Golem', player_visible: false, x: 10, y: 20 },
      { id: 'revealed', name: 'Friendly Goblin', x: 25, y: 50 },
    ]);
    expect(screen.queryByText('Secret Beholder')).not.toBeInTheDocument();
    expect(screen.queryByText('Secret Dragon')).not.toBeInTheDocument();
    expect(screen.queryByText('Invisible Golem')).not.toBeInTheDocument();
    expect(screen.queryByTestId('combat-map-token-hidden-map')).not.toBeInTheDocument();
    expect(screen.getByText('Friendly Goblin')).toBeInTheDocument();
  });

  test('0,0 is a real map location; only missing coordinates go to the shelf', () => {
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 1280, bottom: 720,
      width: 1280, height: 720, toJSON: () => ({}),
    });
    renderTable('https://example.test/battle-map.png', [
      { id: 'edge', name: 'Edge Scout', x: 0, y: 0 },
      { id: 'far-edge', name: 'Far Scout', x: 100, y: 100 },
      { id: 'waiting', name: 'Waiting Scout' },
    ]);
    const image = screen.getByRole('img', { name: 'Battle map' });
    Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 1280 });
    Object.defineProperty(image, 'naturalHeight', { configurable: true, value: 720 });
    fireEvent.load(image);
    expect(screen.getByTestId('combat-map-token-edge')).toHaveStyle({
      left: '0%', top: '0%', transform: 'translate(0%, 0%)',
    });
    expect(screen.getByTestId('combat-map-token-far-edge')).toHaveStyle({
      left: '100%', top: '100%', transform: 'translate(-100%, -100%)',
    });
    expect(screen.queryByTestId('combat-map-token-waiting')).not.toBeInTheDocument();
    expect(screen.getAllByText('Waiting Scout').length).toBeGreaterThan(0);
  });

  test('token overlay matches the actual contained portrait-map rectangle', () => {
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 1280, bottom: 720,
      width: 1280, height: 720, toJSON: () => ({}),
    });
    renderTable('https://example.test/portrait-map.png');
    const image = screen.getByRole('img', { name: 'Battle map' });
    Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 800 });
    Object.defineProperty(image, 'naturalHeight', { configurable: true, value: 1200 });
    fireEvent.load(image);

    const overlay = screen.getByTestId('combat-map-token-overlay');
    expect(overlay).toHaveStyle({ left: '400px', top: '0px', width: '480px', height: '720px' });
    expect(overlay).toContainElement(screen.getByText('G'));
  });
});

describe('generic battlefield on the player display', () => {
  beforeEach(() => {
    apiClient.get.mockReset();
    apiClient.get.mockResolvedValue({ data: { id: 'example', party: [] } });
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 960, bottom: 540, width: 960, height: 540,
    });
  });
  afterEach(() => jest.restoreAllMocks());

  function renderBattlefield(payload) {
    loadDisplayState.mockReturnValue({ mode: 'combat', payload: { display_target: 'standing-tv', ...payload } });
    return render(
      <MemoryRouter initialEntries={['/campaign/example/player-display?target=standing-tv']}>
        <Routes><Route path="/campaign/:campaignId/player-display" element={<PlayerDisplayPage />} /></Routes>
      </MemoryRouter>,
    );
  }

  test('draws the GM\'s terrain and puts heroes and creatures on it', () => {
    renderBattlefield({
      map_url: '', terrain_type: 'grass', grid_cols: 30, grid_rows: 20,
      party: [{ id: 'p1', name: 'Rina', x: 25, y: 52.5 }],
      tokens: [{ id: 'e1', name: 'Skeleton', type: 'enemy', x: 61.67, y: 47.5 }],
    });
    const backdrop = screen.getByTestId('combat-terrain-backdrop');
    expect(backdrop).toHaveAttribute('data-terrain', 'grass');
    // 30x20 squares fit 960x540 at 810x540, centred.
    expect(backdrop.style.width).toBe('810px');
    expect(backdrop.style.left).toBe('75px');
    expect(screen.queryByText('Battle map waiting')).not.toBeInTheDocument();
    expect(screen.getByTestId('combat-map-token-player-p1').style.left).toBe('25%');
    expect(screen.getByTestId('combat-map-token-e1').style.left).toBe('61.67%');
  });

  test('an unknown terrain value is ignored rather than drawn', () => {
    renderBattlefield({ map_url: '', terrain_type: 'url(https://example.com/x.png)', tokens: [] });
    expect(screen.queryByTestId('combat-terrain-backdrop')).not.toBeInTheDocument();
    expect(screen.getByText('Battle map waiting')).toBeInTheDocument();
  });

  test('draws a map painted square by square, sized by its own squares', () => {
    renderBattlefield({
      map_url: '', grid_cols: 30, grid_rows: 20,
      terrain_grid: [
        ['grass', 'grass', 'water', 'water'],
        ['void', 'stone', 'mystery', 'stone'],
      ],
      tokens: [
        { id: 'e1', name: 'Skeleton', type: 'enemy', x: 50, y: 50 },
        { id: 'e2', name: 'Bandit captain', type: 'enemy', x: 20, y: 20 },
      ],
    });
    // Two letters, so "Bandit" and "Bandit captain" are not both "B".
    expect(screen.getByTestId('combat-map-token-e2')).toHaveTextContent('BC');
    expect(screen.getByTestId('combat-map-token-e1')).toHaveTextContent('S');
    const painted = screen.getByTestId('combat-painted-terrain');
    expect(painted).toHaveAttribute('viewBox', '0 0 4 2');
    // 4x2 squares fit 960x540 at 960x480, centred.
    expect(painted.style.width).toBe('960px');
    expect(painted.style.top).toBe('30px');
    const floors = [...painted.querySelectorAll('rect[data-terrain]')].map(rect => [
      rect.getAttribute('data-terrain'), rect.getAttribute('width'),
    ]);
    expect(floors).toEqual([
      ['grass', '2'], ['water', '2'],
      ['void', '1'], ['stone', '1'], ['empty', '1'], ['stone', '1'],
    ]);
    expect(screen.queryByTestId('combat-terrain-backdrop')).not.toBeInTheDocument();
    expect(screen.queryByText('Battle map waiting')).not.toBeInTheDocument();
    expect(screen.getByTestId('combat-map-token-e1').style.left).toBe('50%');
  });

  test('a picture wins over painted squares', () => {
    renderBattlefield({ map_url: 'https://example.com/map.png', terrain_grid: [['grass']], tokens: [] });
    expect(screen.queryByTestId('combat-painted-terrain')).not.toBeInTheDocument();
  });
});
