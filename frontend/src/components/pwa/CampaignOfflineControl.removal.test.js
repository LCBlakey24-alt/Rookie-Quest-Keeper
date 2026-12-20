import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { getCampaignOfflinePack, deleteCampaignOfflinePack } from '@/offline/offlineCampaignPack';
import { getOfflineDataScope } from '@/offline/offlineApiCache';
import CampaignOfflineControl from './CampaignOfflineControl';

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() } }));
jest.mock('@/offline/offlineApiCache', () => ({ getOfflineDataScope: jest.fn() }));
jest.mock('@/offline/offlineCampaignPack', () => ({
  getCampaignOfflinePack: jest.fn(), deleteCampaignOfflinePack: jest.fn(), formatOfflinePackAge: () => 'Just now',
}));

const pack = { campaignName: 'Practice table', scope: 'account:fixture-one', key: 'account:fixture-one::gm:demo', savedAt: 7 };

beforeEach(() => {
  window.history.replaceState({}, '', '/gm-screen/demo');
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  getOfflineDataScope.mockReturnValue(pack.scope);
  getCampaignOfflinePack.mockResolvedValue(pack);
});

afterEach(() => {
  jest.restoreAllMocks();
  window.history.replaceState({}, '', '/');
});

function open() {
  render(<CampaignOfflineControl />);
  fireEvent(window, new Event('rqk:open-offline-campaign'));
}

test('no success while removal is pending or if it aborts', async () => {
  let fail;
  deleteCampaignOfflinePack.mockImplementation(() => new Promise((resolve, reject) => { fail = reject; }));
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
  expect(deleteCampaignOfflinePack).toHaveBeenCalledWith('demo', pack);
  expect(screen.getByRole('button', { name: 'Remove' })).toBeDisabled();
  expect(toast.success).not.toHaveBeenCalled();
  await act(async () => fail(new Error('Aborted')));
  await waitFor(() => expect(toast.error).toHaveBeenCalled());
  expect(await screen.findByText('Practice table')).toBeVisible();
  expect(toast.success).not.toHaveBeenCalled();
});

test('a failed storage read offers a retry and a switch clears the loaded campaign', async () => {
  getCampaignOfflinePack.mockRejectedValueOnce(new Error('Unavailable'));
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('Practice table')).toBeVisible();
  getOfflineDataScope.mockReturnValue('account:fixture-two');
  getCampaignOfflinePack.mockResolvedValue(null);
  await act(async () => window.dispatchEvent(new Event('rqk:auth-scope-changed')));
  expect(screen.queryByText('Practice table')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
});

test('media failure shows a warning after the local records are removed', async () => {
  deleteCampaignOfflinePack.mockResolvedValue(false);
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(toast.warning).toHaveBeenCalled());
  expect(toast.success).not.toHaveBeenCalled();
  expect(screen.queryByText('Practice table')).toBeNull();
});

test('an unbound session cannot claim a previous download or be told it is missing', () => {
  getOfflineDataScope.mockReturnValue('');
  getCampaignOfflinePack.mockClear();
  open();
  expect(getCampaignOfflinePack).not.toHaveBeenCalled();
  expect(screen.getByText(/sign in again with your own account/i)).toBeVisible();
  expect(screen.getByRole('button', { name: /download campaign/i })).toBeDisabled();
  expect(screen.queryByText('Not downloaded')).not.toBeInTheDocument();
});
