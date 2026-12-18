/**
 * Mounted test: a GM can read a monster's defences and open its stat block
 * from the combat card without leaving the fight.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { CHECKPOINT_VERSION, combatCheckpointKey } from './combat/combatCheckpoint';
import { getAuthToken } from '@/lib/auth';
import CombatPageTable from './CombatPageTable';

jest.mock('@/lib/auth', () => ({ ...jest.requireActual('@/lib/auth'), getAuthToken: jest.fn() }));
jest.mock('@/lib/apiClient', () => ({ get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn(), delete: jest.fn() }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() } }));
jest.mock('@/lib/liveDisplayBus', () => ({
  createDisplayState: jest.fn(() => ({})),
  publishCampaignDisplayState: jest.fn(() => Promise.resolve()),
  clearCampaignDisplayState: jest.fn(() => Promise.resolve()),
}));
jest.mock('@/components/MapBuilder/MapCanvas', () => () => <div data-testid="map-canvas" />);
jest.mock('@/components/NPCCombatRecruiter', () => () => <div />);
jest.mock('@/components/gm/QuickBestiaryCombatPicker', () => () => <div />);
jest.mock('@/components/gm/TargetedAttackPanel', () => () => <div />);

const apiClient = require('@/lib/apiClient');
const { createDisplayState, publishCampaignDisplayState } = require('@/lib/liveDisplayBus');

const CAMPAIGN = 'camp-1';
const ACCOUNT = 'keeper-gm';
const TEST_TOKEN = `header.${btoa(JSON.stringify({ sub: ACCOUNT, exp: 9999999999 }))}.signature`;

function startFight(enemy) {
  localStorage.setItem(combatCheckpointKey(CAMPAIGN), JSON.stringify({
    version: CHECKPOINT_VERSION,
    ownerId: ACCOUNT,
    campaignId: CAMPAIGN,
    scenarioId: 'enc-1',
    scenarioName: 'Crypt door',
    combatants: [
      { id: 'p1', name: 'Rina Ironside', type: 'player', character_id: 'char-1', hp: 30, maxHp: 30, ac: 18, initiative: 15 },
      { id: 'e1', type: 'enemy', initiative: 12, ...enemy },
    ],
    currentTurn: 0,
    round: 1,
    selectedMapId: '',
    mapTokens: [],
    collectedLoot: [],
    initialPlayerStates: { 'char-1': { hp: 30, max_hp: 30 } },
    source: 'live-play',
    savedAt: Date.now(),
  }));
  return render(
    <MemoryRouter initialEntries={[`/combat/${CAMPAIGN}`]}>
      <Routes>
        <Route path="/combat/:campaignId" element={<CombatPageTable />} />
        <Route path="/gm-screen/:campaignId" element={<h1>Live Play</h1>} />
        <Route path="/campaign/:campaignId" element={<h1>Campaign prep</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function openCard(name) {
  await screen.findByTestId('combat-table-page');
  const card = document.getElementById('combatant-e1');
  if (!card.querySelector('.combat-card-body')) {
    fireEvent.click(within(card).getByRole('button', { name: new RegExp(name) }));
  }
  return card;
}

beforeEach(() => {
  localStorage.clear();
  getAuthToken.mockReturnValue(TEST_TOKEN);
  createDisplayState.mockImplementation((mode, payload) => ({ mode, payload }));
  publishCampaignDisplayState.mockImplementation(() => Promise.resolve());
  apiClient.get.mockResolvedValue({ data: [] });
  apiClient.delete.mockResolvedValue({ data: {} });
});

test('a monster card shows its defences and opens its stat block in place', async () => {
  startFight({
    name: 'Skeleton', creature_type: 'undead', hp: 9, maxHp: 13, ac: 13,
    stats: { strength: 10, dexterity: 14, constitution: 15, intelligence: 6, wisdom: 8, charisma: 5 },
    actions: [{ name: 'Shortsword', bonus: '+4', damage: '1d6+2 Piercing' }],
    damage_vulnerabilities: ['bludgeoning'],
    damage_immunities: ['poison'],
    condition_immunities: ['Exhausted', 'Poisoned'],
  });
  const card = await openCard('Skeleton');

  const defences = within(card).getByLabelText('Skeleton damage defences');
  expect(defences).toHaveTextContent('Vulnerable');
  expect(defences).toHaveTextContent('bludgeoning');
  expect(defences).toHaveTextContent('Immune');
  expect(defences).toHaveTextContent('poison');

  const toggle = within(card).getByRole('button', { name: 'Stat block' });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(toggle);
  const block = within(card).getByTestId('npc-combat-stat-block');
  expect(within(block).getByText('Shortsword')).toBeInTheDocument();
  expect(within(block).getByText(/undead/)).toBeInTheDocument();
  // Live HP from the fight, not the stat block's starting value.
  expect(within(block).getByText('9/13')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Live Play' })).not.toBeInTheDocument();
});

test('a quick-added enemy with no recorded statistics offers no empty stat block', async () => {
  startFight({ name: 'Bandit', hp: 11, maxHp: 11, ac: 12 });
  const card = await openCard('Bandit');
  expect(within(card).queryByRole('button', { name: 'Stat block' })).not.toBeInTheDocument();
  expect(within(card).queryByLabelText('Bandit damage defences')).not.toBeInTheDocument();
});

test('with enemy HP hidden, the stat block shows no exact HP', async () => {
  startFight({
    name: 'Skeleton', creature_type: 'undead', hp: 9, maxHp: 13, ac: 13,
    actions: [{ name: 'Shortsword', bonus: '+4', damage: '1d6+2 Piercing' }],
  });
  const card = await openCard('Skeleton');
  fireEvent.click(screen.getByTitle('Hide or show enemy HP'));
  fireEvent.click(within(card).getByRole('button', { name: 'Stat block' }));
  const block = within(card).getByTestId('npc-combat-stat-block');
  expect(within(block).queryByText('9/13')).not.toBeInTheDocument();
  expect(within(block).queryByText('9')).not.toBeInTheDocument();
  expect(within(block).queryByText('13')).toBeInTheDocument(); // AC stays visible
  expect(within(card).queryByText('9/13')).not.toBeInTheDocument();
});
