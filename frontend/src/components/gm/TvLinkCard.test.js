import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import TvLinkCard from './TvLinkCard';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), delete: jest.fn() } }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));

beforeEach(() => { jest.resetAllMocks(); window.confirm = jest.fn(() => true); });

test('makes a TV link, shows the code, resets and turns it off', async () => {
  apiClient.get.mockResolvedValue({ data: { code: null } });
  apiClient.post.mockResolvedValueOnce({ data: { code: 'ABCD2345' } }).mockResolvedValueOnce({ data: { code: 'WXYZ6789' } });
  apiClient.delete.mockResolvedValue({ data: { code: null } });
  render(<TvLinkCard campaignId="c1" />);

  fireEvent.click(await screen.findByTestId('tv-link-make'));
  expect(await screen.findByTestId('tv-link-code')).toHaveTextContent('ABCD2345');
  expect(apiClient.post).toHaveBeenCalledWith('/campaigns/c1/tv-link', { expected_code: null });
  expect(screen.getByText(`${window.location.origin}/tv`)).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /New code/ }));
  await waitFor(() => expect(screen.getByTestId('tv-link-code')).toHaveTextContent('WXYZ6789'));

  expect(apiClient.post).toHaveBeenLastCalledWith('/campaigns/c1/tv-link', { expected_code: 'ABCD2345' });
  fireEvent.click(screen.getByRole('button', { name: /Turn off/ }));
  await waitFor(() => expect(apiClient.delete).toHaveBeenCalledWith('/campaigns/c1/tv-link', { data: { expected_code: 'WXYZ6789' } }));
  expect(await screen.findByTestId('tv-link-make')).toBeInTheDocument();
});

test.each([undefined, {}, { code: '' }, { code: 'malformed' }])('unknown link state requires a retry, never a create', async data => {
  apiClient.get.mockResolvedValueOnce({ data }).mockResolvedValueOnce({ data: { code: 'ABCD2345' } });
  render(<TvLinkCard campaignId="c1" />);
  fireEvent.click(await screen.findByRole('button', { name: /retry/i }));
  expect(await screen.findByTestId('tv-link-code')).toHaveTextContent('ABCD2345');
  expect(apiClient.post).not.toHaveBeenCalled();
});

test('a failed or cached read must not masquerade as an empty campaign', async () => {
  apiClient.get.mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ data: { code: 'ABCD2345' }, rqkOffline: true });
  render(<TvLinkCard campaignId="c1" />);
  fireEvent.click(await screen.findByRole('button', { name: /retry/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/check/i);
  expect(screen.queryByTestId('tv-link-make')).toBeNull();
  expect(screen.queryByTestId('tv-link-code')).toBeNull();
});

test.each(['reset', 'disable'])('an unconfirmed %s requires a fresh read', async action => {
  apiClient.get.mockResolvedValueOnce({ data: { code: 'ABCD2345' } });
  apiClient.post.mockResolvedValueOnce({ data: { code: 'ABCD2345' } });
  apiClient.delete.mockResolvedValueOnce({ data: {} });
  render(<TvLinkCard campaignId="c1" />);
  fireEvent.click(await screen.findByRole('button', { name: action === 'reset' ? /new code/i : /turn off/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/check/i);
  expect(toast.success).not.toHaveBeenCalled();
  expect(screen.queryByTestId('tv-link-make')).toBeNull();
});

test('a response from a previous campaign cannot expose its code or announce success', async () => {
  let finish;
  apiClient.get.mockResolvedValue({ data: { code: null } });
  apiClient.post.mockReset().mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const view = render(<TvLinkCard campaignId="c1" />);
  fireEvent.click(await screen.findByTestId('tv-link-make'));
  view.rerender(<TvLinkCard campaignId="c2" />);
  await screen.findByTestId('tv-link-make');
  await act(async () => { finish({ data: { code: 'ABCD2345' } }); });
  expect(screen.queryByTestId('tv-link-code')).toBeNull();
  expect(toast.success).not.toHaveBeenCalled();
});

test('copied TV links keep the code out of request paths and pin the chosen layout', async () => {
  const writeText = jest.fn().mockResolvedValue(undefined);
  const old = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    apiClient.get.mockResolvedValue({ data: { code: 'ABCD2345' } });
    render(<TvLinkCard campaignId="c1" />);
    for (const [label, target] of [['Standing TV link', 'standing-tv'], ['Table link', 'virtual-table']]) {
      fireEvent.click(await screen.findByRole('button', { name: label }));
      expect(writeText).toHaveBeenLastCalledWith(`${window.location.origin}/tv?target=${target}#ABCD2345`);
    }
  } finally {
    if (old) Object.defineProperty(navigator, 'clipboard', old);
    else delete navigator.clipboard;
  }
});
