import React, { Suspense } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from './App';
import apiClient from '@/lib/apiClient';
import { clearAuthToken, setAuthToken } from '@/lib/auth';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock('@/components/app/AppShell', () => ({ children }) => <div>{children}</div>);
jest.mock('@/components/UnifiedDashboard', () => ({ username }) => <h1>Dashboard for {username}</h1>);
jest.mock('@/components/gm/LiveSessionWithSecondScreenPage', () => () => <input aria-label="Private GM draft" />);
jest.mock('@/components/gm/PlayerDisplayPage', () => ({ tvCode }) => <h1 data-code={tvCode}>Player display</h1>);
jest.mock('@/components/AuthPage', () => ({ onLogin }) => <button onClick={() => onLogin('new-token', 'New Keeper', true)}>Sign in</button>);
jest.mock('@/components/LandingPage', () => () => <h1>Rookie Quest Keeper landing</h1>);
jest.mock('@/components/RookGlobalAssistant', () => () => <input aria-label="Private Rook draft" />);
jest.mock('@/components/FloatingDiceRoller', () => () => null);
jest.mock('@/components/GlobalFeedbackButton', () => () => null);
jest.mock('@/components/ui/GlobalScrollRecovery', () => () => null);
jest.mock('@/components/ui/GlobalActionFillEffects', () => () => null);
jest.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ setTheme: () => {} }), THEMES: {} }));

function openApp(path = '/home') {
  return render(<Suspense fallback={<p>Loading</p>}><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></Suspense>);
}

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('dm_username', 'Keeper');
  setAuthToken('current-token');
  apiClient.get.mockResolvedValue({ data: {} });
});
afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

test.each([429, 500, 502, 503])('a temporary %s profile failure keeps the signed-in workspace', async status => {
  apiClient.get.mockRejectedValue({ response: { status } });
  openApp();
  expect(await screen.findByRole('heading', { name: 'Dashboard for Keeper' })).toBeInTheDocument();
  expect(localStorage.getItem('dm_token')).toBe('current-token');
  expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument();
});

test('a confirmed expired session returns to sign-in', async () => {
  apiClient.get.mockRejectedValue({ response: { status: 401 } });
  openApp();
  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  expect(localStorage.getItem('dm_token')).toBeNull();
});

test('an API-triggered session clear immediately closes protected routes', async () => {
  openApp();
  await screen.findByRole('heading', { name: 'Dashboard for Keeper' });
  act(() => clearAuthToken());
  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
});

test('signing out in another tab updates the route gate', async () => {
  openApp();
  await screen.findByRole('heading', { name: 'Dashboard for Keeper' });
  act(() => {
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: 'dm_token' }));
  });
  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
});

test('a late profile failure cannot sign out a newly selected account', async () => {
  let rejectProbe;
  // Only the original account's request fails. The replacement account
  // gets its own independent profile check.
  apiClient.get.mockReturnValueOnce(new Promise((resolve, reject) => { rejectProbe = reject; }));
  openApp();
  await screen.findByRole('heading', { name: 'Dashboard for Keeper' });
  await act(async () => {
    localStorage.setItem('dm_username', 'Another Keeper');
    setAuthToken('another-token');
    rejectProbe({ response: { status: 401 } });
  });
  expect(screen.getByRole('heading', { name: 'Dashboard for Another Keeper' })).toBeInTheDocument();
  expect(localStorage.getItem('dm_token')).toBe('another-token');
});

test('successful sign-in persists the username alongside the session', async () => {
  localStorage.clear();
  openApp('/auth');
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
  await waitFor(() => expect(localStorage.getItem('dm_username')).toBe('New Keeper'));
  expect(await screen.findByRole('heading', { name: 'Dashboard for New Keeper' })).toBeInTheDocument();
  expect(apiClient.get).not.toHaveBeenCalled();
  expect(sessionStorage.getItem('rqk.admin-check:New Keeper')).toBeNull();
});

test('the landing and sign-in routes still render if browser storage is denied', async () => {
  localStorage.clear();
  const original = window.localStorage;
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => { throw new DOMException('blocked', 'SecurityError'); },
      setItem: () => { throw new DOMException('blocked', 'SecurityError'); },
      removeItem: () => { throw new DOMException('blocked', 'SecurityError'); },
    },
  });
  try {
    openApp('/');
    expect(await screen.findByRole('heading', { name: 'Rookie Quest Keeper landing' })).toBeInTheDocument();
  } finally {
    Object.defineProperty(window, 'localStorage', { configurable: true, value: original });
  }
});

test('the public root is the Keeper product site', async () => {
  localStorage.clear();
  openApp('/');
  expect(await screen.findByRole('heading', { name: 'Rookie Quest Keeper landing' })).toBeInTheDocument();
});

test.each(['/keeper', '/forge', '/worlds', '/game'])('%s no longer serves the parent Rookie Quest product site', async path => {
  localStorage.clear();
  openApp(path);
  expect(await screen.findByRole('heading', { name: 'Rookie Quest Keeper landing' })).toBeInTheDocument();
});

test('a player display link resumes after signing in', async () => {
  localStorage.clear();
  openApp('/player-display/campaign-1?view=tv');
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
  expect(await screen.findByRole('heading', { name: 'Player display' })).toBeInTheDocument();
  expect(screen.queryByText(/Dashboard for/)).not.toBeInTheDocument();
});

