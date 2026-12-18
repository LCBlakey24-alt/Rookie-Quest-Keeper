import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { toast } from 'sonner';
import { setAuthToken, clearAuthToken } from '@/lib/auth';
import UploadTab from './UploadTab';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: {} }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

const key = 'rqk.gm.assets.c';
const original = JSON.stringify([{ id: 'old', name: 'Map.png', type: 'map', fileType: 'image/png', notes: 'Prep' }]);
const add = (view, name = 'Gate.png') => fireEvent.change(view.container.querySelector('input[type=file]'), {
  target: { files: [new File(['image'], name, { type: 'image/png' })] },
});
const signIn = sub => setAuthToken(`test.${btoa(JSON.stringify({ sub }))}.fixture`);
beforeEach(() => {
  jest.clearAllMocks();
  signIn('fixture-gm');
  localStorage.setItem(key, original);
});
afterEach(() => { jest.restoreAllMocks(); clearAuthToken(); localStorage.clear(); });

test.each(['broken', '{}', '[null]'])('preserves unreadable library %s until a successful retry', raw => {
  localStorage.setItem(key, raw);
  render(<UploadTab campaignId="c" />);
  expect(localStorage.getItem(key)).toBe(raw);
  expect(screen.getByRole('alert')).toHaveTextContent(/could not read/i);
  expect(screen.queryByText('No assets here yet')).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Add Files' })[0]).toBeDisabled();
  localStorage.setItem(key, original);
  fireEvent.click(screen.getByRole('button', { name: 'Retry loading' }));
  expect(screen.getByText('Map.png')).toBeVisible();
});

test('a quota failure keeps both the saved copy and pending work until a successful retry', async () => {
  const view = render(<UploadTab campaignId="c" />);
  const write = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
  add(view);
  await screen.findByText('Gate.png');
  expect(toast.success).not.toHaveBeenCalled();
  expect(localStorage.getItem(key)).toBe(original);
  expect(screen.getByRole('alert')).toHaveTextContent(/could not save/i);
  const canLeave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  expect(canLeave()).toBe(false);
  write.mockRestore();
  fireEvent.click(screen.getByRole('button', { name: 'Retry save' }));
  expect(canLeave()).toBe(true);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(JSON.parse(localStorage.getItem(key)).map(a => a.name)).toEqual(['Gate.png', 'Map.png']);
});

test('an intervening edit in another tab survives a stale write', () => {
  render(<UploadTab campaignId="c" />);
  fireEvent.click(screen.getByText('Map.png'));
  localStorage.setItem(key, original.replace('Prep', 'Newer notes'));
  fireEvent.change(screen.getByLabelText('GM notes'), { target: { value: 'My notes' } });
  expect(JSON.parse(localStorage.getItem(key))[0].notes).toBe('Newer notes');
  expect(screen.getByRole('alert')).toHaveTextContent(/another tab/i);
  expect(screen.getByLabelText('GM notes')).toHaveValue('My notes');
});

test.each(['campaign', 'account'])('a delayed file read cannot move into a new %s', async change => {
  let finish;
  jest.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function read() {
    finish = () => { Object.defineProperty(this, 'result', { value: 'data:image/png;base64,AA==' }); this.onload(); };
  });
  const view = render(<UploadTab campaignId="c" />);
  add(view);
  if (change === 'campaign') view.rerender(<UploadTab campaignId="d" />);
  else signIn('other-gm');
  await act(async () => finish());
  expect(screen.queryByText('Gate.png')).toBeNull();
  expect(localStorage.getItem(key)).toBe(original);
  expect(localStorage.getItem('rqk.gm.assets.d')).toBeNull();
  expect(toast.success).not.toHaveBeenCalled();
});

test('opening a campaign does not rewrite its local library', () => {
  const write = jest.spyOn(Storage.prototype, 'setItem');
  render(<UploadTab campaignId="c" />);
  expect(screen.getByText('Map.png')).toBeVisible();
  expect(write).not.toHaveBeenCalledWith(key, expect.anything());
});

test('failed file reads do not stage metadata as a successful preview', async () => {
  jest.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function read() { this.onerror(); });
  const view = render(<UploadTab campaignId="c" />);
  add(view);
  expect(await screen.findByText(/Gate.png.*could not be read/)).toBeVisible();
  expect(localStorage.getItem(key)).toBe(original);
  expect(toast.success).not.toHaveBeenCalled();
});
