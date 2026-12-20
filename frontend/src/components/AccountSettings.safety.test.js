import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import { clearAuthToken, getAuthToken, setAuthToken, setStoredAuthUsername } from '@/lib/auth';
import { clearCurrentOfflineAccountData } from '@/offline/offlineApiCache';
import { clearOfflineMediaCache } from '@/offline/offlineMediaCache';
import AccountSettings from './AccountSettings';

jest.mock('@/lib/apiClient', () => ({ get: jest.fn(), put: jest.fn(), post: jest.fn(), delete: jest.fn() }));
jest.mock('@/offline/offlineApiCache', () => ({ clearCurrentOfflineAccountData: jest.fn() }));
jest.mock('@/offline/offlineMediaCache', () => ({ clearOfflineMediaCache: jest.fn() }));
jest.mock('@/components/privacy/PrivacyRightsPanel', () => () => <div>Privacy requests</div>);
jest.mock('@/components/dice3d/DiceRollerStylePicker', () => () => <div>Dice options</div>);
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));

const token = (sub, version = 0) => ['fixture', btoa(JSON.stringify({ sub, tv: version, exp: 4102444800 })), 'fixture'].join('.');
const owner = 'AccountFixture';
const profile = { username: owner, email: 'before@example.invalid', auth_provider: 'password', password_login_enabled: true };
const config = { rqkExpectedAccount: owner };
const response = data => ({ status: 200, data });
const deletion = { username: owner, message: 'Account deleted', deleted: { users: 1 } };
const onLogout = jest.fn();
const view = () => render(<MemoryRouter><AccountSettings username={owner} onLogout={onLogout} /></MemoryRouter>);
const byId = id => screen.getByTestId(id);
const change = (id, value) => fireEvent.change(byId(id), { target: { value } });
const click = id => fireEvent.click(byId(id));
const beginDeletion = async () => {
  view();
  fireEvent.click(await screen.findByTestId('delete-account-btn'));
  change('delete-confirm-input', 'DELETE');
  click('confirm-delete-btn');
};
const login = name => { setStoredAuthUsername(name); setAuthToken(token(name)); };
beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  login(owner);
  apiClient.get.mockResolvedValue(response(profile));
});
afterEach(() => { clearAuthToken(); localStorage.clear(); });

test.each([{}, { offline: true }, { ...profile, username: 'Other' }, { ...profile, email: {} }])(
  'an unavailable or mismatched profile keeps account actions closed until retry %#', async data => {
    apiClient.get.mockResolvedValueOnce(response(data));
    view();
    expect(await screen.findByText(/Could not load your profile/i)).toBeVisible();
    expect(screen.queryByTestId('delete-account-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('profile-email')).not.toBeInTheDocument();
    expect(screen.queryByTestId('current-password')).not.toBeInTheDocument();
    expect(byId('account-logout-btn')).toBeEnabled();
    expect(screen.getByText('Privacy requests')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Retry profile' }));
    expect(await screen.findByTestId('profile-email')).toHaveValue(profile.email);
    expect(apiClient.get).toHaveBeenCalledWith('/account/profile', config);
  });

test('an interrupted profile load supports retry and never claims the account is empty', async () => {
  apiClient.get.mockRejectedValueOnce(new Error('temporary'));
  view();
  fireEvent.click(await screen.findByRole('button', { name: 'Retry profile' }));
  expect(await screen.findByTestId('profile-username')).toHaveValue(owner);
});

test.each([{}, { email: 'wrong@example.invalid' }, { email: 'next@example.invalid', message: 'other' }])(
  'unconfirmed profile updates retain the email draft and allow a confirmed retry %#', async data => {
    view();
    await screen.findByTestId('profile-email');
    apiClient.put.mockResolvedValueOnce(response(data));
    change('profile-email', 'Next@example.invalid');
    click('save-profile-btn');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/profile update unconfirmed/i)));
    expect(toast.success).not.toHaveBeenCalled();
    expect(byId('profile-email')).toHaveValue('Next@example.invalid');
    expect(byId('save-profile-btn')).toBeEnabled();
    apiClient.put.mockResolvedValueOnce(response({ email: 'next@example.invalid', message: 'Account updated successfully' }));
    click('save-profile-btn');
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(apiClient.put).toHaveBeenCalledWith('/account/update', { email: 'Next@example.invalid' }, config);
    expect(byId('profile-email')).toHaveValue('next@example.invalid');
    expect(byId('save-profile-btn')).toBeDisabled();
  });