test.each([true, false])('emailed reset link opens the public recovery route with an existing session: %s', async signedIn => {
  if (!signedIn) localStorage.clear();
  openApp('/reset-password?token=emailed-token');
  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: /Dashboard for/ })).not.toBeInTheDocument();
});

function sessionFor(subject, version = 'fixture') {
  return ['header', btoa(JSON.stringify({ sub: subject, exp: 4102444800 })), version].join('.');
}

test.each(['storage', 'same tab'])('changing accounts clears the mounted GM tool and global drafts (%s)', async source => {
  setAuthToken(sessionFor('fixture-one'));
  openApp('/gm-screen/practice');
  fireEvent.change(await screen.findByLabelText('Private GM draft'), { target: { value: 'First draft' } });
  fireEvent.change(await screen.findByLabelText('Private Rook draft'), { target: { value: 'Private question' } });

  // The stored display name hasn't changed yet. Only the account in the token has.
  act(() => {
    if (source === 'storage') {
      localStorage.setItem('dm_token', sessionFor('fixture-two'));
      window.dispatchEvent(new StorageEvent('storage', { key: 'dm_token' }));
    } else {
      setAuthToken(sessionFor('fixture-two'));
    }
  });

  expect(screen.queryByDisplayValue('First draft')).not.toBeInTheDocument();
  expect(screen.queryByDisplayValue('Private question')).not.toBeInTheDocument();
  expect(await screen.findByRole('heading', { name: 'Dashboard for fixture-two' })).toBeInTheDocument();
  expect(screen.queryByLabelText('Private GM draft')).not.toBeInTheDocument();
  expect(apiClient.get).toHaveBeenCalledTimes(2);
});

test('same-owner renewal and unrelated storage events preserve the current work', async () => {
  setAuthToken(sessionFor('fixture-one'));
  openApp('/gm-screen/practice');
  fireEvent.change(await screen.findByLabelText('Private GM draft'), { target: { value: 'Draft in progress' } });
  act(() => {
    setAuthToken(sessionFor('fixture-one', 'renewed'));
    window.dispatchEvent(new StorageEvent('storage', { key: 'layout' }));
  });
  expect(screen.getByDisplayValue('Draft in progress')).toBeVisible();
  expect(apiClient.get).toHaveBeenCalledTimes(1);
});

test('a replacement session must pass its own profile check', async () => {
  setAuthToken(sessionFor('fixture-one'));
  openApp();
  await screen.findByRole('heading', { name: 'Dashboard for fixture-one' });
  apiClient.get.mockRejectedValueOnce({ response: { status: 401 } });
  act(() => setAuthToken(sessionFor('fixture-two')));
  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(localStorage.getItem('dm_token')).toBeNull();
});

test.each(['/player-display/practice', '/campaign/practice/player-display', '/tv/sample', '/tv?target=standing-tv#ABCD2345'])(
  'a projected player screen never opens a private dashboard on account change at %s',
  async path => {
    setAuthToken(sessionFor('fixture-one'));
    openApp(path);
    await screen.findByRole('heading', { name: 'Player display' });
    act(() => setAuthToken(sessionFor('fixture-two')));
    expect(screen.queryByText(/Dashboard for/)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Player display' })).toBeVisible();
    expect(screen.queryByLabelText('Private Rook draft')).not.toBeInTheDocument();
  },
);

test('entering a TV code opens the chosen display, without a signed in account', async () => {
  clearAuthToken();
  openApp('/tv');
  fireEvent.change(await screen.findByLabelText('TV code'), { target: { value: 'abcd2345' } });
  fireEvent.click(screen.getByTestId('tv-layout-virtual-table'));
  fireEvent.click(screen.getByRole('button', { name: 'Show display' }));
  expect(await screen.findByRole('heading', { name: 'Player display' })).toHaveAttribute('data-code', 'ABCD2345');
});

const accountSession = (id, version = 'fixture', type) => [
  'header', btoa(JSON.stringify({ sub: 'SameName', account_id: id, typ: type, exp: 4102444800 })), version,
].join('.');

test.each([
  ['same handle after account replacement', accountSession('a'), accountSession('b')],
  ['transition from an older identity', accountSession(undefined), accountSession('b')],
  ['account type changed', accountSession('a'), accountSession('a', 'new', 'child')],
])('%s drops the previous drafts and probes the replacement account', async (label, old, next) => {
  setAuthToken(old);
  openApp('/gm-screen/practice');
  fireEvent.change(await screen.findByLabelText('Private GM draft'), { target: { value: 'Draft one' } });
  fireEvent.change(await screen.findByLabelText('Private Rook draft'), { target: { value: 'Question one' } });
  act(() => {
    localStorage.setItem('dm_token', next);
    window.dispatchEvent(new StorageEvent('storage', { key: 'dm_token' }));
  });
  expect(screen.queryByDisplayValue('Draft one')).not.toBeInTheDocument();
  expect(screen.queryByDisplayValue('Question one')).not.toBeInTheDocument();
  expect(await screen.findByRole('heading', { name: 'Dashboard for SameName' })).toBeVisible();
  expect(apiClient.get).toHaveBeenCalledTimes(2);
});

test('ordinary renewal of the same account id preserves unfinished work', async () => {
  setAuthToken(accountSession('a'));
  openApp('/gm-screen/practice');
  fireEvent.change(await screen.findByLabelText('Private GM draft'), { target: { value: 'Continue working' } });
  act(() => setAuthToken(accountSession('a', 'renewed')));
  expect(screen.getByDisplayValue('Continue working')).toBeVisible();
  expect(apiClient.get).toHaveBeenCalledTimes(1);
});
