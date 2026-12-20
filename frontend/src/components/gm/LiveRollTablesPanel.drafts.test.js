import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { clearAuthToken, setAuthToken } from '@/lib/auth';
import apiClient from '@/lib/apiClient';
import LiveRollTablesPanel from './LiveRollTablesPanel';

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() } }));
jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: {
  get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn(),
} }));
jest.mock('@/data/gmReferenceTablesByEdition', () => ({ GM_REFERENCE_PACK_TABLES_BY_EDITION: [] }));

const auth = sub => setAuthToken(['fixture', btoa(JSON.stringify({ sub })), 'fixture'].join('.'));
const oldKey = 'rqk.liveRollTables.one';
const saved = { id: 'record1', name: 'High tides', campaign_id: 'one', entries: [{ range: '1', text: 'Docks' }] };
const legacy = JSON.stringify([{ id: 'local-123', name: 'Old draft', localOnly: true, entries: saved.entries }]);
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const exists = name => screen.queryAllByText(name, { exact: true }).length > 0;
const show = async () => {
  let view;
  await act(async () => { view = render(<LiveRollTablesPanel campaignId="one" />); });
  return view;
};
const refresh = () => act(async () => { click('Refresh'); });
const submit = async (name = 'Ferry fares') => {
  click('Add Table');
  fireEvent.change(screen.getByLabelText('Table name'), { target: { value: name } });
  await act(async () => { click('Save Table'); });
};

beforeEach(() => {
  localStorage.clear();
  jest.clearAllMocks();
  auth('KeeperA');
  apiClient.get.mockResolvedValue({ data: [saved] });
  apiClient.post.mockRejectedValue(new Error('offline'));
});
afterEach(() => { jest.restoreAllMocks(); });

test('refusal never reads unowned rows, even on a subsequent cached response', async () => {
  localStorage.setItem(oldKey, legacy);
  apiClient.get.mockRejectedValueOnce({ response: { status: 404 } });
  await show();
  expect(exists('Old draft')).toBe(false);
  expect(screen.getByRole('alert')).toHaveTextContent(/access/i);
  expect(screen.queryByText('Campaign saved')).toBeNull();
  apiClient.get.mockResolvedValueOnce({ data: [saved], rqkOffline: true });
  await refresh();
  expect(exists(saved.name)).toBe(false);
  expect(exists('Old draft')).toBe(false);
  expect(localStorage.getItem(oldKey)).toEqual(legacy);
});

test('the confirmed owner can explicitly recover earlier device drafts without changing the original', async () => {
  localStorage.setItem(oldKey, legacy);
  await show();
  expect(exists('Old draft')).toBe(false);
  expect(apiClient.get).toHaveBeenCalledWith('/campaigns/one/tables', { rqkExpectedAuthScope: 'user:keepera' });
  click('Recover earlier drafts');
  expect(exists('Old draft')).toBe(true);
  expect(exists(saved.name)).toBe(true);
  expect(localStorage.getItem(oldKey)).toEqual(legacy);
  await refresh();
  expect(screen.getAllByText('Old draft')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Recover earlier drafts' })).toBeNull();
  expect(apiClient.post).not.toHaveBeenCalled();
});

test.each([
  new Error('timeout'),
  { data: { error: 'outage' } },
  { data: [{ ...saved, name: 'Wrong', campaign_id: 'two' }] },
  { data: [], rqkOffline: true },
])('outages and invalid lists preserve the last confirmed tables #%#', async response => {
  await show();
  expect(exists(saved.name)).toBe(true);
  if (response instanceof Error) apiClient.get.mockRejectedValueOnce(response);
  else apiClient.get.mockResolvedValueOnce(response);
  await refresh();
  expect(exists(saved.name)).toBe(true);
  expect(screen.getByRole('status')).toHaveTextContent(/last confirmed/i);
  apiClient.get.mockResolvedValueOnce({ data: [] });
  await refresh();
  expect(exists(saved.name)).toBe(false);
});

test('access loss removes a private table, its open editor and its values', async () => {
  await show();
  click(/High tides/);
  click('Edit');
  expect(screen.getByDisplayValue(saved.name)).toBeVisible();
  apiClient.get.mockRejectedValueOnce({ response: { status: 403 } });
  await refresh();
  expect(exists(saved.name)).toBe(false);
  expect(screen.queryByDisplayValue(saved.name)).toBeNull();
  expect(screen.queryByText('Docks')).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent(/access/i);
});

test('same-device draft survives a fresh read for this GM only and clears at sign out', async () => {
  const view = await show();
  await submit();
  expect(exists('Ferry fares')).toBe(true);
  expect(apiClient.post).toHaveBeenCalledWith('/campaigns/one/tables', expect.any(Object), { rqkExpectedAuthScope: 'user:keepera' });
  expect(localStorage.getItem(oldKey)).toBeNull();
  await refresh();
  expect(exists('Ferry fares')).toBe(true);
  apiClient.get.mockRejectedValue(new Error('offline'));
  await act(async () => auth('KeeperB'));
  expect(exists('Ferry fares')).toBe(false);
  expect(exists(saved.name)).toBe(false);
  await act(async () => auth('KeeperA'));
  expect(exists('Ferry fares')).toBe(true);
  await act(async () => { view.rerender(<LiveRollTablesPanel campaignId="two" />); });
  expect(exists('Ferry fares')).toBe(false);
  await act(async () => clearAuthToken());
  expect(screen.getByText(/signed-in campaign/i)).toBeVisible();
});

test('a failed browser write keeps the original form and never reports a save', async () => {
  await show();
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage full'); });
  await submit();
  expect(screen.getByDisplayValue('Ferry fares')).toBeVisible();
  expect(toast.success).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/could not save/i));
});