test.each([{}, { offline: true }, { ...deletion, username: 'Other' }, { ...deletion, deleted: { users: 0 } },
  { ...deletion, message: 'Other' }])('invalid deletion receipt never clears any device data or logs out %#', async data => {
  apiClient.delete.mockResolvedValueOnce(response(data));
  await beginDeletion();
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/account deletion unconfirmed/i)));
  expect(apiClient.delete).toHaveBeenCalledWith('/account/delete', config);
  expect(byId('confirm-delete-btn')).toBeDisabled();
  expect(onLogout).not.toHaveBeenCalled();
  expect(clearCurrentOfflineAccountData).not.toHaveBeenCalled();
  expect(clearOfflineMediaCache).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
});

test('only a confirmed deletion starts cleanup, once, even if device storage fails', async () => {
  let resolve;
  apiClient.delete.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  clearOfflineMediaCache.mockRejectedValueOnce(new Error('unavailable'));
  await beginDeletion();
  click('confirm-delete-btn');
  expect(apiClient.delete).toHaveBeenCalledTimes(1);
  expect(clearOfflineMediaCache).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
  await act(async () => resolve(response(deletion)));
  expect(clearOfflineMediaCache).toHaveBeenCalledTimes(1);
  expect(clearCurrentOfflineAccountData).toHaveBeenCalledTimes(1);
  expect(onLogout).toHaveBeenCalledTimes(1);
  expect(toast.success).toHaveBeenCalledTimes(1);
});

test.each(['request', 'cleanup'])('an account switch during %s protects the signed-in account', async stage => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  apiClient.delete.mockResolvedValueOnce(stage === 'request' ? pending : response(deletion));
  if (stage === 'cleanup') clearCurrentOfflineAccountData.mockResolvedValueOnce(pending);
  await beginDeletion();
  if (stage === 'cleanup') await waitFor(() => expect(clearCurrentOfflineAccountData).toHaveBeenCalled());
  login('Other');
  localStorage.setItem('rqk.aiDataConsent:account:other', 'granted');
  localStorage.setItem('rqk.analyticsConsent', 'granted');
  await act(async () => resolve(response(deletion)));
  expect(localStorage.getItem('rqk.aiDataConsent:account:other')).toBe('granted');
  expect(localStorage.getItem('rqk.analyticsConsent')).toBe('granted');
  expect(clearOfflineMediaCache).toHaveBeenCalledTimes(stage === 'request' ? 0 : 1);
  expect(onLogout).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
  expect(toast.error).not.toHaveBeenCalled();
});

test('a wrong-subject password response cannot replace a valid session', async () => {
  const message = 'Password changed successfully';
  apiClient.post.mockResolvedValueOnce(response({ message, token: token('Other', 1) }));
  view();
  await screen.findByTestId('current-password');
  const entered = require('crypto').randomBytes(16).toString('hex');
  change('current-password', entered);
  change('new-password', entered + 'a');
  change('confirm-password', entered + 'a');
  click('change-password-btn');
  await waitFor(() => expect(toast.error).toHaveBeenCalled());
  expect(getAuthToken() === token(owner)).toBe(true);
  expect(toast.success).not.toHaveBeenCalled();
  apiClient.post.mockResolvedValueOnce(response({ message, token: token(owner, 1) }));
  click('change-password-btn');
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  expect(getAuthToken() === token(owner, 1)).toBe(true);
});

test.each([
  { account_id: 'other-account', exp: 4102444800 },
  { account_id: 'original-account', typ: 'child', exp: 4102444800 },
  { account_id: 'original-account' },
  { account_id: 'original-account', exp: 1 },
])('a renewal with a different identity, access level or invalid lifetime cannot replace a valid session %#', async claims => {
  const session = payload => ['fixture', btoa(JSON.stringify({ sub: owner, ...payload })), 'fixture'].join('.');
  const current = session({ account_id: 'original-account', exp: 4102444800 });
  setAuthToken(current);
  apiClient.post.mockResolvedValueOnce(response({ message: 'Password changed successfully', token: session(claims) }));
  view();
  await screen.findByTestId('current-password');
  const entered = require('crypto').randomBytes(16).toString('hex');
  change('current-password', entered);
  change('new-password', entered + 'a');
  change('confirm-password', entered + 'a');
  click('change-password-btn');
  await waitFor(() => expect(toast.error).toHaveBeenCalled());
  expect(getAuthToken() === current).toBe(true);
  expect(toast.success).not.toHaveBeenCalled();
});
