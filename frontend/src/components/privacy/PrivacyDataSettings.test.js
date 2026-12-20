import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PrivacyDataSettings from './PrivacyDataSettings';
import apiClient from '@/lib/apiClient';
import { ANALYTICS_KEY, analyticsKey } from '@/privacy/analyticsConsent';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), put: jest.fn() },
}));
jest.mock('@/lib/auth', () => ({
  getAuthToken: () => globalThis.localStorage.getItem('dm_token'),
  adultPreferenceId: token => token,
  getStoredAuthUsername: () => 'TestPlayer',
  AUTH_USERNAME_KEY: 'dm_username',
  AUTH_TOKEN_KEY: 'dm_token',
}));

function storageChange(key) {
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key })); });
}

describe('Privacy controls on a shared device', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    localStorage.setItem('dm_token', 'accountA');
    apiClient.get.mockResolvedValue({ data: { granted: false } });
    window.history.replaceState({}, '', '/account');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.history.replaceState({}, '', '/');
    delete window.posthog;
  });

  test('ordinary gameplay and unrelated storage writes do not trigger permission reads', () => {
    window.history.replaceState({}, '', '/home');
    render(<PrivacyDataSettings />);
    storageChange('wheel-position');
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  test('withdrawing analytics in another tab stops tracking even away from settings', () => {
    window.history.replaceState({}, '', '/home');
    window.posthog = { opt_out_capturing: jest.fn() };
    render(<PrivacyDataSettings />);
    storageChange(ANALYTICS_KEY);
    expect(window.posthog.opt_out_capturing).toHaveBeenCalledTimes(1);
  });

  test('a different session sees its own setting and can opt in without a reload', async () => {
    localStorage.setItem(analyticsKey(), 'granted');
    render(<><div className="account-settings-privacy-slot" /><PrivacyDataSettings /></>);
    expect(await screen.findByRole('button', { name: 'Turn analytics off' })).toBeEnabled();
    localStorage.setItem('dm_token', 'accountB');
    storageChange('dm_token');
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Allow analytics' }));
    expect(localStorage.getItem(analyticsKey())).toBe('granted');
    expect(screen.getByRole('button', { name: 'Turn analytics off' })).toBeEnabled();
  });

  test('a blocked storage write never displays a saved analytics preference', async () => {
    localStorage.setItem(analyticsKey(), 'granted');
    render(<><div className="account-settings-privacy-slot" /><PrivacyDataSettings /></>);
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledTimes(1));
    jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('storage blocked'); });
    fireEvent.click(screen.getByRole('button', { name: 'Turn analytics off' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not save/i);
    expect(screen.getByRole('button', { name: 'Turn analytics off' })).toBeEnabled();
  });
});