test('failed or malformed server writes cannot create a fake saved record', async () => {
  apiClient.post.mockResolvedValueOnce({ data: {} });
  await show();
  await submit();
  expect(screen.getByDisplayValue('Ferry fares')).toBeVisible();
  expect(toast.success).not.toHaveBeenCalled();
  expect(localStorage.getItem(oldKey)).toBeNull();
});

test('a late write cannot save a fallback under another account', async () => {
  let reject;
  apiClient.post.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  await show();
  await submit();
  await act(async () => auth('KeeperB'));
  await act(async () => { reject(new Error('late offline')); });
  expect(exists('Ferry fares')).toBe(false);
  expect(JSON.stringify({ ...localStorage })).not.toContain('Ferry fares');
  expect(toast.success).not.toHaveBeenCalled();
});

test('a late list from another campaign cannot overwrite the current list', async () => {
  let resolve;
  apiClient.get.mockImplementationOnce(() => new Promise(done => { resolve = done; }))
    .mockResolvedValueOnce({ data: [{ ...saved, name: 'Harbour', campaign_id: 'two' }] });
  const view = await show();
  view.rerender(<LiveRollTablesPanel campaignId="two" />);
  await waitFor(() => expect(exists('Harbour')).toBe(true));
  await act(async () => { resolve({ data: [saved] }); });
  expect(exists(saved.name)).toBe(false);
  expect(exists('Harbour')).toBe(true);
});

test('a partial import confirms each save once and leaves only unconfirmed input for retry', async () => {
  const first = 'Table Name: Ferry costs\n1: Free\n2: 2 gp';
  const second = 'Table Name: Harbour wind\n1: Still\n2: Strong';
  const accepted = (url, payload) => Promise.resolve({ data: { ...saved, ...payload, id: payload.name } });
  apiClient.post.mockImplementationOnce(accepted).mockRejectedValueOnce(new Error('interrupted'))
    .mockImplementationOnce(accepted);
  await show();
  click('Bulk Import');
  fireEvent.change(screen.getByLabelText('Bulk table text'), { target: { value: first + '\n---\n' + second } });
  await act(async () => { click('Import 2 Tables'); });
  expect(screen.getByLabelText('Bulk table text')).toHaveValue(second);
  expect(exists('Ferry costs')).toBe(true);
  expect(exists('Harbour wind')).toBe(false);
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('1 of 2 confirmed'));
  expect(toast.success).not.toHaveBeenCalled();
  await act(async () => { click('Import 1 Table'); });
  expect(apiClient.post.mock.calls.map(([, body]) => body.name)).toEqual(['Ferry costs', 'Harbour wind', 'Harbour wind']);
  expect(exists('Harbour wind')).toBe(true);
});

test('a switched sign-in stops a pending batch before the next request', async () => {
  let finish;
  apiClient.post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await show();
  click('Bulk Import');
  fireEvent.change(screen.getByLabelText('Bulk table text'), { target: { value: 'Rock\n1: Sharp\n---\nSand\n1: Soft' } });
  click('Import 2 Tables');
  await act(async () => auth('KeeperB'));
  await act(async () => { finish({ data: { ...saved, name: 'Rock' } }); });
  expect(apiClient.post).toHaveBeenCalledTimes(1);
  expect(exists('Rock')).toBe(false);
  expect(screen.queryByLabelText('Bulk table text')).toBeNull();
  expect(toast.success).not.toHaveBeenCalled();
});

