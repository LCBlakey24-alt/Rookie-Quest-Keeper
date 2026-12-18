import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { getSignInDestination } from './auth/SignInRedirect';
import apiClient from '@/lib/apiClient';
import { toast } from 'sonner';
import AuthPage from './AuthPage';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: { post: jest.fn() },
}));

jest.mock('sonner', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  },
}));

function renderAuthPage(initialPath = '/auth') {
  const onLogin = jest.fn();
  const view = render(
    <MemoryRouter initialEntries={[initialPath]}>
      <AuthPage onLogin={onLogin} />
    </MemoryRouter>
  );

  return { ...view, onLogin };
}

function CurrentLocation() {
  const location = useLocation();
  return <output aria-label="Current page">{location.pathname}{location.search}{location.hash}</output>;
}

describe('AuthPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('renders the login gateway with accessible tabs and fields', () => {
    renderAuthPage();

    expect(screen.getByTestId('auth-page')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /welcome back/i })).toBeInTheDocument();

    const signInTab = screen.getByRole('tab', { name: /sign in/i });
    const createAccountTab = screen.getByRole('tab', { name: /create account/i });

    expect(signInTab).toHaveAttribute('aria-selected', 'true');
    expect(createAccountTab).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByTestId('login-username')).toHaveAttribute('enterKeyHint', 'next');
    expect(screen.getByTestId('login-password')).toHaveAttribute('enterKeyHint', 'go');
  });

  test('keeps the login compact and offers demo access only when requested', async () => {
    renderAuthPage();
    expect(screen.queryByRole('complementary', { name: 'Rookie Quest Keeper account benefits' })).not.toBeInTheDocument();
    expect(screen.queryByText(/made for quick table access/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('demo-access-btn')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Other ways to enter'));
    const demoLink = await screen.findByTestId('demo-access-btn');
    expect(demoLink).toHaveAttribute('href', '/home?demo=1');
    expect(screen.getByText(/nothing can be saved, edited, or deleted/i)).toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  test('switches to registration and exposes password guidance', () => {
    renderAuthPage();

    fireEvent.click(screen.getByRole('tab', { name: /create account/i }));

    expect(screen.getByRole('heading', { name: /create your keeper account/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/email/i)).toBeRequired();
    expect(screen.getByLabelText(/table nickname/i)).not.toBeRequired();
    expect(screen.getByLabelText(/^password/i)).toHaveAttribute('minLength', '8');
    expect(screen.getByText(/password strength/i)).toBeInTheDocument();
    expect(screen.getByText(/confirm your password to catch typos/i)).toBeInTheDocument();
  });

  test('toggles password visibility without leaving the login flow', () => {
    renderAuthPage();

    const passwordInput = screen.getByTestId('login-password');
    const revealButton = screen.getByRole('button', { name: /show password/i });

    expect(passwordInput).toHaveAttribute('type', 'password');
    expect(revealButton).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(revealButton);

    expect(passwordInput).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: /hide password/i })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: /welcome back/i })).toBeInTheDocument();
  });

  test('opens the forgot password flow from the URL mode', () => {
    renderAuthPage('/auth?mode=forgot');

    expect(screen.getByRole('heading', { name: /reset your password/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/recovery email/i)).toHaveAttribute('type', 'email');
    expect(screen.getByLabelText(/recovery email/i)).toHaveAttribute('enterKeyHint', 'send');
    expect(screen.getByRole('button', { name: /send reset link/i })).toBeInTheDocument();
  });

  test('shows neutral recovery instructions without revealing registered addresses', async () => {
    apiClient.post.mockResolvedValueOnce({ data: { message: 'If an account exists with this email, a reset link will be sent' } });
    renderAuthPage('/auth?mode=forgot');
    fireEvent.change(screen.getByLabelText(/recovery email/i), { target: { value: ' player@example.com ' } });
    fireEvent.click(screen.getByRole('button', { name: /send reset link/i }));

    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/auth/forgot-password', { email: 'player@example.com' }));
    expect(screen.getByText(/if an account uses that email address/i)).toHaveAttribute('role', 'status');
    expect(screen.getByRole('button', { name: /send another link/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /reset your password/i })).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalledWith('Password reset email sent!');
  });

  test('displays a recovery service outage instead of claiming an email was sent', async () => {
    apiClient.post.mockRejectedValueOnce({ response: { status: 503, data: { detail: 'Password recovery is temporarily unavailable. Please try again later.' } } });
    renderAuthPage('/auth?mode=forgot');
    fireEvent.change(screen.getByLabelText(/recovery email/i), { target: { value: 'player@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /send reset link/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.queryByText(/if an account uses that email address/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send reset link/i })).toBeInTheDocument();
  });

  test('opens the reset password flow when a token is present', () => {
    renderAuthPage('/auth?token=abc123');

    expect(screen.getByRole('heading', { name: /choose a new password/i })).toBeInTheDocument();
    const passwordInput = screen.getByLabelText(/new password/i, { selector: 'input' });
    expect(passwordInput).toHaveAttribute('minLength', '8');
    expect(passwordInput).toHaveAttribute('enterKeyHint', 'done');
  });

  test('opens an emailed reset link, submits its token, and clears the old session on success', async () => {
    apiClient.post.mockResolvedValueOnce({ data: { message: 'Password reset successful' } });
    const onPasswordReset = jest.fn();
    render(
      <MemoryRouter initialEntries={['/reset-password?token=emailed-token-123']}>
        <AuthPage onPasswordReset={onPasswordReset} />
        <CurrentLocation />
      </MemoryRouter>
    );

    expect(screen.getByRole('heading', { name: /choose a new password/i })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/new password/i, { selector: 'input' }), {
      target: { value: 'NewRookPassword2026!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^reset password$/i }));

    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith('/auth/reset-password', {
        token: 'emailed-token-123',
        new_password: 'NewRookPassword2026!',
      });
      expect(onPasswordReset).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText('Current page')).toHaveTextContent('/auth');
    });
  });

  test('shows validation feedback before login submission', () => {
    renderAuthPage();

    fireEvent.click(screen.getByTestId('login-btn'));

    expect(apiClient.post).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('Please fill in all fields');
  });

  test('submits login credentials and reports the authenticated user', async () => {
    apiClient.post.mockResolvedValueOnce({ data: { token: 'keeper-token', username: 'Rook', is_admin: false } });
    const { onLogin } = renderAuthPage();

    fireEvent.change(screen.getByTestId('login-username'), { target: { value: ' player@example.com ' } });
    fireEvent.change(screen.getByTestId('login-password'), { target: { value: 'secret-table-key' } });
    fireEvent.click(screen.getByTestId('login-btn'));

    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith('/auth/login', {
        username: 'player@example.com',
        email: 'player@example.com',
        password: 'secret-table-key',
      });
    });

    expect(toast.success).toHaveBeenCalledWith('Welcome back!');
    expect(onLogin).toHaveBeenCalledWith('keeper-token', 'Rook', false);
    expect(toast.info).toHaveBeenCalledWith('Add a recovery email', expect.objectContaining({ action: expect.objectContaining({ label: 'Account settings' }) }));
  });

  test('clearly warns that public signup is adult-only and refuses registration until confirmed', () => {
    renderAuthPage('/auth?mode=register');
    const gate = screen.getByTestId('register-adult-attestation');
    expect(gate).toHaveAttribute('type', 'checkbox');
    expect(gate).toBeRequired();
    expect(gate).not.toBeChecked();
    expect(screen.getByText(/parent-managed child account process is not yet available/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/email/i, { selector: 'input' }), { target: { value: 'new@example.test' } });
    fireEvent.change(screen.getByLabelText(/^password/i, { selector: 'input' }), { target: { value: 'safe-password-123' } });
    fireEvent.change(screen.getByLabelText(/confirm password/i, { selector: 'input' }), { target: { value: 'safe-password-123' } });
    fireEvent.submit(document.getElementById('rqk-auth-panel-register'));
    expect(apiClient.post).not.toHaveBeenCalledWith('/auth/register', expect.anything());
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/adults aged 18 or over/i));
  });

  test('requires a fresh declaration when switching email or leaving registration', () => {
    renderAuthPage('/auth?mode=register');
    const gate = () => screen.getByTestId('register-adult-attestation');
    fireEvent.click(gate());
    expect(gate()).toBeChecked();
    fireEvent.change(screen.getByLabelText(/email/i, { selector: 'input' }), { target: { value: 'other@example.test' } });
    expect(gate()).not.toBeChecked();
    fireEvent.click(gate());
    fireEvent.click(screen.getByRole('tab', { name: 'Sign in' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Create account' }));
    expect(gate()).not.toBeChecked();
  });

  test('creates an account with email and password without a nickname', async () => {
    apiClient.post.mockResolvedValueOnce({ data: { token: 'new-token', username: 'hero', email: 'hero@example.com' } });
    const { onLogin } = renderAuthPage();
    fireEvent.click(screen.getByRole('tab', { name: /create account/i }));
    fireEvent.change(screen.getByLabelText(/email/i, { selector: 'input' }), { target: { value: 'Hero@Example.com' } });
    fireEvent.change(screen.getByLabelText(/^password/i, { selector: 'input' }), { target: { value: 'strong-password' } });
    fireEvent.change(screen.getByLabelText(/confirm password/i, { selector: 'input' }), { target: { value: 'strong-password' } });
    fireEvent.click(screen.getByTestId('register-adult-attestation'));
    fireEvent.submit(document.getElementById('rqk-auth-panel-register'));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/auth/register', {
      email: 'Hero@Example.com', password: 'strong-password', adult_self_attested: true,
    }));
    expect(onLogin).toHaveBeenCalledWith('new-token', 'hero', undefined);
  });

  test('keeps a sheet destination when switching auth tabs and signing in', async () => {
    apiClient.post.mockResolvedValueOnce({ data: { token: 'keeper-token', username: 'Rook' } });
    render(<MemoryRouter initialEntries={[{
      pathname: '/auth', state: { from: { pathname: '/characters/hero-1', search: '?tab=spells', hash: '#prepared' } },
    }]}><AuthPage /><CurrentLocation /></MemoryRouter>);
    fireEvent.click(screen.getByRole('tab', { name: /create account/i }));
    fireEvent.click(screen.getByRole('tab', { name: /sign in/i }));
    fireEvent.change(screen.getByTestId('login-username'), { target: { value: 'Rook' } });
    fireEvent.change(screen.getByTestId('login-password'), { target: { value: 'secret-table-key' } });
    fireEvent.click(screen.getByTestId('login-btn'));
    await waitFor(() => expect(screen.getByLabelText('Current page')).toHaveTextContent('/characters/hero-1?tab=spells#prepared'));
  });

  test.each([undefined, { pathname: 'https://outside.example' }, { pathname: '//outside.example' }, { pathname: '/\\outside.example' }, { pathname: '/auth' }])('rejects unsafe or looping sign-in destinations: %j', from => {
    expect(getSignInDestination(from).to).toBe('/home');
  });

  test('preserves the Live Play combat handoff state', () => {
    const state = { campaignId: 'campaign-1', source: 'live-play' };
    expect(getSignInDestination({ pathname: '/combat', state })).toEqual({ to: '/combat', state });
  });
});
