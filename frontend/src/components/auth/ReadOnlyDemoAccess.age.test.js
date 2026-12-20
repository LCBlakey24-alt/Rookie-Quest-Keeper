import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import apiClient from '@/lib/apiClient';
import { toast } from 'sonner';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true, default: { post: jest.fn() },
}));
jest.mock('sonner', () => ({
  toast: { error: jest.fn(), success: jest.fn(), info: jest.fn() },
}));

// The Google widget loads lazily only on the optional sign-in panel.
process.env.REACT_APP_GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
const AuthPage = require('../AuthPage').default;
const onLogin = jest.fn();
const session = username => {
  const claims = btoa(JSON.stringify({ sub: username, exp: Date.now() / 1000 + 300 }));
  return { status: 200, data: { token: ['fixture', claims, 'fixture'].join('.'), username } };
};

describe('Google account registration age gate', () => {
  let callback;
  beforeEach(() => {
    jest.clearAllMocks();
    callback = null;
    window.google = { accounts: { id: {
      initialize: jest.fn(({ callback: cb }) => { callback = cb; }),
      renderButton: jest.fn(),
      cancel: jest.fn(),
    } } };
  });

  afterEach(() => {
    delete window.google;
    document.getElementById('rqk-google-identity-services')?.remove();
    localStorage.clear();
  });

  const show = () => {
    render(<MemoryRouter initialEntries={['/auth']}><AuthPage onLogin={onLogin} /></MemoryRouter>);
    fireEvent.click(screen.getByText('Other ways to enter'));
  };

  test('existing Google users sign in without a new age statement', async () => {
    apiClient.post.mockResolvedValueOnce(session('ExistingMember'));
    show();
    await waitFor(() => expect(typeof callback).toBe('function'));
    await act(async () => { callback({ credential: 'existing-credential' }); });
    expect(apiClient.post).toHaveBeenCalledWith('/auth/google', { credential: 'existing-credential' }, { rqkSessionCurrent: expect.any(Function) });
    expect(onLogin).toHaveBeenCalledWith(expect.any(String), 'ExistingMember', undefined);
    expect(screen.queryByTestId('google-adult-attestation')).not.toBeInTheDocument();
  });

  test('a different Google credential cannot reuse a previous declaration', async () => {
    apiClient.post
      .mockResolvedValueOnce({ status: 200, data: { requires_username: true, suggested_username: 'One' } })
      .mockResolvedValueOnce({ status: 200, data: { requires_username: true, suggested_username: 'Two' } });
    show();
    await waitFor(() => expect(typeof callback).toBe('function'));
    await act(async () => { callback({ credential: 'first' }); });
    fireEvent.click(screen.getByTestId('google-adult-attestation'));
    await act(async () => { callback({ credential: 'second' }); });
    expect(screen.getByTestId('google-adult-attestation')).not.toBeChecked();
  });

  test('new Google users must explicitly confirm age before creating an account', async () => {
    apiClient.post
      .mockResolvedValueOnce({ status: 200, data: { requires_username: true, suggested_username: 'NewRook' } })
      .mockResolvedValueOnce(session('NewRook'));
    show();
    await waitFor(() => expect(typeof callback).toBe('function'));
    await act(async () => { callback({ credential: 'new-credential' }); });
    expect(await screen.findByTestId('google-adult-attestation')).toBeRequired();
    const age = screen.getByTestId('google-adult-attestation');
    expect(fireEvent.invalid(age)).toBe(false);
    expect(age).toHaveFocus();
    expect(age).toHaveAccessibleDescription(/tick the box/);
    fireEvent.click(age);
    expect(age).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByText(/tick the box/)).toBeNull();
    fireEvent.click(age);
    const form = screen.getByTestId('google-adult-attestation').closest('form');
    fireEvent.submit(form);
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('at least 18'));

    fireEvent.click(screen.getByTestId('google-adult-attestation'));
    fireEvent.submit(form);
    await waitFor(() => expect(apiClient.post).toHaveBeenLastCalledWith('/auth/google', {
      credential: 'new-credential', username: 'NewRook', adult_self_attested: true,
    }, { rqkSessionCurrent: expect.any(Function) }));
  });

  test('a stale widget cannot sign anyone in after the panel was closed', async () => {
    show();
    await waitFor(() => expect(typeof callback).toBe('function'));
    const oldCallback = callback;
    fireEvent.click(screen.getByText('Other ways to enter'));
    await waitFor(() => expect(screen.queryByTestId('demo-access-btn')).not.toBeInTheDocument());
    await act(async () => oldCallback({ credential: 'late' }));
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(onLogin).not.toHaveBeenCalled();
  });

  test('a delayed response is ignored after closing and cannot be submitted twice', async () => {
    let finish;
    apiClient.post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    show();
    await waitFor(() => expect(typeof callback).toBe('function'));
    act(() => {
      callback({ credential: 'first' });
      callback({ credential: 'again' });
    });
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Other ways to enter'));
    await waitFor(() => expect(screen.queryByTestId('demo-access-btn')).not.toBeInTheDocument());
    await act(async () => finish(session('Member')));
    expect(onLogin).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByTestId('login-btn')).toBeEnabled();
  });

  test('cannot submit an invalid Google response as a session', async () => {
    apiClient.post.mockResolvedValueOnce({ status: 200, data: { username: 'Member' } });
    show();
    await waitFor(() => expect(typeof callback).toBe('function'));
    await act(async () => callback({ credential: 'fixture' }));
    expect(onLogin).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/confirm/i));
  });

  test('a blocked script offers a working retry and keeps demo and password entry', async () => {
    const google = window.google;
    delete window.google;
    show();
    await screen.findByTestId('demo-access-btn');
    const script = document.getElementById('rqk-google-identity-services');
    await act(async () => fireEvent.error(script));
    expect(script.isConnected).toBe(false);
    expect(screen.getByTestId('login-btn')).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry Google sign-in' }));
    const retry = document.getElementById('rqk-google-identity-services');
    window.google = google;
    await act(async () => fireEvent.load(retry));
    expect(window.google.accounts.id.renderButton).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Retry Google sign-in')).not.toBeInTheDocument();
    expect(screen.getByTestId('demo-access-btn')).toBeInTheDocument();
  });

  test('a stalled script times out without blocking the password option', async () => {
    delete window.google;
    show();
    await screen.findByTestId('demo-access-btn');
    // Retry under a fake clock after the first attempt fails.
    await act(async () => fireEvent.error(document.getElementById('rqk-google-identity-services')));
    jest.useFakeTimers();
    try {
      fireEvent.click(screen.getByText('Retry Google sign-in'));
      expect(screen.queryByText('Retry Google sign-in')).toBeNull();
      await act(async () => { jest.advanceTimersByTime(12001); });
      expect(screen.getByText('Retry Google sign-in')).toBeEnabled();
      expect(screen.getByTestId('login-btn')).toBeEnabled();
    } finally { jest.useRealTimers(); }
  });

  test('switching accounts clears the attestation and ignores the retired widget', async () => {
    apiClient.post.mockResolvedValueOnce({ status: 200, data: { requires_username: true, suggested_username: 'First' } });
    show();
    await waitFor(() => expect(typeof callback).toBe('function'));
    const first = callback;
    await act(async () => first({ credential: 'first' }));
    fireEvent.click(screen.getByTestId('google-adult-attestation'));
    fireEvent.click(screen.getByText('Choose a different Google account'));
    await waitFor(() => expect(callback).not.toBe(first));
    await act(async () => first({ credential: 'stale' }));
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('google-adult-attestation')).toBeNull();
  });
});
