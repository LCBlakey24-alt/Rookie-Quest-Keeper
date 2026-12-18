import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PrivacyDataSettings from './PrivacyDataSettings';
import apiClient from '@/lib/apiClient';
import { ANALYTICS_KEY } from '@/privacy/analyticsConsent';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), put: jest.fn() },
}));
jest.mock('@/lib/auth', () => ({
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

  test('a blocked storage write never displays a saved analytics preference', async () => {
    localStorage.setItem(ANALYTICS_KEY, 'granted');
    render(<><div className="account-settings-privacy-slot" /><PrivacyDataSettings /></>);
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledTimes(1));
    jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('storage blocked'); });
    fireEvent.click(screen.getByRole('button', { name: 'Turn analytics off' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not save/i);
    expect(screen.getByRole('button', { name: 'Turn analytics off' })).toBeEnabled();
  });
});
