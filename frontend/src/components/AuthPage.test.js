import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

const freshValue = () => require('crypto').randomBytes(20).toString('hex');
const disposablePassword = freshValue();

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
    apiClient.post.mockResolvedValueOnce({ status: 200, data: { message: 'If an account exists with this email, a reset link will be sent' } });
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

  test('an unconfirmed request does not promise a link, even after an earlier success', async () => {
    apiClient.post.mockResolvedValueOnce({ status: 200, data: {
      message: 'If an account exists with this email, a reset link will be sent',
    } }).mockResolvedValueOnce({ status: 200, data: {} });
    renderAuthPage('/auth?mode=forgot');
    fireEvent.change(screen.getByLabelText(/recovery email/i), { target: { value: 'player@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /send reset link/i }));
    fireEvent.click(await screen.findByRole('button', { name: /send another link/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not confirm/i);
    expect(screen.queryByText(/if an account uses/i)).toBeNull();
  });

  function resetForm(path) {
    const onPasswordReset = jest.fn();
    render(
      <React.StrictMode>
        <MemoryRouter initialEntries={[path]}>
          <AuthPage onPasswordReset={onPasswordReset} />
          <CurrentLocation />
        </MemoryRouter>
      </React.StrictMode>
    );
    return onPasswordReset;
  }

  function submitNewPassword() {
    const field = screen.getByLabelText(/new password/i, { selector: 'input' });
    expect(field).toHaveAttribute('minLength', '8');
    expect(field).toHaveAttribute('enterKeyHint', 'done');
    fireEvent.change(field, { target: { value: disposablePassword } });
    fireEvent.click(screen.getByRole('button', { name: /^reset password$/i }));
  }

  test.each(['/auth?', '/reset-password?', '/reset-password#'])(
    'clears the address bar and confirms a one-time reset via %s', async prefix => {
      const token = freshValue();
      apiClient.post.mockResolvedValueOnce({ status: 200, data: { message: 'Password reset successful' } });
      const onReset = resetForm(prefix + 'token=' + token);
      expect(screen.getByRole('heading', { name: /choose a new password/i })).toBeVisible();
      expect(screen.getByLabelText('Current page').textContent === prefix.slice(0, -1)).toBe(true);
      submitNewPassword();
      await waitFor(() => expect(onReset).toHaveBeenCalledTimes(1));
      expect(apiClient.post).toHaveBeenCalledTimes(1);
      const [route, body] = apiClient.post.mock.calls[0];
      expect(route).toBe('/auth/reset-password');
      expect(body.token === token && body.new_password === disposablePassword).toBe(true);
      await waitFor(() => expect(screen.getByLabelText('Current page')).toHaveTextContent('/auth'));
    });

  test.each(['/reset-password', '/reset-password?token=', '/reset-password#token=one&token=two',
    '/reset-password?token=one#token=two'])('missing or ambiguous links offer a new request %#', path => {
    resetForm(path);
    expect(screen.getByLabelText(/recovery email/i)).toBeVisible();
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  test.each([{ status: 200, data: {} }, { status: 202, data: { message: 'Password reset successful' } },
    { status: 200, rqkOffline: true, data: { message: 'Password reset successful' } }])(
    'an unconfirmed reset never ends the session and keeps the form usable %#', async reply => {
      apiClient.post.mockResolvedValueOnce(reply);
      const onReset = resetForm('/reset-password#token=' + freshValue());
      submitNewPassword();
      expect(await screen.findByRole('alert')).toHaveTextContent(/unconfirmed/i);
      expect(onReset).not.toHaveBeenCalled();
      expect(toast.success).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: /request a fresh link/i }));
      expect(screen.getByLabelText(/recovery email/i)).toBeVisible();
      expect(screen.queryByRole('alert')).toBeNull();
    });

  test('overlong Unicode passwords can be corrected without spending a link', async () => {
    resetForm('/reset-password#token=' + freshValue());
    const field = screen.getByLabelText(/new password/i, { selector: 'input' });
    fireEvent.change(field, { target: { value: '界'.repeat(25) } });
    fireEvent.click(screen.getByRole('button', { name: /^reset password$/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/72 bytes/);
    expect(apiClient.post).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: disposablePassword } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('only submits once and leaves a later sign-in alone', async () => {
    let resolve;
    apiClient.post.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const onReset = resetForm('/reset-password#token=' + freshValue());
    submitNewPassword();
    fireEvent.submit(document.getElementById('rqk-auth-panel-reset'));
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    localStorage.setItem('dm_token', freshValue());
    try {
      await act(async () => resolve({ status: 200, data: { message: 'Password reset successful' } }));
      expect(onReset).not.toHaveBeenCalled();
      expect(toast.success).toHaveBeenCalledTimes(1);
    } finally { localStorage.removeItem('dm_token'); }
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
    fireEvent.change(screen.getByTestId('login-password'), { target: { value: disposablePassword } });
    fireEvent.click(screen.getByTestId('login-btn'));

    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith('/auth/login', {
        username: 'player@example.com',
        email: 'player@example.com',
        password: disposablePassword,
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
    fireEvent.change(screen.getByLabelText(/^password/i, { selector: 'input' }), { target: { value: disposablePassword } });
    fireEvent.change(screen.getByLabelText(/confirm password/i, { selector: 'input' }), { target: { value: disposablePassword } });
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
    fireEvent.change(screen.getByLabelText(/^password/i, { selector: 'input' }), { target: { value: disposablePassword } });
    fireEvent.change(screen.getByLabelText(/confirm password/i, { selector: 'input' }), { target: { value: disposablePassword } });
    fireEvent.click(screen.getByTestId('register-adult-attestation'));
    fireEvent.submit(document.getElementById('rqk-auth-panel-register'));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/auth/register', {
      email: 'Hero@Example.com', password: disposablePassword, adult_self_attested: true,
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
    fireEvent.change(screen.getByTestId('login-password'), { target: { value: disposablePassword } });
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
