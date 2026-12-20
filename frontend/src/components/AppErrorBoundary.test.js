import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import { getAuthToken, setAuthToken } from '@/lib/auth';
import { feedbackSection, submitFeedback } from '@/lib/feedback';
import AppErrorBoundary from './AppErrorBoundary';
import GlobalFeedbackButton from './GlobalFeedbackButton';
import PlayerSuggestionBox from './dashboard/player/PlayerSuggestionBox';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { post: jest.fn() } }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));

const marker = () => require('crypto').randomBytes(16).toString('hex');
const signIn = (name = 'Member') => setAuthToken(['sample', btoa(JSON.stringify({ sub: name })), marker()].join('.'));
const receipt = payload => ({ status: 200, data: { ...payload, id: 'report', status: 'new', username: 'Member' } });
const sample = {
  category: 'bug', area: 'general', priority: 'normal', title: 'My report',
  message: 'Keep this typed message.', page_path: '/home',
};

beforeEach(() => {
  jest.clearAllMocks();
  apiClient.post.mockReset();
  signIn();
});
afterEach(() => {
  jest.restoreAllMocks();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

function Crash({ value }) {
  throw new Error(value);
}

function showCrash(value) {
  window.history.replaceState(null, '', '/tv?invite=' + value + '#link=' + value);
  // Silence React's development-only diagnostics for this deliberate exception.
  jest.spyOn(console, 'error').mockImplementation(() => {});
  render(<AppErrorBoundary><Crash value={value} /></AppErrorBoundary>);
}

test('reporting is voluntary and sends only a reference, no location, stack or error data', async () => {
  const value = marker();
  showCrash(value);
  expect(document.body.textContent.includes(value)).toBe(false);
  expect(apiClient.post).not.toHaveBeenCalled();
  apiClient.post.mockImplementationOnce(async (_, body) => receipt(body));
  await act(async () => fireEvent.click(screen.getByText('Send report to admin')));
  expect(screen.getByRole('status')).toHaveTextContent('Report saved');
  const [path, body, options] = apiClient.post.mock.calls[0];
  expect(path).toBe('/feedback');
  expect(options.rqkExpectedAccount).toBe('Member');
  expect(JSON.stringify(body).includes(value)).toBe(false);
  expect(body.page_path).toBe('');
  expect(body.title).toMatch(/^App error RQK-[A-Z0-9]{8}$/);
  expect(body.message).toBe('Keeper could not display a screen. Error code ' + body.title.slice(10) + '.');
  expect(screen.getByText('Report sent')).toBeDisabled();
});

test('a failed report stays recoverable and never displays a raw server message', async () => {
  const value = marker();
  showCrash(value);
  let finish;
  apiClient.post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fireEvent.click(screen.getByText('Send report to admin'));
  fireEvent.click(screen.getByText('Sending…'));
  expect(apiClient.post).toHaveBeenCalledTimes(1);
  await act(async () => finish({ status: 202, data: {} }));
  expect(screen.getByRole('status')).toHaveTextContent('Could not confirm');
  apiClient.post.mockRejectedValueOnce({ response: { data: { detail: value } } });
  await act(async () => fireEvent.click(screen.getByText('Send report to admin')));
  expect(document.body.textContent.includes(value)).toBe(false);
  expect(screen.getByText('Send report to admin')).toBeEnabled();
});

test('a replacement session cannot send a previous crash report', async () => {
  showCrash(marker());
  signIn();
  await act(async () => fireEvent.click(screen.getByText('Send report to admin')));
  expect(apiClient.post).not.toHaveBeenCalled();
  expect(screen.getByRole('status')).toHaveTextContent('Could not confirm');
});

test('unsigned recovery shows no protected actions', () => {
  setAuthToken('');
  showCrash(marker());
  expect(screen.getByText('Reload page')).toBeEnabled();
  expect(screen.queryByText('Send report to admin')).toBeNull();
});

test.each([
  ['/gm-screen/hidden?query', '/gm-screen'], ['/characters/hidden', '/characters'],
  ['/tv/hidden', ''], ['/reset-password#hidden', ''], ['https://example.invalid/home', ''],
])('only the general section is sent for %s', (path, expected) => {
  expect(feedbackSection(path)).toBe(expected);
});

test.each([
  { status: 202 }, { rqkOffline: true }, { headers: { 'x-rqk-offline-cache': '1' } },
  { data: {} }, { data: { ...receipt(sample).data, username: 'Other' } },
  { data: { ...receipt(sample).data, message: 'A different report' } },
])('receipt missing, stale or for another submission %#', async fields => {
  apiClient.post.mockResolvedValueOnce({ ...receipt(sample), ...fields });
  await expect(submitFeedback(sample, getAuthToken())).rejects.toThrow('Unconfirmed');
});

test('failed delivery keeps the feedback form and its text, confirmed retry closes it', async () => {
  render(<MemoryRouter initialEntries={['/gm-screen/private-id']}><GlobalFeedbackButton isAuthenticated /></MemoryRouter>);
  fireEvent.click(screen.getByTestId('global-feedback-btn'));
  expect(screen.queryByText(/private-id/)).toBeNull();
  fireEvent.change(screen.getByTestId('global-feedback-title-input'), { target: { value: sample.title } });
  fireEvent.change(screen.getByTestId('global-feedback-message-input'), { target: { value: sample.message } });
  apiClient.post.mockResolvedValueOnce({ status: 200, data: {} });
  await act(async () => fireEvent.click(screen.getByTestId('global-submit-feedback-btn')));
  expect(screen.getByTestId('global-feedback-message-input')).toHaveValue(sample.message);
  expect(toast.success).not.toHaveBeenCalled();
  apiClient.post.mockImplementationOnce(async (_, body) => receipt(body));
  await act(async () => fireEvent.click(screen.getByTestId('global-submit-feedback-btn')));
  expect(apiClient.post.mock.calls[1][1].page_path).toBe('/gm-screen');
  expect(screen.queryByTestId('global-feedback-modal')).toBeNull();
  expect(toast.success).toHaveBeenCalledTimes(1);
});

test('a failed suggestion cannot clear the player’s draft', async () => {
  const { container } = render(<PlayerSuggestionBox />);
  fireEvent.click(container.querySelector('button'));
  fireEvent.change(container.querySelector('input'), { target: { value: sample.title } });
  fireEvent.change(container.querySelector('textarea'), { target: { value: sample.message } });
  apiClient.post.mockResolvedValueOnce({ status: 200, data: {} });
  await act(async () => fireEvent.submit(container.querySelector('form')));
  expect(container.querySelector('textarea')).toHaveValue(sample.message);
  expect(toast.success).not.toHaveBeenCalled();
  apiClient.post.mockImplementationOnce(async (_, body) => receipt(body));
  await act(async () => fireEvent.submit(container.querySelector('form')));
  expect(container.querySelector('form')).toBeNull();
  expect(toast.success).toHaveBeenCalledTimes(1);
});

test('logout on a stale error screen never logs out the replacement user', () => {
  showCrash(marker());
  signIn('Second');
  const next = getAuthToken();
  fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
  expect(getAuthToken() === next).toBe(true);
  expect(screen.getByRole('alert')).toHaveTextContent(/account changed/);
  expect(screen.queryByText('Send report to admin')).not.toBeInTheDocument();
});

test('blocked storage keeps the recovery screen on a warning instead of reloading into the same account', () => {
  showCrash(marker());
  const deny = () => { throw new DOMException('blocked', 'SecurityError'); };
  jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(deny);
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(deny);
  fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
  expect(getAuthToken() === null).toBe(true);
  expect(screen.getByRole('alert')).toHaveTextContent(/could not clear saved sign-in details/);
  expect(screen.queryByText('Send report to admin')).not.toBeInTheDocument();
});
