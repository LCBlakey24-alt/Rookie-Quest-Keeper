import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import { setAuthToken } from '@/lib/auth';
import LiveRollTablesPanel from './LiveRollTablesPanel';

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() } }));
jest.mock('@/lib/apiClient', () => ({
  __esModule: true, default: { get: jest.fn(), put: jest.fn(), post: jest.fn() },
}));
jest.mock('@/data/gmReferenceTablesByEdition', () => ({
  GM_REFERENCE_PACK_TABLES_BY_EDITION: [{
    id: 'ref', name: 'Reference list', die: 'reference', rollable: false,
    entries: [{ range: '1', text: 'A' }, { range: '2', text: 'B' }],
  }],
}));
jest.mock('@/components/DiceRollFlicker', () => function Tray({ rolls, total, onReveal, onClose, theme }) {
  return <aside data-testid="tray" data-theme={theme} data-die={rolls[0].sides} data-face={rolls[0].result} data-total={total}>
    <button onClick={onReveal}>Land</button>
    <button onClick={onClose}>Close roll</button>
  </aside>;
});

const table = {
  id: 'coast', campaign_id: 'one', name: 'Wind', die: 'd4',
  entries: [{ range: '1-2', text: 'Still' }, { range: '3-4', text: 'Gale' }],
};
const click = name => fireEvent.click(screen.getByRole('button', { name }));
async function open(die = 'd4') {
  apiClient.get.mockResolvedValue({ data: [{ ...table, die }] });
  await act(async () => { render(<LiveRollTablesPanel campaignId="one" />); });
  click(/Wind/);
}
beforeEach(() => {
  localStorage.clear();
  jest.clearAllMocks();
  setAuthToken(['fixture', btoa(JSON.stringify({ sub: 'TableGM' })), 'fixture'].join('.'));
  apiClient.post.mockImplementation(async (path, payload) => ({ data: { ...table, ...payload, id: payload.name } }));
  apiClient.put.mockImplementation(async (path, payload) => ({ data: { ...table, ...payload } }));
});
afterEach(() => jest.restoreAllMocks());

test('a four-row starter and a six-outcome bulk table keep their own dice', async () => {
  await open();
  click('Add Table');
  fireEvent.change(screen.getByLabelText('Table name'), { target: { value: 'River' } });
  await act(async () => { click('Save Table'); });
  expect(apiClient.post.mock.calls[0][1].die).toBe('d4');
  click('Bulk Import');
  fireEvent.change(screen.getByLabelText('Bulk table text'), { target: { value: 'Bridge\n1-2: Closed\n3-6: Open' } });
  await act(async () => { click('Import 1 Table'); });
  expect(apiClient.post.mock.calls[1][1].die).toBe('d6');
  expect(screen.getByRole('button', { name: 'Roll d6' })).toBeVisible();
});

test('an existing large die stays in place until the GM chooses to match the rows', async () => {
  await open('d20');
  click('Edit');
  expect(screen.getByRole('checkbox', { name: /match these rows/i })).not.toBeChecked();
  await act(async () => { click('Update Table'); });
  expect(apiClient.put.mock.calls[0][1].die).toBe('d20');
  expect(apiClient.put.mock.calls[0][1]).not.toHaveProperty('is_player_safe');
  expect(apiClient.put.mock.calls[0][1]).not.toHaveProperty('source');
  click('Edit');
  fireEvent.click(screen.getByRole('checkbox', { name: /match these rows/i }));
  await act(async () => { click('Update Table'); });
  expect(apiClient.put.mock.calls[1][1].die).toBe('d4');
});

test('a copied numbered reference stays a lookup', async () => {
  await open();
  click(/Reference list/);
  await act(async () => { click('Save Copy'); });
  expect(apiClient.post.mock.calls[0][1].die).toBe('reference');
});

test('one GM roll uses the shared tray, withholds result controls and never auto-publishes', async () => {
  await open();
  jest.spyOn(Math, 'random').mockReturnValue(0.99);
  click('Roll d4');
  const tray = screen.getByTestId('tray');
  expect(tray).toHaveAttribute('data-theme', 'gm');
  expect(tray).toHaveAttribute('data-die', '4');
  expect(tray).toHaveAttribute('data-face', '4');
  expect(tray).toHaveAttribute('data-total', '4');
  expect(screen.getByRole('button', { name: 'Roll d4' })).toBeDisabled();
  expect(screen.queryByText(/Wind · d4 result/)).toBeNull();
  expect(screen.getAllByText('Gale')).toHaveLength(1);
  fireEvent.click(within(tray).getByText('Land'));
  expect(screen.getByText(/Wind · d4 result/)).toBeVisible();
  expect(screen.getAllByText('Gale')).toHaveLength(2);
  click('Close roll');
  expect(screen.getByRole('button', { name: 'Roll d4' })).toBeEnabled();
  expect(apiClient.put).not.toHaveBeenCalled();
});

