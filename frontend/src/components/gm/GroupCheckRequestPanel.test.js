import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import GroupCheckRequestPanel from './GroupCheckRequestPanel';
import { publishCampaignDisplayState } from '@/lib/liveDisplayBus';

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/liveDisplayBus', () => ({
  createDisplayState: (kind, payload) => ({ kind, payload }),
  publishCampaignDisplayState: jest.fn(),
}));

const players = [{ id: 'a', name: 'Ada' }, { id: 'b', name: 'Bram' }];

describe('GroupCheckRequestPanel', () => {
  beforeEach(() => publishCampaignDisplayState.mockClear());

  test('checks are compact toggle chips and the chosen one is summarised with its ability', () => {
    render(<GroupCheckRequestPanel campaignId="c1" players={players} />);
    const chips = within(screen.getByRole('group', { name: 'Check' })).getAllByRole('button');
    expect(chips).toHaveLength(12);
    expect(screen.getByRole('button', { name: 'Persuasion' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Stealth' }));
    expect(screen.getByRole('button', { name: 'Stealth' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Persuasion' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('group-check-selection')).toHaveTextContent('Stealth (Dexterity) · DC 15');
  });

  test('sends the chosen check, ability and DC to the display', () => {
    render(<GroupCheckRequestPanel campaignId="c1" players={players} />);
    fireEvent.click(screen.getByRole('button', { name: 'Arcana' }));
    fireEvent.change(screen.getByTestId('group-check-dc-input'), { target: { value: '12' } });
    fireEvent.click(screen.getByTestId('send-group-check-request'));
    const [campaignId, state] = publishCampaignDisplayState.mock.calls[0];
    expect(campaignId).toBe('c1');
    expect(state.payload).toMatchObject({ check_name: 'Arcana', ability: 'Intelligence', dc: 12 });
    expect(state.payload.party.map(p => p.name)).toEqual(['Ada', 'Bram']);
  });

  test('sends character identities without sharing player or owner details', () => {
    render(<GroupCheckRequestPanel campaignId="c1" players={[
      { id: 'row', character_id: 'hero', name: 'Lantern', player_name: 'private-fixture', owner_name: 'private-fixture' },
      { id: 'row2', characterId: 'other', characterName: 'Lantern', display_name: 'private-fixture' },
      { user_id: 'private-fixture', player_id: 'private-fixture', player_name: 'private-fixture' },
      { id: 'masked', gm_only: true },
    ]} />);
    fireEvent.click(screen.getByTestId('send-group-check-request'));
    const { party } = publishCampaignDisplayState.mock.calls[0][1].payload;
    expect(JSON.stringify(party)).not.toContain('private-fixture');
    expect(party.map(({ id, name }) => ({ id, name }))).toEqual([
      { id: 'hero', name: 'Lantern' }, { id: 'other', name: 'Lantern' },
    ]);
  });

  test('the summary only shows a DC that will actually be sent', () => {
    render(<GroupCheckRequestPanel campaignId="c1" players={players} />);
    const dcInput = screen.getByTestId('group-check-dc-input');
    for (const value of ['0', 'abc', '']) {
      fireEvent.change(dcInput, { target: { value } });
      expect(screen.getByTestId('group-check-selection')).toHaveTextContent(/^Persuasion \(Charisma\)$/);
    }
    fireEvent.click(screen.getByTestId('send-group-check-request'));
    expect(publishCampaignDisplayState.mock.calls[0][1].payload.dc).toBeNull();
  });

  test('selected-players mode only queues the heroes picked', () => {
    render(<GroupCheckRequestPanel campaignId="c1" players={players} />);
    fireEvent.change(screen.getByTestId('group-check-target-mode'), { target: { value: 'selected' } });
    fireEvent.click(within(screen.getByTestId('group-check-player-selector')).getByRole('button', { name: 'Bram' }));
    fireEvent.click(screen.getByTestId('send-group-check-request'));
    expect(publishCampaignDisplayState.mock.calls[0][1].payload.party.map(p => p.name)).toEqual(['Bram']);
  });
});
