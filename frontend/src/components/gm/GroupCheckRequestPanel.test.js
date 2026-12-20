import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import GroupCheckRequestPanel from './GroupCheckRequestPanel';
import { toast } from 'sonner';
import { publishCampaignDisplayStateWithStatus as save } from '@/lib/liveDisplayPublishStatus';

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() } }));
jest.mock('@/lib/liveDisplayPublishStatus', () => ({ publishCampaignDisplayStateWithStatus: jest.fn() }));

const players = [{ id: 'a', name: 'Ada' }, { id: 'b', name: 'Bram' }];

describe('GroupCheckRequestPanel', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    save.mockResolvedValue({ remoteSynced: true });
  });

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

  test('sends the chosen check, ability and DC to the display', async () => {
    render(<GroupCheckRequestPanel campaignId="c1" players={players} />);
    fireEvent.click(screen.getByRole('button', { name: 'Arcana' }));
    fireEvent.change(screen.getByTestId('group-check-dc-input'), { target: { value: '12' } });
    await act(async () => { fireEvent.click(screen.getByTestId('send-group-check-request')); });
    const [campaignId, state] = save.mock.calls[0];
    expect(campaignId).toBe('c1');
    expect(state.payload).toMatchObject({ check_name: 'Arcana', ability: 'Intelligence', dc: 12 });
    expect(state.payload.party.map(p => p.name)).toEqual(['Ada', 'Bram']);
  });

  test('sends character identities without sharing player or owner details', async () => {
    render(<GroupCheckRequestPanel campaignId="c1" players={[
      { id: 'row', character_id: 'hero', name: 'Lantern', player_name: 'private-fixture', owner_name: 'private-fixture' },
      { id: 'row2', characterId: 'other', characterName: 'Lantern', display_name: 'private-fixture' },
      { user_id: 'private-fixture', player_id: 'private-fixture', player_name: 'private-fixture' },
      { id: 'masked', gm_only: true },
    ]} />);
    await act(async () => { fireEvent.click(screen.getByTestId('send-group-check-request')); });
    const { party } = save.mock.calls[0][1].payload;
    expect(JSON.stringify(party)).not.toContain('private-fixture');
    expect(party.map(({ id, name }) => ({ id, name }))).toEqual([
      { id: 'hero', name: 'Lantern' }, { id: 'other', name: 'Lantern' },
    ]);
  });

  test('the summary only shows a DC that will actually be sent', async () => {
    render(<GroupCheckRequestPanel campaignId="c1" players={players} />);
    const dcInput = screen.getByTestId('group-check-dc-input');
    for (const value of ['0', 'abc', '']) {
      fireEvent.change(dcInput, { target: { value } });
      expect(screen.getByTestId('group-check-selection')).toHaveTextContent(/^Persuasion \(Charisma\)$/);
    }
    await act(async () => { fireEvent.click(screen.getByTestId('send-group-check-request')); });
    expect(save.mock.calls[0][1].payload.dc).toBeNull();
  });

  test('selected-players mode only requests rolls from the heroes picked', async () => {
    render(<GroupCheckRequestPanel campaignId="c1" players={players} />);
    fireEvent.change(screen.getByTestId('group-check-target-mode'), { target: { value: 'selected' } });
    fireEvent.click(within(screen.getByTestId('group-check-player-selector')).getByRole('button', { name: 'Bram' }));
    await act(async () => { fireEvent.click(screen.getByTestId('send-group-check-request')); });
    expect(save.mock.calls[0][1].payload.party.map(p => p.name)).toEqual(['Bram']);
  });

  test('waits for confirmation, ignores a double click and does not claim receipt', async () => {
    let finish;
    save.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    render(<GroupCheckRequestPanel campaignId="c1" players={players} />);
    const request = screen.getByTestId('send-group-check-request');
    fireEvent.click(request);
    fireEvent.click(request);
    expect(request).toBeDisabled();
    expect(request).toHaveTextContent('Sending');
    expect(save).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
    await act(async () => { finish({ remoteSynced: true }); });
    expect(toast.success).toHaveBeenCalledWith('Persuasion check saved to Player Display', {
      description: '2 characters · DC 15',
    });
    expect(request).toBeEnabled();
  });

  test('a failed display update keeps the chosen characters and DC for a manual retry', async () => {
    save.mockResolvedValueOnce({ remoteSynced: false });
    render(<GroupCheckRequestPanel campaignId="c1" players={players} />);
    fireEvent.change(screen.getByTestId('group-check-target-mode'), { target: { value: 'selected' } });
    const request = screen.getByTestId('send-group-check-request');
    expect(request).toBeDisabled();
    const ada = screen.getByRole('button', { name: 'Ada' });
    fireEvent.click(ada);
    fireEvent.change(screen.getByTestId('group-check-dc-input'), { target: { value: '17' } });
    await act(async () => { fireEvent.click(request); });
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalledWith('Remote update not confirmed', expect.any(Object));
    expect(ada).toHaveAttribute('aria-pressed', 'true');
    await act(async () => { fireEvent.click(request); });
    expect(toast.success).toHaveBeenCalledTimes(1);
    for (const [, scene] of save.mock.calls) {
      expect(scene.mode).toBe('group-check');
      expect(scene.payload).toMatchObject({ dc: 17, party: [{ id: 'a' }] });
    }
  });

  test('an unavailable roster cannot be mistaken for an empty party or reused to send a request', () => {
    const view = render(<GroupCheckRequestPanel campaignId="c1" players={players} partyUnavailable />);
    const request = screen.getByTestId('send-group-check-request');
    expect(request).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(/refresh the party/i);
    expect(screen.queryByText(/no linked/i)).toBeNull();
    fireEvent.click(request);
    expect(save).not.toHaveBeenCalled();
    view.rerender(<GroupCheckRequestPanel campaignId="c1" players={[]} />);
    expect(request).toBeDisabled();
    expect(screen.getByText(/no linked/i)).toBeVisible();
    view.rerender(<GroupCheckRequestPanel campaignId="c1" players={players} />);
    expect(request).toBeEnabled();
  });
});
