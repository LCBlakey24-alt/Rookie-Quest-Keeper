import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams, useNavigate, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { Mail, Lock, User, ArrowLeft, ShieldCheck, Eye, EyeOff, BookOpen, Sparkles } from 'lucide-react';
import { getAuthToken } from '@/lib/auth';
import apiClient from '@/lib/apiClient';
import { getErrorMessage } from '@/lib/errorMessage';
import { getSignInDestination } from '@/components/auth/SignInRedirect';
import ReadOnlyDemoAccess from '@/components/auth/ReadOnlyDemoAccess';
import { BrandMiniLogo } from '@/components/ui/BrandLogo';
import './AuthPage.css';

const AUTH_COPY = {
  login: {
    eyebrow: 'Rookie Quest Keeper',
    title: 'Welcome back',
    subtitle: 'Sign in to open your campaigns and characters.',
    notice: (
      <>
        Sign in with your email or existing username. New player? Create an account with an email you can use for password recovery.
      </>
    ),
  },
  register: {
    eyebrow: 'Join Keeper',
    title: 'Create your keeper account',
    subtitle: 'Save characters, prepare campaigns, and keep your table organised from the very first session.',
    notice: (
      <>
        Use your email to keep your account recoverable. A table nickname is optional.
      </>
    ),
  },
  forgot: {
    eyebrow: 'Account recovery',
    title: 'Reset your password',
    subtitle: 'Enter your recovery email to request a one-time link.',
    notice: (
      <>
        Only the recovery email linked to your account can receive a password reset.
      </>
    ),
  },
  reset: {
    eyebrow: 'Account security',
    title: 'Choose a new password',
    subtitle: 'Set a fresh password with at least 8 characters, then sign back in to continue your adventure.',
    notice: (
      <>
        Pick something memorable, but not obvious. Passwords need at least 8 characters.
      </>
    ),
  },
};

const TRUST_BADGES = ['One account across devices', 'Password recovery', 'Your own workspace'];
const URL_MODES = new Set(['login', 'register', 'forgot']);

const PAGE_TITLES = {
  login: 'Sign in',
  register: 'Create account',
  forgot: 'Reset password',
  reset: 'Choose new password',
};

const SUBMIT_STATUS = {
  login: 'Opening your Rookie Quest Keeper dashboard.',
  register: 'Creating your keeper account.',
  forgot: 'Sending password reset instructions.',
  reset: 'Saving your new password.',
};

const AUTH_PANEL_IDS = {
  login: 'rqk-auth-panel-login',
  register: 'rqk-auth-panel-register',
  forgot: 'rqk-auth-panel-forgot',
  reset: 'rqk-auth-panel-reset',
};

const AUTH_TAB_IDS = {
  login: 'rqk-auth-tab-login',
  register: 'rqk-auth-tab-register',
};

const AUTH_TAB_ORDER = ['login', 'register'];

function recoveryReply(response, message) {
  return response?.status === 200 && response.data?.message === message
    && !response.rqkOffline && response.headers?.['x-rqk-offline-cache'] !== '1';
}

function getAuthModePath(nextMode) {
  if (nextMode === 'login') return '/auth';
  if (URL_MODES.has(nextMode)) return `/auth?mode=${nextMode}`;
  return '/auth';
}

function getPasswordChecks(password) {
  return [
    { label: '8+ characters', passed: password.length >= 8 },
    { label: 'Includes a letter', passed: /[a-z]/i.test(password) },
    { label: 'Includes a number', passed: /\d/.test(password) },
  ];
}

function getPasswordStrength(checks, password) {
  const score = checks.filter(check => check.passed).length;

  if (!password) return { score: 0, tone: 'empty', label: 'Add a password' };
  if (score <= 1) return { score, tone: 'low', label: 'Needs work' };
  if (score === 2) return { score, tone: 'medium', label: 'Nearly there' };
  return { score, tone: 'high', label: 'Table-ready' };
}

