import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';

import AccountSettings from './AccountSettings';
import { setAuthToken, clearAuthToken } from '@/lib/auth';
import apiClient from '@/lib/apiClient';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    delete: jest.fn(),
  },
}));

jest.mock('sonner', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  },
}));

beforeEach(() => {
  setAuthToken(['fixture', btoa(JSON.stringify({ sub: 'GoogleRook' })), 'fixture'].join('.'));
});
afterEach(clearAuthToken);

describe('AccountSettings Google-only password flow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    apiClient.get.mockResolvedValue({
      status: 200,
      data: {
        username: 'GoogleRook',
        email: 'google-player@example.invalid',
        auth_provider: 'google',
        password_login_enabled: false,
      },
    });
    apiClient.post.mockResolvedValue({ status: 200, data: { message: 'If an account exists with this email, a reset link will be sent' } });
  });

  test('offers an email setup link instead of asking for an unknown current password', async () => {
    render(
      <MemoryRouter>
        <AccountSettings username="GoogleRook" onLogout={jest.fn()} />
      </MemoryRouter>,
    );

    const setupButton = await screen.findByTestId('google-password-setup-btn');
    expect(screen.queryByTestId('current-password')).not.toBeInTheDocument();
    expect(setupButton).toHaveTextContent('Email me a password setup link');

    fireEvent.click(setupButton);

    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith('/auth/forgot-password', {
        email: 'google-player@example.invalid',
      }, { rqkExpectedAccount: 'GoogleRook' });
    });
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith(
      'Setup link requested. Check your recovery inbox and spam folder.',
    );
  });

  test('asks for a recovery email before password setup when none is saved', async () => {
    apiClient.get.mockResolvedValueOnce({
      status: 200,
      data: {
        username: 'GoogleRook',
        email: null,
        auth_provider: 'google',
        password_login_enabled: false,
      },
    });

    render(
      <MemoryRouter>
        <AccountSettings username="GoogleRook" onLogout={jest.fn()} />
      </MemoryRouter>,
    );

    const setupButton = await screen.findByTestId('google-password-setup-btn');
    expect(setupButton).toBeDisabled();
    expect(setupButton).toHaveTextContent('Add a recovery email first');
  });
});


test('shows the normal password form after a Google account establishes password login', async () => {
  apiClient.get.mockResolvedValueOnce({
    status: 200,
    data: {
      username: 'GoogleRook',
      email: 'google-player@example.invalid',
      auth_provider: 'google',
      password_login_enabled: true,
    },
  });

  render(
    <MemoryRouter>
      <AccountSettings username="GoogleRook" onLogout={jest.fn()} />
    </MemoryRouter>,
  );

  expect(await screen.findByTestId('current-password')).toBeInTheDocument();
  expect(screen.queryByTestId('google-password-setup-btn')).not.toBeInTheDocument();
});

test('offers Log out at the top of the page', async () => {
  apiClient.get.mockResolvedValue({ status: 200, data: { username: 'GoogleRook', email: 'google-player@example.invalid', auth_provider: 'password', password_login_enabled: true } });
  const onLogout = jest.fn();
  render(
    <MemoryRouter>
      <AccountSettings username="GoogleRook" onLogout={onLogout} />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByTestId('account-logout-btn'));
  expect(onLogout).toHaveBeenCalledTimes(1);
});
