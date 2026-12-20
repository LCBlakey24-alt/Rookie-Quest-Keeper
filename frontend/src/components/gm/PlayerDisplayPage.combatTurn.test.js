import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import apiClient from '@/lib/apiClient';
import PlayerDisplayPage from './PlayerDisplayPage';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }));

const combat = (activeId) => ({ data: {
  state: { campaign_id: 'camp', mode: 'combat', updated_at: '2026-11-19T10:00:00Z', payload: {
    title: 'Synthetic Ambush', round: 2, active_id: activeId,
    party: [{ id: 'combatant-kestrel', name: 'Synthetic Rogue', type: 'player', hp: 30, maxHp: 33, initiative: 21 }],
    tokens: [{ id: 'bandit-1', name: 'Synthetic Bandit', type: 'enemy', initiative: 11, subtitle: 'Enemy' }],
  } },
  party: [],
} });

const card = (name) => screen.getAllByText(name).map(node => node.closest('article')).find(Boolean);

test("the combat page's own player id lights up that player's turn", async () => {
  apiClient.post.mockResolvedValue(combat('combatant-kestrel'));
  render(<MemoryRouter><PlayerDisplayPage tvCode="ABCD2345" /></MemoryRouter>);
  await screen.findByText('Synthetic Ambush');
  expect(card('Synthetic Rogue').className).toContain('is-active');
  expect(card('Synthetic Bandit').className).not.toContain('is-active');
});

test("Live Play's player-<id> form lights up the same card", async () => {
  apiClient.post.mockResolvedValue(combat('player-combatant-kestrel'));
  render(<MemoryRouter><PlayerDisplayPage tvCode="ABCD2345" /></MemoryRouter>);
  await screen.findByText('Synthetic Ambush');
  expect(card('Synthetic Rogue').className).toContain('is-active');
});

test('an enemy card does not repeat "Enemy" under its name', async () => {
  apiClient.post.mockResolvedValue(combat('bandit-1'));
  render(<MemoryRouter><PlayerDisplayPage tvCode="ABCD2345" /></MemoryRouter>);
  await screen.findByText('Synthetic Ambush');
  expect(card('Synthetic Bandit').className).toContain('is-active');
  expect(card('Synthetic Bandit').textContent.match(/Enemy/g)).toHaveLength(1);
});

test.each([[[]], [undefined]])('a missing or empty combat roster never pulls in the directory (%p)', async party => {
  const response = combat('bandit-1');
  response.data.state.payload.party = party;
  response.data.party = [{ id: 'not-in-battle', name: 'Excluded Scout', hp: 5, maxHp: 10 }];
  apiClient.post.mockResolvedValue(response);
  render(<MemoryRouter><PlayerDisplayPage tvCode="ABCD2345" /></MemoryRouter>);
  await screen.findByTestId('standing-tv-combat-hud');
  expect(screen.queryByText('Excluded Scout')).toBeNull();
  expect(screen.getByText('1 Actor')).toBeVisible();
});

test('only characters named in the group check can appear as waiting for a roll', async () => {
  const response = combat('');
  response.data.state.mode = 'group-check';
  response.data.state.payload = { title: 'Hidden trail', party: [] };
  response.data.party = [{ id: 'bystander', name: 'Bystander' }];
  apiClient.post.mockResolvedValue(response);
  render(<MemoryRouter><PlayerDisplayPage tvCode="ABCD2345" /></MemoryRouter>);
  await screen.findByTestId('group-check-result-board');
  expect(screen.queryByText('Bystander')).toBeNull();
  expect(screen.getByText('0/0 rolled')).toBeVisible();
});

test('a withheld turn stays blank and old token captions cannot expose GM details', async () => {
  const response = combat('');
  response.data.state.payload.tokens[0].subtitle = 'Private allegiance';
  response.data.state.payload.tokens[0].role = 'Private allegiance';
  response.data.state.payload.tokens[0].creature_type = 'Private allegiance';
  apiClient.post.mockResolvedValue(response);
  render(<MemoryRouter><PlayerDisplayPage tvCode="ABCD2345" /></MemoryRouter>);
  await screen.findByText('Synthetic Ambush');
  expect(screen.queryByText('Private allegiance')).not.toBeInTheDocument();
  expect(card('Synthetic Rogue')).not.toHaveClass('is-active');
  expect(card('Synthetic Bandit')).not.toHaveClass('is-active');
});