const STAGING_BRANCH_HOST = 'git-rqk-1-0-s-14f145';
const STAGING_CREDENTIALS_KEY = 'rqk.stagingTestCredentials';

function isStagingPreview() {
  if (typeof window === 'undefined') return false;
  return window.location.hostname.includes(STAGING_BRANCH_HOST);
}

function createStagingCredentials() {
  if (!isStagingPreview()) return null;

  try {
    const saved = JSON.parse(localStorage.getItem(STAGING_CREDENTIALS_KEY) || 'null');
    if (saved?.username && saved?.password) return saved;
  } catch {
    // Generate a fresh throwaway account if stored preview credentials are malformed.
  }

  const values = new Uint32Array(2);
  window.crypto.getRandomValues(values);
  const username = `RQKTest${String(values[0] % 1000000).padStart(6, '0')}`;
  const password = `RookTest-${values[0].toString(16)}${values[1].toString(16)}!`;
  const credentials = { username, password };

  try {
    localStorage.setItem(STAGING_CREDENTIALS_KEY, JSON.stringify(credentials));
  } catch {
    // Preview credentials can still be used for the current tab.
  }

  return credentials;
}

export default function AuthPage({ onLogin = () => {}, onPasswordReset = () => {} }) {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const destination = getSignInDestination(location.state?.from);

  const linkTokens = [...searchParams.getAll('token'), ...new URLSearchParams(location.hash.slice(1)).getAll('token')];
  const initialToken = linkTokens.length === 1 ? linkTokens[0].trim() : '';
  const hasLink = linkTokens.length > 0;
  const recoveryRoute = /^\/reset-password\/*$/i.test(location.pathname);
  const queryMode = searchParams.get('mode');
  const [resetData, setResetData] = useState({ token: initialToken, new_password: '' });
  const [recoveryError, setRecoveryError] = useState('');
  const active = useRef(false);
  const pending = useRef(false);
  const reset = hasLink ? initialToken : location.state?.rqkRecovery && resetData.token;
  const tab = URL_MODES.has(queryMode) ? queryMode : 'login';
  const mode = reset ? 'reset' : (recoveryRoute || hasLink ? 'forgot' : tab);
  const [loginData, setLoginData] = useState({ username: '', password: '' });
  const [registerData, setRegisterData] = useState({ username: '', password: '', confirmPassword: '', email: '' });
  const [adultSelfAttested, setAdultSelfAttested] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [recoveryRequested, setRecoveryRequested] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [showAdditionalAccess, setShowAdditionalAccess] = useState(false);
  const [showRegisterPassword, setShowRegisterPassword] = useState(false);
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [stagingCredentials] = useState(() => createStagingCredentials());

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    if (!hasLink) return;
    // Keep the secret in memory only. History gets a boolean marker, never
    // the fragment, query, password, or a copy of the address from the email.
    setResetData({ token: initialToken, new_password: '' });
    setRecoveryError('');
    navigate(location.pathname, { replace: true, state: { rqkRecovery: Boolean(initialToken) } });
  }, [hasLink, initialToken, location.pathname, navigate]);

  useEffect(() => {
    setAdultSelfAttested(false);
    setShowLoginPassword(false);
    setShowRegisterPassword(false);
    setShowResetPassword(false);
  }, [mode]);

  const goToMode = (nextMode, { replace = false } = {}) => {
    if (pending.current) return;
    setResetData({ token: '', new_password: '' });
    setRecoveryError('');
    setRecoveryRequested(false);
    const path = nextMode === 'forgot' && recoveryRoute ? '/reset-password' : getAuthModePath(nextMode);
    navigate(path, { replace, state: recoveryRoute ? null : { from: location.state?.from } });
  };

  const handleAuthTabKeyDown = (event) => {
    const currentIndex = AUTH_TAB_ORDER.includes(mode) ? AUTH_TAB_ORDER.indexOf(mode) : 0;
    let nextMode = null;

    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextMode = AUTH_TAB_ORDER[(currentIndex + 1) % AUTH_TAB_ORDER.length];
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextMode = AUTH_TAB_ORDER[(currentIndex - 1 + AUTH_TAB_ORDER.length) % AUTH_TAB_ORDER.length];
    } else if (event.key === 'Home') {
      nextMode = AUTH_TAB_ORDER[0];
    } else if (event.key === 'End') {
      nextMode = AUTH_TAB_ORDER[AUTH_TAB_ORDER.length - 1];
    }

    if (!nextMode) return;

    event.preventDefault();
    goToMode(nextMode);
    window.requestAnimationFrame(() => document.getElementById(AUTH_TAB_IDS[nextMode])?.focus());
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    const identifier = loginData.username.trim();
    const password = loginData.password;

    if (!identifier || !password) {
      toast.error('Please fill in all fields');
      return;
    }

    const payload = { username: identifier, password };
    if (identifier.includes('@')) payload.email = identifier;

    setLoading(true);
    try {
      const response = await apiClient.post('/auth/login', payload);
      toast.success('Welcome back!');
      onLogin(response.data.token, response.data.username || identifier, response.data.is_admin);
      navigate(destination.to, { replace: true, state: destination.state });
      if (!response.data.email) {
        toast.info('Add a recovery email', {
          description: 'Your older account needs an email before password reset can work.',
          action: { label: 'Account settings', onClick: () => navigate('/account') },
          duration: 10000,
        });
      }
    } catch (error) {
      toast.error(getErrorMessage(error, 'Login failed'));
    } finally {
      setLoading(false);
    }
  };

  const handleStagingAccess = async () => {
    if (!stagingCredentials) return;

    setLoading(true);
    try {
      let response;

      try {
        response = await apiClient.post('/auth/login', stagingCredentials);
      } catch (loginError) {
        if (loginError?.response?.status !== 401) throw loginError;

        // Never create a new public account silently from a preview helper.
        // New testers use the same adult eligibility and email recovery form.
        toast.info('This staging account is not registered. Create an account through the normal 18+ sign-up form.');
        goToMode('register');
        return;
      }

      toast.success('Staging test account ready');
      onLogin(response.data.token, response.data.username || stagingCredentials.username, response.data.is_admin);
      navigate(destination.to, { replace: true, state: destination.state });
    } catch (error) {
      toast.error(getErrorMessage(error, 'Could not open the staging test account'));
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    const username = registerData.username.trim();
    const recoveryEmail = registerData.email.trim();

    if (!recoveryEmail || !registerData.password || !registerData.confirmPassword) {
      toast.error('Please fill in all required fields');
      return;
    }

    if (registerData.password !== registerData.confirmPassword) {
      toast.error('Passwords do not match');
      return;
    }

    if (registerData.password.length < 8) {
      toast.error('Password needs at least 8 characters');
      return;
    }

    if (!adultSelfAttested) {
      toast.error('Public registration is currently for adults aged 18 or over. Please confirm your eligibility.');
      return;
    }

    setLoading(true);
    try {
      const payload = { email: recoveryEmail, password: registerData.password, adult_self_attested: true };
      if (username) payload.username = username;

      const response = await apiClient.post('/auth/register', payload);
      toast.success('Account created! Welcome to Rookie Quest Keeper!');
      onLogin(response.data.token, response.data.username, response.data.is_admin);
      navigate(destination.to, { replace: true, state: destination.state });
    } catch (error) {
      toast.error(getErrorMessage(error, 'Registration failed'));
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e) => {
    e.preventDefault();
    if (pending.current) return;
    const recoveryEmail = forgotEmail.trim();

    if (!recoveryEmail) {
      toast.error('Please enter your email');
      return;
    }

    pending.current = true;
    setRecoveryRequested(false);
    setRecoveryError('');
    setLoading(true);
    try {
      const reply = await apiClient.post('/auth/forgot-password', { email: recoveryEmail });
      if (!active.current) return;
      if (!recoveryReply(reply, 'If an account exists with this email, a reset link will be sent')) {
        throw new Error('Unconfirmed recovery request');
      }
      setRecoveryRequested(true);
    } catch (error) {
      if (!active.current) return;
      const message = error.response?.status === 503
        ? 'Password recovery is temporarily unavailable. Please try again later.'
        : 'Could not confirm the recovery request. Check your connection and try again.';
      setRecoveryError(message);
      toast.error(message);
    } finally {
      pending.current = false;
      if (active.current) setLoading(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    if (pending.current) return;

    if (!resetData.token || !resetData.new_password) {
      toast.error('Please fill in all fields');
      return;
    }

    if (resetData.new_password.length < 8) {
      toast.error('Password needs at least 8 characters');
      return;
    }

    if (new Blob([resetData.new_password]).size > 72) {
      setRecoveryError('Choose a shorter password. The limit is 72 bytes and some characters use more than one byte.');
      return;
    }

    const session = getAuthToken();
    pending.current = true;
    setRecoveryError('');
    setLoading(true);
    try {
      const reply = await apiClient.post('/auth/reset-password', resetData);
      if (!active.current) return;
      if (!recoveryReply(reply, 'Password reset successful')) throw new Error('Unconfirmed reset');
      // Another tab may have signed in while the original session was being retired.
      if (getAuthToken() === session) onPasswordReset();
      toast.success('Password reset successful!');
      pending.current = false;
      goToMode('login', { replace: true });
    } catch (error) {
      if (!active.current) return;
      const message = error.response?.status === 400
        ? 'This link or password was rejected. Check your password or request a fresh link.'
        : 'Password change unconfirmed. Check your connection or request a fresh link.';
      setRecoveryError(message);
      toast.error(message);
    } finally {
      pending.current = false;
      if (active.current) setLoading(false);
    }
  };

  const copy = AUTH_COPY[mode] || AUTH_COPY.login;
  const submitStatus = SUBMIT_STATUS[mode] || SUBMIT_STATUS.login;
  const showCredentialToggle = mode === 'login' || mode === 'register';
  const registerPasswordChecks = getPasswordChecks(registerData.password);
  const registerPasswordStrength = getPasswordStrength(registerPasswordChecks, registerData.password);
  const resetPasswordChecks = getPasswordChecks(resetData.new_password);
  const resetPasswordStrength = getPasswordStrength(resetPasswordChecks, resetData.new_password);
  const confirmStatus = getConfirmPasswordStatus(registerData.password, registerData.confirmPassword);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${PAGE_TITLES[mode] || PAGE_TITLES.login} | Rookie Quest Keeper`;

    return () => {
      document.title = previousTitle;
    };
  }, [mode]);

  return (
    <main className={`rqk-auth-page rqk-auth-page--${mode}`} data-testid="auth-page">
      <div className="rqk-auth-ambient" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>

      <div className="rqk-auth-shell">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="rqk-auth-brand"
          data-no-fill-animation="true"
          aria-label="Back to Rookie Quest Keeper home"
        >
          <BrandMiniLogo className="rqk-auth-brand__sigil" size={64} alt="Rookie Quest Keeper" />
        </button>

        <div className="rqk-auth-layout">

          <section className="rqk-auth-card" aria-labelledby="rqk-auth-title">
            <div className="rqk-auth-heading">
              <p>{copy.eyebrow}</p>
              <h1 id="rqk-auth-title">{copy.title}</h1>
              <span>{copy.subtitle}</span>
            </div>

            {showCredentialToggle && (
              <div
                className="rqk-auth-mode-toggle"
                role="tablist"
                aria-label="Choose sign in or create account"
                aria-orientation="horizontal"
                onKeyDown={handleAuthTabKeyDown}
              >
                <button
                  id={AUTH_TAB_IDS.login}
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  aria-controls={AUTH_PANEL_IDS.login}
                  tabIndex={mode === 'login' ? 0 : -1}
                  className={mode === 'login' ? 'is-active' : ''}
                  onClick={() => goToMode('login')}
                  disabled={loading}
                >
                  Sign in
                </button>
                <button
                  id={AUTH_TAB_IDS.register}
                  type="button"
                  role="tab"
                  aria-selected={mode === 'register'}
                  aria-controls={AUTH_PANEL_IDS.register}
                  tabIndex={mode === 'register' ? 0 : -1}
                  className={mode === 'register' ? 'is-active' : ''}
                  onClick={() => goToMode('register')}
                  disabled={loading}
                >
                  Create account
                </button>
              </div>
            )}


            {mode === 'login' && stagingCredentials && (
              <details className="rqk-auth-staging-details">
                <summary>Staging test workspace</summary>
                <section className="rqk-staging-access" aria-label="Staging test account">
                <div>
                  <span>Preview only</span>
                  <strong>Test account</strong>
                  <p>This throwaway login is isolated to its own account records. Use it for testing instead of your real campaign account.</p>
                </div>
                <dl>
                  <div><dt>Username</dt><dd>{stagingCredentials.username}</dd></div>
                  <div><dt>Password</dt><dd>{stagingCredentials.password}</dd></div>
                </dl>
                <button type="button" onClick={handleStagingAccess} disabled={loading} className="rqk-staging-access__button">
                  {loading ? 'Opening test workspace…' : 'Create / enter test workspace'}
                </button>
                </section>
              </details>
            )}

            {mode === 'login' && (
              <form
                id={AUTH_PANEL_IDS.login}
                role="tabpanel"
                aria-labelledby={AUTH_TAB_IDS.login}
                aria-busy={loading ? 'true' : undefined}
                onSubmit={handleLogin}
                className="rqk-auth-form"
              >
                <AuthInput
                  id="login-identifier"
                  name="username"
                  icon={User}
                  label="Username or email"
                  type="text"
                  placeholder="Username or recovery email"
                  value={loginData.username}
                  onChange={(value) => setLoginData({ ...loginData, username: value })}
                  autoComplete="username"
                  enterKeyHint="next"
                  testId="login-username"
                  disabled={loading}
                  required
                />

                <AuthInput
                  id="login-password"
                  name="password"
                  icon={Lock}
                  label="Password"
                  type={showLoginPassword ? 'text' : 'password'}
                  placeholder="Enter your password"
                  value={loginData.password}
                  onChange={(value) => setLoginData({ ...loginData, password: value })}
                  autoComplete="current-password"
                  enterKeyHint="go"
                  testId="login-password"
                  disabled={loading}
                  required
                  rightAction={
                    <IconButton
                      label={showLoginPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowLoginPassword(prev => !prev)}
                      icon={showLoginPassword ? EyeOff : Eye}
                      pressed={showLoginPassword}
                      controls="login-password"
                      disabled={loading}
                    />
                  }
                />

                <div className="rqk-auth-form-options">
                  <button type="button" onClick={() => goToMode('forgot')} className="rqk-auth-link-button" disabled={loading}>
                    Forgot password?
                  </button>
                </div>

                <PrimaryButton type="submit" disabled={loading} loading={loading} testId="login-btn">
                  {loading ? 'Opening dashboard...' : 'Open dashboard'}
                </PrimaryButton>
                <SubmitStatus loading={loading}>{submitStatus}</SubmitStatus>

              </form>
            )}

            {mode === 'login' && (
              <details className="rqk-auth-more-options" onToggle={event => setShowAdditionalAccess(event.currentTarget.open)}>
                <summary>Other ways to enter</summary>
                {showAdditionalAccess && <ReadOnlyDemoAccess />}
              </details>
            )}

            {mode === 'register' && (
              <form
                id={AUTH_PANEL_IDS.register}
                role="tabpanel"
                aria-labelledby={AUTH_TAB_IDS.register}
                aria-busy={loading ? 'true' : undefined}
                onSubmit={handleRegister}
                className="rqk-auth-form"
              >
                <AuthInput
                  id="register-username"
                  name="username"
                  icon={User}
                  label="Table nickname (optional)"
                  type="text"
                  placeholder="Choose a nickname"
                  value={registerData.username}
                  onChange={(value) => setRegisterData({ ...registerData, username: value })}
                  autoComplete="username"
                  enterKeyHint="next"
                  hint="Leave blank and Keeper will make a private account handle for you."
                  disabled={loading}
                />

                <AuthInput
                  id="register-email"
                  name="email"
                  icon={Mail}
                  label="Email"
                  type="email"
                  placeholder="you@example.com"
                  value={registerData.email}
                  onChange={(value) => {
                    setAdultSelfAttested(false);
                    setRegisterData({ ...registerData, email: value });
                  }}
                  autoComplete="email"
                  inputMode="email"
                  enterKeyHint="next"
                  hint="Required so you can reset your password if needed."
                  disabled={loading}
                  required
                />

                <AuthInput
                  id="register-password"
                  name="password"
                  icon={Lock}
                  label="Password"
                  type={showRegisterPassword ? 'text' : 'password'}
                  placeholder="Create a password"
                  value={registerData.password}
                  onChange={(value) => setRegisterData({ ...registerData, password: value })}
                  autoComplete="new-password"
                  enterKeyHint="next"
                  describedBy="register-password-readiness"
                  disabled={loading}
                  minLength={8}
                  required
                  rightAction={
                    <IconButton
                      label={showRegisterPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowRegisterPassword(prev => !prev)}
                      icon={showRegisterPassword ? EyeOff : Eye}
                      pressed={showRegisterPassword}
                      controls="register-password"
                      disabled={loading}
                    />
                  }
                />

                <PasswordReadiness id="register-password-readiness" checks={registerPasswordChecks} strength={registerPasswordStrength} />

                <AuthInput
                  id="register-confirm-password"
                  name="confirmPassword"
                  icon={Lock}
                  label="Confirm password"
                  type={showRegisterPassword ? 'text' : 'password'}
                  placeholder="Confirm your password"
                  value={registerData.confirmPassword}
                  onChange={(value) => setRegisterData({ ...registerData, confirmPassword: value })}
                  autoComplete="new-password"
                  enterKeyHint="done"
                  describedBy="register-password-match"
                  disabled={loading}
                  minLength={8}
                  required
                  ariaInvalid={confirmStatus.tone === 'bad'}
                />

                <PasswordMatchNotice id="register-password-match" status={confirmStatus} />

                <label className="rqk-auth-age-check" htmlFor="register-adult-attestation">
                  <input
                    id="register-adult-attestation"
                    data-testid="register-adult-attestation"
                    type="checkbox"
                    checked={adultSelfAttested}
                    onChange={(event) => setAdultSelfAttested(event.target.checked)}
                    disabled={loading}
                    required
                  />
                  <span>
                    I confirm that I am aged 18 or over. Public self-registration is
                    currently for adults only. A separate parent-managed child account
                    process is not yet available.
                  </span>
                </label>

                <PrimaryButton type="submit" disabled={loading} loading={loading}>
                  {loading ? 'Creating account...' : 'Create account'}
                </PrimaryButton>
                <SubmitStatus loading={loading}>{submitStatus}</SubmitStatus>

                <AuthSwitch text="Already have an account?" actionText="Sign in" onClick={() => goToMode('login')} disabled={loading} />
              </form>
            )}

            {mode === 'forgot' && (
              <form
                id={AUTH_PANEL_IDS.forgot}
                aria-labelledby="rqk-auth-title"
                aria-busy={loading ? 'true' : undefined}
                onSubmit={handleForgotPassword}
                className="rqk-auth-form"
              >
                <AuthInput
                  id="forgot-email"
                  name="email"
                  icon={Mail}
                  label="Recovery email"
                  type="email"
                  placeholder="Enter your recovery email"
                  value={forgotEmail}
                  onChange={(value) => { setForgotEmail(value); setRecoveryRequested(false); setRecoveryError(''); }}
                  autoComplete="email"
                  inputMode="email"
                  enterKeyHint="send"
                  disabled={loading}
                  required
                />

                <PrimaryButton type="submit" disabled={loading} loading={loading}>
                  {loading ? 'Sending link...' : recoveryRequested ? 'Send another link' : 'Send reset link'}
                </PrimaryButton>
                {recoveryRequested && (
                  <p role="status" className="rqk-auth-recovery-confirmation">
                    Request received. If an account uses that email address, check your inbox and junk folder for a link. Links expire after 1 hour.
                  </p>
                )}
                {recoveryError && <p role="alert">{recoveryError}</p>}
                <SubmitStatus loading={loading}>{submitStatus}</SubmitStatus>

                <SecondaryButton type="button" onClick={() => goToMode('login')} disabled={loading}>
                  <ArrowLeft size={16} /> <span>Back to login</span>
                </SecondaryButton>
              </form>
            )}

            {mode === 'reset' && (
              <form
                id={AUTH_PANEL_IDS.reset}
                aria-labelledby="rqk-auth-title"
                aria-busy={loading ? 'true' : undefined}
                onSubmit={handleResetPassword}
                className="rqk-auth-form"
              >
                <AuthInput
                  id="reset-password"
                  name="new_password"
                  icon={Lock}
                  label="New password"
                  type={showResetPassword ? 'text' : 'password'}
                  placeholder="Enter a new password"
                  value={resetData.new_password}
                  onChange={(value) => { setResetData({ ...resetData, new_password: value }); setRecoveryError(''); }}
                  autoComplete="new-password"
                  enterKeyHint="done"
                  describedBy="reset-password-readiness"
                  disabled={loading}
                  minLength={8}
                  required
                  rightAction={
                    <IconButton
                      label={showResetPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowResetPassword(prev => !prev)}
                      icon={showResetPassword ? EyeOff : Eye}
                      pressed={showResetPassword}
                      controls="reset-password"
                      disabled={loading}
                    />
                  }
                />

                <PasswordReadiness id="reset-password-readiness" checks={resetPasswordChecks} strength={resetPasswordStrength} />

                <PrimaryButton type="submit" disabled={loading} loading={loading}>
                  {loading ? 'Resetting password...' : 'Reset password'}
                </PrimaryButton>
                {recoveryError && <p role="alert">{recoveryError}</p>}
                <SubmitStatus loading={loading}>{submitStatus}</SubmitStatus>
                <SecondaryButton type="button" onClick={() => goToMode('forgot', { replace: true })} disabled={loading}>
                  Request a fresh link
                </SecondaryButton>
              </form>
            )}

            {mode !== 'login' && <TrustBadges />}
          </section>
        </div>

        <p className="rqk-auth-footer">© {new Date().getFullYear()} Rookie Quest Keeper</p>
      </div>
    </main>
  );
}

function AuthInput({ id, name, icon: Icon, label, type, placeholder, value, onChange, autoComplete, inputMode, enterKeyHint, hint, describedBy, testId, rightAction, disabled = false, required = false, minLength, ariaInvalid = false }) {
  const hintId = hint ? `${id}-hint` : undefined;
  const describedByIds = [hintId, describedBy].filter(Boolean).join(' ') || undefined;

  return (
    <div className="rqk-auth-input-group">
      <label htmlFor={id}>{label}{required && <span className="rqk-auth-required-mark" aria-hidden="true"> *</span>}</label>
      <div className="rqk-auth-input-shell">
        <Icon size={18} className="rqk-auth-input-icon" aria-hidden="true" />
        <input
          id={id}
          name={name}
          className="rqk-auth-field"
          type={type}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoCapitalize="none"
          inputMode={inputMode}
          enterKeyHint={enterKeyHint}
          spellCheck={false}
          aria-describedby={describedByIds}
          aria-invalid={ariaInvalid ? 'true' : undefined}
          data-testid={testId}
          disabled={disabled}
          required={required}
          minLength={minLength}
        />
        {rightAction}
      </div>
      {hint && <p id={hintId} className="rqk-auth-field-hint">{hint}</p>}
    </div>
  );
}

function IconButton({ icon: Icon, label, onClick, pressed, controls, disabled = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={typeof pressed === 'boolean' ? pressed : undefined}
      aria-controls={controls}
      title={label}
      className="rqk-auth-icon-button"
      disabled={disabled}
    >
      <Icon size={17} />
    </button>
  );
}

function PrimaryButton({ children, disabled, loading, type = 'button', testId }) {
  return (
    <button
      type={type}
      disabled={disabled}
      data-testid={testId}
      className="rqk-auth-primary"
      aria-busy={loading ? 'true' : undefined}
      aria-disabled={disabled ? 'true' : undefined}
    >
      {loading && <span className="rqk-auth-button-spinner" aria-hidden="true" />}
      <span>{children}</span>
    </button>
  );
}

function SecondaryButton({ children, onClick, disabled, type = 'button' }) {
  return (
    <button type={type} onClick={onClick} disabled={disabled} aria-disabled={disabled ? 'true' : undefined} className="rqk-auth-secondary">
      {children}
    </button>
  );
}

function AuthSwitch({ text, actionText, onClick, disabled }) {
  return (
    <div className="rqk-auth-switch">
      <span>{text}</span>
      <button type="button" onClick={onClick} disabled={disabled} aria-disabled={disabled ? 'true' : undefined} className="rqk-auth-switch-button">
        {actionText}
      </button>
    </div>
  );
}

function SubmitStatus({ loading, children }) {
  return (
    <p className="rqk-auth-submit-status" role="status" aria-live="polite">
      {loading ? children : ''}
    </p>
  );
}

function PasswordReadiness({ id, checks, strength }) {
  const filledSegments = Math.max(1, strength.score);

  return (
    <div id={id} className={`rqk-auth-password-readiness is-${strength.tone}`} aria-live="polite">
      <div className="rqk-auth-password-readiness__top">
        <span>Password strength</span>
        <strong>{strength.label}</strong>
      </div>
      <div className="rqk-auth-strength-meter" aria-hidden="true">
        {[0, 1, 2].map(index => (
          <span key={index} className={index < filledSegments && strength.tone !== 'empty' ? 'is-filled' : ''} />
        ))}
      </div>
      <ul>
        {checks.map(check => (
          <li key={check.label} className={check.passed ? 'is-passed' : ''}>
            <span aria-hidden="true" />
            {check.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

function getConfirmPasswordStatus(password, confirmPassword) {
  if (!confirmPassword) return { tone: 'empty', message: 'Confirm your password to catch typos before creating the account.' };
  if (password === confirmPassword) return { tone: 'good', message: 'Passwords match.' };
  return { tone: 'bad', message: 'Passwords do not match yet.' };
}

function PasswordMatchNotice({ id, status }) {
  return (
    <p id={id} className={`rqk-auth-match-notice is-${status.tone}`} aria-live="polite">
      <span aria-hidden="true" />
      {status.message}
    </p>
  );
}

function TrustBadges() {
  return (
    <div className="rqk-auth-trust-row" aria-label="Account safeguards">
      {TRUST_BADGES.map(badge => (
        <span key={badge}>{badge}</span>
      ))}
    </div>
  );
}
