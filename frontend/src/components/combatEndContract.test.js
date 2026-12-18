/**
 * Ending a fight must not depend on a tooltip.
 *
 * CombatPage added a document-level capture listener matching
 * [title="End combat"], swallowed the click and ran its own offline ending.
 * That title was also the only accessible name on an icon-only button, so
 * giving the button an aria-label and dropping the title -- the obvious
 * accessibility fix -- would have silently disconnected offline protection.
 *
 * It was also a weaker duplicate: CombatPageTable's own endCombatOffline
 * refuses to end a fight whose pre-combat baseline is missing, and the
 * listener had no such guard.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { CHECKPOINT_VERSION, combatCheckpointKey } from './combat/combatCheckpoint';
import { getAuthToken } from '@/lib/auth';
import CombatPage from './CombatPage';

jest.mock('@/lib/auth', () => ({ ...jest.requireActual('@/lib/auth'), getAuthToken: jest.fn() }));

jest.mock('@/lib/apiClient', () => ({ get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn(), delete: jest.fn() }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() } }));
// Plain functions, not jest.fn(): jest.config sets resetMocks, which strips
// the implementation out of a jest.fn() declared in a module factory, and
// these have to keep returning a promise for the component to chain .catch.
jest.mock('@/lib/liveDisplayBus', () => ({
  createDisplayState: () => ({}),
  publishCampaignDisplayState: () => Promise.resolve(),
  publishDisplayState: () => Promise.resolve(),
  clearCampaignDisplayState: () => Promise.resolve(),
}));
jest.mock('@/components/MapBuilder/MapCanvas', () => () => <div />);
jest.mock('@/components/NPCCombatRecruiter', () => () => <div />);
jest.mock('@/components/gm/QuickBestiaryCombatPicker', () => () => <div />);
jest.mock('@/components/gm/TargetedAttackPanel', () => () => <div />);

const mockQueueOfflineCombatEnd = jest.fn();
jest.mock('@/offline/offlineCombatSyncQueue', () => ({
  ...jest.requireActual('@/offline/offlineCombatSyncQueue'),
  queueOfflineCombatEnd: (...args) => mockQueueOfflineCombatEnd(...args),
}));

const apiClient = require('@/lib/apiClient');
const { toast } = require('sonner');
const CAMPAIGN = 'camp-1';
// Checkpoint version 3 is account-scoped. These fixtures carry a real ownerId
// matching the signed-in token subject, so ownership is satisfied properly
// rather than bypassed.
const ACCOUNT = 'keeper-gm';
const TEST_TOKEN = `header.${btoa(JSON.stringify({ sub: ACCOUNT, exp: 9999999999 }))}.signature`;
// Comments stripped first: the replacement file explains the selectors it
// removed, and a naive grep matches its own explanation.
const SRC = fs.readFileSync(path.join(__dirname, 'CombatPage.js'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

function saveFight(overrides = {}) {
  localStorage.setItem(combatCheckpointKey(CAMPAIGN), JSON.stringify({
    version: CHECKPOINT_VERSION, ownerId: ACCOUNT, campaignId: CAMPAIGN,
    scenarioId: 'enc-7', scenarioName: 'Dock ambush',
    combatants: [
      { id: 'c1', name: 'Rina', type: 'player', character_id: 'char-1', hp: 22, maxHp: 54, ac: 19, initiative: 18 },
      { id: 'c2', name: 'Goblin', type: 'enemy', hp: 3, maxHp: 7, ac: 15, initiative: 12 },
    ],
    currentTurn: 0, round: 2, selectedMapId: '', mapTokens: [], collectedLoot: [],
    // The full combatStateSnapshot shape. hasSafeCombatBaseline checks the
    // fields, not merely that a baseline object exists, so a loose
    // { hp, max_hp } is correctly refused -- see the negative test below.
    initialPlayerStates: {
      'char-1': {
        current_hit_points: 54,
        temporary_hit_points: 0,
        conditions: [],
        death_saves_successes: 0,
        death_saves_failures: 0,
        concentrating_on: '',
      },
    },
    source: 'live-play', savedAt: Date.now(), ...overrides,
  }));
}

function open() {
  return render(
    <MemoryRouter initialEntries={[`/combat/${CAMPAIGN}`]}>
      <Routes>
        <Route path="/combat/:campaignId" element={<CombatPage />} />
        <Route path="/gm-screen/:campaignId" element={<h1>Live Play</h1>} />
        <Route path="/campaign/:campaignId" element={<h1>Campaign prep</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  getAuthToken.mockReturnValue(TEST_TOKEN);
  apiClient.get.mockResolvedValue({ data: [] });
  mockQueueOfflineCombatEnd.mockResolvedValue(true);
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
  jest.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  window.confirm.mockRestore();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});

describe('the route no longer reaches into the page by selector', () => {
  test('nothing matches on a title attribute', () => {
    expect(SRC).not.toContain('title="End combat"');
    expect(SRC).not.toContain('combat-loot-save');
  });

  test('no document-level click interception remains', () => {
    expect(SRC).not.toContain('addEventListener');
    expect(SRC).not.toContain('querySelector');
    expect(SRC).not.toContain('stopImmediatePropagation');
  });
});

describe('End Combat has a name of its own', () => {
  test('it is reachable by its accessible name, not its tooltip', async () => {
    saveFight();
    open();
    await screen.findByTestId('combat-table-page');
    expect(screen.getByRole('button', { name: 'End combat' })).toBeInTheDocument();
  });
});

describe('recovery stays inside the combat page', () => {
  test('a failed character save leaves the header and checkpoint usable for a confirmed retry', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    apiClient.patch.mockRejectedValueOnce({ response: { status: 409, data: { detail: 'Character changed' } } })
      .mockResolvedValueOnce({ data: {} });
    saveFight();
    open();
    const end = await screen.findByRole('button', { name: 'End combat' });
    fireEvent.click(end);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Character changed');
    expect(screen.getByTestId('combat-table-page')).toContainElement(alert);
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(apiClient.delete).not.toHaveBeenCalled();
    expect(localStorage.getItem(combatCheckpointKey(CAMPAIGN))).not.toBeNull();

    window.confirm.mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Retry ending combat' }));
    expect(apiClient.patch).toHaveBeenCalledTimes(1);
    expect(alert).toBeInTheDocument();
    fireEvent.click(end);
    expect(await screen.findByRole('heading', { name: 'Live Play' })).toBeInTheDocument();
    expect(apiClient.patch).toHaveBeenCalledTimes(2);
    expect(apiClient.delete).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(combatCheckpointKey(CAMPAIGN))).toBeNull();
  });

  test('a partial loot failure retries only the outstanding item with its original operation ID', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    apiClient.post.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('Disconnected')).mockResolvedValueOnce({});
    saveFight({ collectedLoot: [
      { name: 'Lantern', offlineOperationId: 'op-1' },
      { name: 'Rope', offlineOperationId: 'op-2' },
    ] });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'End combat' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('1 loot item saved');
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(apiClient.delete).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(combatCheckpointKey(CAMPAIGN))).collectedLoot.map(item => item.name)).toEqual(['Rope']);

    fireEvent.click(screen.getByRole('button', { name: 'Retry ending combat' }));
    expect(await screen.findByRole('heading', { name: 'Live Play' })).toBeInTheDocument();
    expect(apiClient.post.mock.calls.map(([, data]) => data.operation_id)).toEqual(['op-1', 'op-2', 'op-2']);
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  test('an unavailable queue offers a way back to combat without saving or discarding it', async () => {
    mockQueueOfflineCombatEnd.mockRejectedValueOnce(new Error('Storage unavailable'));
    saveFight();
    open();
    const end = await screen.findByRole('button', { name: 'End combat' });
    fireEvent.click(end);
    expect(await screen.findByRole('alert')).toHaveTextContent('Storage unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Keep playing' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(end).toHaveFocus();
    expect(mockQueueOfflineCombatEnd).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(combatCheckpointKey(CAMPAIGN))).not.toBeNull();
  });
});

describe('the offline ending still happens, through the component', () => {
  test('ending offline queues the player state and leaves Live Play', async () => {
    saveFight();
    open();
    await screen.findByTestId('combat-table-page');

    fireEvent.click(screen.getByRole('button', { name: 'End combat' }));

    await waitFor(() => expect(mockQueueOfflineCombatEnd).toHaveBeenCalled());
    const payload = mockQueueOfflineCombatEnd.mock.calls[0][0];
    expect(payload.campaignId).toBe(CAMPAIGN);
    expect(payload.characters).toHaveLength(1);
    // The pre-combat baseline, not the wounded total, is what syncs against.
    expect(payload.characters[0].baseState.current_hit_points).toBe(54);
    expect(payload.characters[0].state.current_hit_points).toBe(22);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Live Play' })).toBeInTheDocument());
  });

  test('a fight with no safe baseline is refused, which the old listener never checked', async () => {
    saveFight({ initialPlayerStates: {} });
    open();
    await screen.findByTestId('combat-table-page');

    fireEvent.click(screen.getByRole('button', { name: 'End combat' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('missing its safe pre-combat baseline');
    expect(mockQueueOfflineCombatEnd).not.toHaveBeenCalled();
    // The fight is kept, not abandoned.
    expect(localStorage.getItem(combatCheckpointKey(CAMPAIGN))).not.toBeNull();
  });

  test('a failed queue keeps the fight open rather than losing it', async () => {
    mockQueueOfflineCombatEnd.mockResolvedValue(null);
    saveFight();
    open();
    await screen.findByTestId('combat-table-page');

    fireEvent.click(screen.getByRole('button', { name: 'End combat' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('could not store the offline combat ending safely');
    expect(localStorage.getItem(combatCheckpointKey(CAMPAIGN))).not.toBeNull();
  });

  test('the GM is asked before the fight ends', async () => {
    saveFight();
    window.confirm.mockReturnValue(false);
    open();
    await screen.findByTestId('combat-table-page');

    fireEvent.click(screen.getByRole('button', { name: 'End combat' }));
    await waitFor(() => expect(window.confirm).toHaveBeenCalled());
    expect(mockQueueOfflineCombatEnd).not.toHaveBeenCalled();
  });
});

describe('offline ending is queued once, with its loot', () => {
  test('two quick clicks on End Combat queue one ending, not two', async () => {
    saveFight();
    open();
    await screen.findByTestId('combat-table-page');

    const button = screen.getByRole('button', { name: 'End combat' });
    fireEvent.click(button);
    fireEvent.click(button);

    await waitFor(() => expect(mockQueueOfflineCombatEnd).toHaveBeenCalled());
    // A duplicate would queue the same character's HP change twice and could
    // apply it twice on reconnect.
    expect(mockQueueOfflineCombatEnd).toHaveBeenCalledTimes(1);
  });

  test('collected loot travels with the ending and each item carries one operation id', async () => {
    saveFight({
      collectedLoot: [
        { id: 'l1', name: 'Rusty dagger', offlineOperationId: 'op-1' },
        { id: 'l2', name: 'Silver ring', offlineOperationId: 'op-2' },
      ],
    });
    open();
    await screen.findByTestId('combat-table-page');
    fireEvent.click(screen.getByRole('button', { name: 'End combat' }));

    await waitFor(() => expect(mockQueueOfflineCombatEnd).toHaveBeenCalled());
    const { loot } = mockQueueOfflineCombatEnd.mock.calls[0][0];
    expect(loot).toHaveLength(2);
    expect(loot.map(item => item.itemName).sort()).toEqual(['Rusty dagger', 'Silver ring']);
    const ids = loot.map(item => item.operationId);
    expect(new Set(ids).size).toBe(2);
    expect(ids.every(Boolean)).toBe(true);
  });

  test('a queue failure leaves the fight and its loot recoverable', async () => {
    mockQueueOfflineCombatEnd.mockResolvedValue(null);
    saveFight({ collectedLoot: [{ id: 'l1', name: 'Rusty dagger', offlineOperationId: 'op-1' }] });
    open();
    await screen.findByTestId('combat-table-page');
    fireEvent.click(screen.getByRole('button', { name: 'End combat' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('could not store the offline combat ending safely');
    // Still on the fight, and the checkpoint still describes it so the GM can
    // resume. The component re-persists its own normalised copy as it runs, so
    // this is about the fight surviving, not about identical bytes.
    expect(screen.getByTestId('combat-table-page')).toBeInTheDocument();
    const kept = JSON.parse(localStorage.getItem(combatCheckpointKey(CAMPAIGN)));
    expect(kept.scenarioId).toBe('enc-7');
    expect(kept.ownerId).toBe(ACCOUNT);
    expect(kept.collectedLoot.map(item => item.name)).toEqual(['Rusty dagger']);
    expect(kept.initialPlayerStates['char-1'].current_hit_points).toBe(54);
  });
});

describe('a fight returns to where it was started', () => {
  test('Live Play fights go back to Live Play; prep fights go back to the Encounters tool', () => {
    const { endOfCombatRoute } = require('./CombatPageTable');
    expect(endOfCombatRoute('live-play', 'camp-1')).toBe('/gm-screen/camp-1');
    // Not the bare mode chooser: the GM lands back in Creation Mode's Encounters.
    expect(endOfCombatRoute('campaign-prep', 'camp-1')).toBe('/campaign/camp-1?mode=creation#tab-combat');
    expect(endOfCombatRoute(undefined, 'camp-1')).toBe('/campaign/camp-1?mode=creation#tab-combat');
  });
});
