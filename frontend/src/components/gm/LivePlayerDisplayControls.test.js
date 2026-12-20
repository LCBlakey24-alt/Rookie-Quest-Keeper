import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import LivePlayerDisplayControls from './LivePlayerDisplayControls';
import apiClient from '@/lib/apiClient';
import { createDisplayState } from '@/lib/liveDisplayBus';
import { publishCampaignDisplayStateWithStatus } from '@/lib/liveDisplayPublishStatus';
import { toast } from 'sonner';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));

jest.mock('@/lib/liveDisplayBus', () => ({
  createDisplayState: jest.fn((mode, payload) => ({ mode, payload })),
  loadDisplayState: jest.fn(() => ({ mode: 'blank', payload: {} })),
}));

jest.mock('@/lib/liveDisplayPublishStatus', () => ({
  publishCampaignDisplayStateWithStatus: jest.fn(),
}));

jest.mock('sonner', () => ({
  toast: {
    success: jest.fn(),
    warning: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  },
}));

describe('LivePlayerDisplayControls reliability', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    createDisplayState.mockImplementation((mode, payload) => ({ mode, payload }));
    apiClient.get.mockResolvedValue({ data: [] });
    publishCampaignDisplayStateWithStatus.mockImplementation(async (_campaignId, state) => ({ state, remoteSynced: true }));
  });

  test('reveals share character data without the account alias from the character bridge', async () => {
    apiClient.get.mockImplementation(async url => ({
      data: url.endsWith('/players') ? [{ id: 'hero', name: 'Lantern', username: 'private-fixture' }]
        : url.endsWith('/npcs') ? [{ id: 'npc', name: 'Guide' }] : [],
    }));
    render(<LivePlayerDisplayControls campaignId="campaign-1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Screen Setup' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show Advanced' }));
    await screen.findByText('0 selected · Showing 1 of 1 NPCs');
    fireEvent.click(screen.getByRole('button', { name: /Send Scene Title/i }));
    await waitFor(() => expect(publishCampaignDisplayStateWithStatus).toHaveBeenCalled());
    const { party } = publishCampaignDisplayStateWithStatus.mock.calls[0][1].payload;
    expect(party).toMatchObject([{ id: 'hero', name: 'Lantern' }]);
    expect(JSON.stringify(party)).not.toContain('private-fixture');
  });

  test('Battle Starting sends a player-safe warning before the GM chooses the HUD', async () => {
    render(<LivePlayerDisplayControls campaignId="campaign-1" campaignName="Test Campaign" />);
    fireEvent.click(screen.getByRole('button', { name: 'Combat' }));
    fireEvent.click(screen.getAllByRole('button', { name: /Battle Starting!/i })[0]);
    await waitFor(() => expect(publishCampaignDisplayStateWithStatus).toHaveBeenCalledWith(
      'campaign-1',
      expect.objectContaining({ mode: 'battle-start', payload: expect.objectContaining({ title: 'Battle Starting' }) }),
    ));
    const call = publishCampaignDisplayStateWithStatus.mock.calls.find(([, state]) => state.mode === 'battle-start');
    expect(call[1].payload).not.toHaveProperty('tokens');
  });

  test('warns instead of reporting remote success when a reveal only synced locally', async () => {
    publishCampaignDisplayStateWithStatus.mockImplementation(async (_campaignId, state) => ({ state, remoteSynced: false }));

    render(<LivePlayerDisplayControls campaignId="campaign-1" campaignName="Test Campaign" />);
    fireEvent.click(screen.getByRole('button', { name: 'Screen Setup' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show Advanced' }));

    fireEvent.click(screen.getByRole('button', { name: /Send Scene Title/i }));

    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(
      'Updated locally — remote display not synced',
      expect.any(Object),
    ));
    expect(toast.success).not.toHaveBeenCalledWith('Sent to player display', expect.any(Object));
  });

  test('can search and reveal NPCs past the first 24 while retaining other selections', async () => {
    const savedNpcs = Array.from({ length: 30 }, (_, index) => ({
      id: `npc-${index + 1}`,
      name: `NPC ${String(index + 1).padStart(2, '0')}`,
      role: 'Hidden mastermind', location: 'Secret hideout',
      private_notes: 'Never send this to players',
      public_description: 'A visible villager',
    }));
    apiClient.get.mockImplementation((url) => Promise.resolve({
      data: url.endsWith('/npcs') ? savedNpcs : [],
    }));

    render(<LivePlayerDisplayControls campaignId="campaign-1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Screen Setup' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show Advanced' }));
    const search = screen.getByRole('searchbox', { name: 'Search NPCs to reveal' });
    await waitFor(() => expect(screen.getByText('0 selected · Showing 30 of 30 NPCs')).toBeInTheDocument());

    fireEvent.change(search, { target: { value: 'NPC 30' } });
    expect(screen.getByText('0 selected · Showing 1 of 30 NPCs')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Reveal NPC 30' }));
    fireEvent.change(search, { target: { value: 'NPC 01' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Reveal NPC 01' }));
    expect(screen.getByText('2 selected · Showing 1 of 30 NPCs')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: /Send NPC Grid/i })[0]);
    await waitFor(() => expect(publishCampaignDisplayStateWithStatus).toHaveBeenCalledWith(
      'campaign-1',
      expect.objectContaining({
        mode: 'npc-grid',
        payload: expect.objectContaining({
          npcs: expect.arrayContaining([
            expect.objectContaining({ id: 'npc-1' }),
            expect.objectContaining({ id: 'npc-30' }),
          ]),
        }),
      }),
    ));
    const reveal = publishCampaignDisplayStateWithStatus.mock.calls.find(([, state]) => state.mode === 'npc-grid');
    expect(reveal[1].payload.npcs).toHaveLength(2);
    expect(reveal[1].payload.npcs[0]).not.toHaveProperty('private_notes');
    expect(reveal[1].payload.npcs[0].description).toBe('A visible villager');
    expect(JSON.stringify(reveal[1].payload)).not.toMatch(/Hidden mastermind|Secret hideout/);
  });

  test('only public combatants can be selected, including after All and a turn change', async () => {
    const participants = [
      { id: 'secret-1', name: 'Secret Master', gm_only: true },
      { id: 'guard', name: 'Gate Guard', role: 'Secret traitor', creature_type: 'Secret identity', subtitle: 'Secret note' },
      { id: 'secret-2', name: 'Secret Spy', visibility: 'private' },
      { id: 'secret-3', name: 'Secret Merchant', player_visible: false },
      { id: 'secret-4', name: 'Secret Cat', hidden: 'true' },
      { id: 'secret-5', name: 'Secret Villain', hidden: true },
    ];
    apiClient.get.mockImplementation(async url => ({ data: url.endsWith('/combat-scenarios')
      ? [{ id: 'gate', name: 'At the gate', participants }] : [] }));
    render(<LivePlayerDisplayControls campaignId="campaign-1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Screen Setup' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show Advanced' }));
    const scenario = await screen.findByRole('option', { name: 'At the gate' });
    fireEvent.change(scenario.closest('select'), { target: { value: 'gate' } });
    const send = () => {
      fireEvent.click(screen.getByRole('button', { name: /Send Combat HUD/i }));
      return publishCampaignDisplayStateWithStatus.mock.calls.at(-1)[1].payload;
    };
    const initial = send();
    expect(initial.tokens.map(item => item.id)).toEqual(['guard']);
    expect(initial.active_id).toBe('guard');
    expect(JSON.stringify(initial)).not.toMatch(/secret/i);
    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    expect(send()).toMatchObject({ active_id: '', tokens: [] });
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(send().tokens.map(item => item.id)).toEqual(['guard']);
  });

  test('keeps unpositioned combatants off the map while preserving real zero coordinates', async () => {
    apiClient.get.mockImplementation(url => Promise.resolve({ data: url.endsWith('/combat-scenarios')
      ? [{ id: 'encounter-1', name: 'Forest Guardians', participants: [
        { id: 'c1', name: 'Waiting Owlbear', initiative: 9 },
        { id: 'c2', name: 'Corner Scout', initiative: 12, x: 0, y: 0 },
      ] }] : [],
    }));
    render(<LivePlayerDisplayControls campaignId="campaign-1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Screen Setup' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show Advanced' }));
    const scenario = await screen.findByRole('option', { name: 'Forest Guardians' });
    fireEvent.change(scenario.closest('select'), { target: { value: 'encounter-1' } });
    fireEvent.click(screen.getByRole('button', { name: /Send Combat HUD/i }));

    await waitFor(() => expect(publishCampaignDisplayStateWithStatus).toHaveBeenCalledWith(
      'campaign-1', expect.objectContaining({ mode: 'combat' }),
    ));
    const sent = publishCampaignDisplayStateWithStatus.mock.calls.find(([, state]) => state.mode === 'combat')[1];
    expect(sent.payload.tokens).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'c1', x: null, y: null }),
      expect.objectContaining({ id: 'c2', x: 0, y: 0 }),
    ]));
    fireEvent.click(screen.getByRole('button', { name: 'Combat' }));
    const active = screen.getByRole('combobox', { name: 'Active turn' });
    const lastTurn = () => publishCampaignDisplayStateWithStatus.mock.calls.at(-1)[1].payload.active_id;
    fireEvent.change(active, { target: { value: '' } });
    expect(lastTurn()).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Next Turn' }));
    expect(lastTurn()).toBe('c2');
    fireEvent.change(active, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Prev Turn' }));
    expect(lastTurn()).toBe('c1');
  });

  test('keeps last-known maps when a manual refresh cannot reload maps', async () => {
    let failMaps = false;
    apiClient.get.mockImplementation((url) => {
      if (url.endsWith('/maps')) {
        return failMaps ? Promise.reject(new Error('offline')) : Promise.resolve({ data: [{ id: 'map-1', name: 'Vault Map' }] });
      }
      return Promise.resolve({ data: [] });
    });

    render(<LivePlayerDisplayControls campaignId="campaign-1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Screen Setup' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show Advanced' }));

    expect(await screen.findByRole('option', { name: 'Vault Map' })).toBeInTheDocument();

    failMaps = true;
    fireEvent.click(screen.getByRole('button', { name: /Refresh Data/i }));

    expect(await screen.findByTestId('player-display-resource-warning')).toHaveTextContent('maps');
    expect(screen.getByRole('option', { name: 'Vault Map' })).toBeInTheDocument();
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(
      'Player display data only partly refreshed',
      expect.any(Object),
    ));
    expect(toast.success).not.toHaveBeenCalledWith('Player display data refreshed');
  });
});


test('focused display tabs keep unrelated command panels out of sight', () => {
  render(<LivePlayerDisplayControls campaignId="campaign-1" />);
  expect(screen.getByRole('button', { name: 'Locations' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByTestId('live-location-explorer')).toBeVisible();
  expect(screen.getByTestId('combat-display-commander')).not.toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Combat' }));
  expect(screen.getByTestId('combat-display-commander')).toBeVisible();
  expect(screen.getByTestId('live-location-explorer')).not.toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Quick Actions' }));
  expect(screen.getByRole('button', { name: 'Travel Montage' })).toBeVisible();
  expect(screen.getByTestId('combat-display-commander')).not.toBeVisible();
});


test('switching away to Combat preserves the chosen world location without refetching', async () => {
  let worldReads = 0;
  apiClient.get.mockImplementation(url => {
    if (url.endsWith('/world')) {
      worldReads += 1;
      return Promise.resolve({ data: { continents: [{ id: 'continent-a', name: 'Tiacarta', regions: [] }] } });
    }
    return Promise.resolve({ data: [] });
  });
  render(<LivePlayerDisplayControls campaignId="campaign-1" />);
  fireEvent.click(await screen.findByRole('button', { name: /World Builder/i }));
  fireEvent.click(screen.getByRole('button', { name: /Tiacarta/i }));
  expect(screen.getByRole('heading', { name: 'Tiacarta' })).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Combat' }));
  expect(screen.getByTestId('live-location-explorer')).not.toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Locations' }));
  expect(screen.getByRole('heading', { name: 'Tiacarta' })).toBeVisible();
  expect(worldReads).toBe(1);
});


test('opening the TV or table does not erase the current player display', () => {
  const open = jest.spyOn(window, 'open').mockImplementation(() => ({}));
  try {
    render(<LivePlayerDisplayControls campaignId="campaign-1" campaignName="Test Campaign" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open TV' }));
    expect(open).toHaveBeenCalledWith(
      // One reusable TV window, opened with the one-tap fullscreen prompt.
      '/campaign/campaign-1/player-display?target=standing-tv&present=1', 'rqk-player-display', expect.stringContaining('popup'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Table' }));
    expect(open).toHaveBeenCalledWith(
      '/campaign/campaign-1/player-display?target=virtual-table&present=1', 'rqk-player-display', expect.stringContaining('popup'),
    );
    expect(publishCampaignDisplayStateWithStatus).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalledWith('Display set for Standing TV');
  } finally {
    open.mockRestore();
  }
});