test('an uncovered outcome waits until the die lands before showing the problem', async () => {
  await open('d20');
  jest.spyOn(Math, 'random').mockReturnValue(0.88);
  click('Roll d20');
  expect(toast.error).not.toHaveBeenCalled();
  click('Land');
  expect(toast.error).toHaveBeenCalledWith('Uncovered roll', { description: expect.stringMatching(/18 on d20/) });
  click('Close roll');
  expect(toast.error).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/Wind · d20 result/)).toBeNull();
});

test('dismissing a throw early keeps its result and never submits a second roll', async () => {
  await open();
  jest.spyOn(Math, 'random').mockReturnValue(0.99);
  click('Roll d4');
  Math.random.mockReturnValue(0);
  click('Close roll');
  expect(screen.getByText(/Wind · d4 result/)).toBeVisible();
  expect(screen.getAllByText('Gale')).toHaveLength(2);
  expect(apiClient.put).not.toHaveBeenCalled();
});

test('a custom die above the tray limit never shows a clamped face', async () => {
  await open('d120');
  jest.spyOn(Math, 'random').mockReturnValue(0.99);
  click('Roll d120');
  expect(screen.queryByTestId('tray')).toBeNull();
  expect(toast.error).toHaveBeenCalledWith('Uncovered roll', { description: expect.stringMatching(/119 on d120/) });
});

test('shares one row after confirmation and stops double sends across the table', async () => {
  await open();
  let finish;
  apiClient.put.mockImplementationOnce((path, scene) => new Promise(resolve => {
    finish = () => resolve({ status: 200, data: { ...scene, campaign_id: 'one' } });
  }));
  const buttons = screen.getAllByRole('button', { name: 'TV' });
  expect(buttons[0]).toHaveStyle({ minHeight: '44px', minWidth: '44px' });
  fireEvent.click(buttons[0]);
  expect(apiClient.put).toHaveBeenCalledWith('/campaigns/one/display-state', expect.objectContaining({
    mode: 'table-result', payload: expect.objectContaining({ title: 'Wind', result: 'Still' }),
  }), { rqkExpectedAuthScope: 'user:tablegm' });
  expect(JSON.stringify(apiClient.put.mock.calls[0][1])).not.toContain('Gale');
  expect(buttons[1]).toBeDisabled();
  fireEvent.click(buttons[1]);
  expect(apiClient.put).toHaveBeenCalledTimes(1);
  expect(toast.success).not.toHaveBeenCalled();
  await act(async () => { finish(); });
  expect(toast.success).toHaveBeenCalledWith('Table row saved to Player Display', expect.any(Object));
  expect(buttons[1]).toBeEnabled();
});

test('a failed result share is retryable with exactly the landed die and no automatic reroll', async () => {
  await open();
  jest.spyOn(Math, 'random').mockReturnValue(0.99);
  click('Roll d4');
  click('Land');
  click('Close roll');
  apiClient.put.mockRejectedValueOnce({ response: { status: 503 } });
  await act(async () => { click('Send to TV'); });
  expect(toast.warning).toHaveBeenCalledWith('Remote update not confirmed', expect.any(Object));
  expect(toast.success).not.toHaveBeenCalled();
  apiClient.put.mockImplementationOnce(async (path, scene) => ({
    status: 200, data: { ...scene, campaign_id: 'one' },
  }));
  await act(async () => { click('Send to TV'); });
  expect(apiClient.put).toHaveBeenCalledTimes(2);
  for (const [, scene] of apiClient.put.mock.calls) {
    expect(scene.payload).toMatchObject({ roll: 4, die: 'd4', result: 'Gale' });
  }
  expect(toast.success).toHaveBeenCalledWith('Table result saved to Player Display', expect.any(Object));
});

test('a successful HTTP response without a saved scene cannot confirm a reference lookup', async () => {
  await open();
  click(/Reference list/);
  apiClient.put.mockResolvedValueOnce({ status: 200, data: {} });
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'TV' })[0]); });
  expect(apiClient.put.mock.calls[0][1].payload).toMatchObject({ eyebrow: 'Reference Lookup', result: 'A' });
  expect(toast.success).not.toHaveBeenCalled();
  expect(toast.warning).toHaveBeenCalledWith('Remote update not confirmed', expect.any(Object));
});