test('a rejected write does not create a local copy', async () => {
  apiClient.post.mockRejectedValueOnce({ response: { status: 403 } });
  await show();
  await submit();
  expect(screen.getByRole('alert')).toHaveTextContent(/access/i);
  expect(JSON.stringify({ ...localStorage })).not.toContain('Ferry fares');
  expect(toast.success).not.toHaveBeenCalled();
  expect(toast.warning).not.toHaveBeenCalled();
});

test('draft edits and removal only affect owned storage and never replace a later edit in another tab', async () => {
  await show();
  await submit();
  click('Edit');
  fireEvent.change(screen.getByLabelText('Table name'), { target: { value: 'Red ferry' } });
  await act(async () => { click('Update Table'); });
  expect(exists('Red ferry')).toBe(true);
  const key = Object.keys(localStorage).find(item => item.startsWith('rqk.liveRollTables.v2.'));
  const changed = localStorage.getItem(key).replace('Red ferry', 'Blue ferry');
  localStorage.setItem(key, changed);
  await act(async () => { click('Delete'); });
  expect(localStorage.getItem(key)).toBe(changed);
  expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/could not save/i));
  await refresh();
  expect(exists('Blue ferry')).toBe(true);
  await act(async () => { click('Delete'); });
  expect(exists('Blue ferry')).toBe(false);
  expect(apiClient.delete).not.toHaveBeenCalled();
  expect(apiClient.put).not.toHaveBeenCalled();
});

test('recovers the same account’s offline pack with a warning but cannot offer an unowned draft', async () => {
  localStorage.setItem(oldKey, legacy);
  apiClient.get.mockResolvedValueOnce({ data: [saved], rqkOffline: true });
  await show();
  expect(exists(saved.name)).toBe(true);
  expect(screen.getByRole('status')).toHaveTextContent(/last confirmed/i);
  expect(screen.queryByRole('button', { name: 'Recover earlier drafts' })).toBeNull();
  expect(exists('Old draft')).toBe(false);
});

test('sign-in alone cannot restore the cached directory after a refused request and remount', async () => {
  const view = await show();
  await submit();
  apiClient.get.mockRejectedValueOnce({ response: { status: 403 } });
  await refresh();
  view.unmount();
  apiClient.get.mockResolvedValueOnce({ data: [saved], rqkOffline: true });
  await show();
  expect(screen.getByRole('alert')).toHaveTextContent(/access/i);
  expect(exists(saved.name)).toBe(false);
  expect(exists('Ferry fares')).toBe(false);
  await refresh();
  expect(exists('Ferry fares')).toBe(true);
});

test('opening and refreshing stay neutral while data is pending', async () => {
  let finish;
  apiClient.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await show();
  expect(screen.getByRole('status')).toHaveTextContent(/checking/i);
  expect(screen.queryByText('Campaign saved')).toBeNull();
  await act(async () => { finish({ data: [] }); });
  expect(screen.getByRole('status')).toHaveTextContent(/campaign tables/i);
});

test('a fresh read that changed the edited table cannot silently overwrite that newer version', async () => {
  await show();
  click(/High tides/);
  click('Edit');
  apiClient.get.mockResolvedValueOnce({ data: [{ ...saved, updated_at: '2026-12-18T16:15:00Z' }] });
  await refresh();
  await act(async () => { click('Update Table'); });
  expect(apiClient.put).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue(saved.name)).toBeVisible();
  expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/table changed/i));
});

test('an unconfirmed deletion cannot hide campaign data', async () => {
  apiClient.delete.mockResolvedValueOnce({ data: {} });
  await show();
  click(/High tides/);
  await act(async () => { click('Delete'); });
  expect(exists(saved.name)).toBe(true);
  expect(apiClient.delete).toHaveBeenCalledWith('/campaigns/one/tables/record1', { rqkExpectedAuthScope: 'user:keepera' });
  expect(toast.success).not.toHaveBeenCalled();
});

test('unreadable storage is preserved and cannot be replaced by a new draft', async () => {
  await show();
  await submit();
  const key = Object.keys(localStorage).find(item => item.startsWith('rqk.liveRollTables.v2.'));
  localStorage.setItem(key, '{broken');
  await refresh();
  expect(screen.getByRole('status')).toHaveTextContent(/drafts are unavailable/i);
  await submit('A different table');
  expect(localStorage.getItem(key)).toBe('{broken');
  expect(screen.getByDisplayValue('A different table')).toBeVisible();
});

test('a cached copy claiming a different campaign is never offered for recovery', async () => {
  const [draft] = JSON.parse(legacy);
  localStorage.setItem(oldKey, JSON.stringify([{ ...draft, campaign_id: 'two' }]));
  await show();
  expect(screen.queryByRole('button', { name: 'Recover earlier drafts' })).toBeNull();
  expect(exists('Old draft')).toBe(false);
});
