import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import LiveNpcLookup from './LiveNpcLookup';
import apiClient from '@/lib/apiClient';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), put: jest.fn() },
}));
jest.mock('sonner', () => ({
  toast: { success: jest.fn(), warning: jest.fn(), error: jest.fn() },
}));

describe('Live NPC full card details', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    apiClient.get.mockImplementation(url => {
      if (url.endsWith('/npcs')) return Promise.resolve({ data: [{
        id: 'mira-1',
        name: 'Mira',
        role: 'Scout',
        description: 'The full description with information at the very end: ' + 'long '.repeat(60) + 'END OF DESCRIPTION',
        personality: 'Cautious but curious.',
        notes: 'GM ONLY: The hidden clue remains readable.',
      }] });
      if (url.endsWith('/locations')) return Promise.resolve({ data: [] });
      if (url.endsWith('/live-state')) return Promise.resolve({ data: { companion_npc_ids: [] } });
      throw new Error('Unexpected endpoint: ' + url);
    });
  });

  test('expanded NPC shows complete description, personality and GM notes without a capped inner scroller', async () => {
    render(<LiveNpcLookup campaignId="campaign-1" />);
    const item = await screen.findByTestId('roster-select-mira-1');
    fireEvent.click(item);
    expect(screen.getByTestId('live-npc-split-reference')).toBeInTheDocument();
    expect(screen.getByText(/END OF DESCRIPTION/)).toBeInTheDocument();
    expect(screen.getByText(/Cautious but curious/)).toBeInTheDocument();
    expect(screen.getByText(/The hidden clue remains readable/)).toBeInTheDocument();
    expect(screen.getByText('Description')).toBeInTheDocument();
    expect(screen.getByText('Personality')).toBeInTheDocument();
    expect(screen.getByText('GM notes')).toBeInTheDocument();
  });

  test('the finder opens an exact ID without reading or changing stale browser values', async () => {
    localStorage.setItem('gm.liveNpcFocus.campaign-1', 'other');
    localStorage.setItem('gm.liveNpcSearch.campaign-1', 'another name');
    render(<LiveNpcLookup campaignId="campaign-1" focus={{ id: 'mira-1' }} />);
    expect(await screen.findByText(/Cautious but curious/)).toBeInTheDocument();
    expect(localStorage.getItem('gm.liveNpcFocus.campaign-1')).toBe('other');
    expect(apiClient.put).not.toHaveBeenCalled();
  });
});
