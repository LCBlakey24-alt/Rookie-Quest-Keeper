import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import PrivacyRightsPanel from './PrivacyRightsPanel';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

describe('Account-owned privacy rights requests', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    apiClient.get.mockResolvedValue({ status: 200, data: [] });
  });

  test('requests have an explicit action type and are acknowledged, not called completed', async () => {
    apiClient.post.mockResolvedValue({
      status: 202, data: { request: {
        id: 'request-1', request_type: 'access', details: '',
        status: 'received', created_at: '2026-11-14T12:00:00Z',
      } },
    });
    render(<PrivacyRightsPanel username="Owner" />);
    expect(await screen.findByTestId('privacy-rights-panel')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('privacy-rights-submit'));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/privacy/requests', {
      request_type: 'access', details: '',
    }, { rqkExpectedAccount: 'Owner' }));
    expect(await screen.findByText('Received')).toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith('Your privacy request was received for review.');
    expect(screen.getByText(/submitting one does not automatically change or delete/i)).toBeInTheDocument();
  });

  test('displays only the request list returned by the authenticated API', async () => {
    apiClient.get.mockResolvedValueOnce({ status: 200, data: [{
      id: 'this-users-request', request_type: 'correction',
      status: 'needs_information', details: 'Correct the account record',
      public_note: 'Please check your recovery email.',
      created_at: '2026-11-14T12:00:00Z',
    }] });
    render(<PrivacyRightsPanel username="Owner" />);
    await waitFor(() => expect(screen.getByText('More information needed')).toBeInTheDocument());
    expect(screen.getByText(/Operator update: Please check your recovery email/)).toBeInTheDocument();
    expect(screen.queryByText(/admin notes/i)).not.toBeInTheDocument();
  });

  test('shows fetch errors instead of a misleading empty history', async () => {
    apiClient.get.mockRejectedValueOnce(new Error('offline'));
    render(<PrivacyRightsPanel username="Owner" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load your private requests/i);
    expect(screen.queryByText(/No privacy requests have been submitted/)).not.toBeInTheDocument();
  });

  test('errors during submission do not claim the request was received', async () => {
    apiClient.post.mockRejectedValueOnce(new Error('service unavailable'));
    render(<PrivacyRightsPanel username="Owner" />);
    fireEvent.click(screen.getByTestId('privacy-rights-submit'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });

  test.each([{ data: {} }, { data: ['incomplete'] }, { status: 200, data: [], rqkOffline: true }])(
    'a broken response never becomes an empty history %#', async response => {
      apiClient.get.mockResolvedValueOnce({ status: 200, ...response });
      render(<PrivacyRightsPanel username="Owner" />);
      expect(await screen.findByRole('alert')).toHaveTextContent(/could not load/i);
      expect(screen.queryByText(/No privacy requests/i)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      expect(await screen.findByText(/No privacy requests/i)).toBeVisible();
    });

  test.each([
    { created_at: null }, { id: '', status: 'received' }, { request_type: 'deletion' },
    { status: 'closed' }, { details: 'other' }, { admin_notes: 'not for requester' },
  ])('incomplete or different receipt keeps text for review %#', async overrides => {
    const request = { id: 'case-id', status: 'received', request_type: 'access', details: 'Draft',
      created_at: '2026-11-14T12:00:00Z', ...overrides };
    apiClient.post.mockResolvedValueOnce({ status: 202, data: { request } });
    render(<PrivacyRightsPanel username="Owner" />);
    await screen.findByText(/No privacy requests/i);
    fireEvent.change(screen.getByLabelText(/Further details/), { target: { value: 'Draft' } });
    fireEvent.click(screen.getByTestId('privacy-rights-submit'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/confirm/i);
    expect(screen.getByLabelText(/Further details/)).toHaveValue('Draft');
    expect(toast.success).not.toHaveBeenCalled();
  });

  test('a late history read cannot erase a confirmed receipt and the reference is visible', async () => {
    let resolve;
    apiClient.get.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    apiClient.post.mockResolvedValueOnce({ status: 202, data: { request: {
      id: 'reference-123', status: 'received', request_type: 'access', details: '', created_at: '2026-11-14T12:00:00Z',
    } } });
    render(<PrivacyRightsPanel username="Owner" />);
    fireEvent.click(screen.getByTestId('privacy-rights-submit'));
    expect(await screen.findByText(/reference-123/)).toBeVisible();
    await act(async () => resolve({ status: 200, data: [] }));
    expect(screen.getByText(/reference-123/)).toBeVisible();
    expect(screen.queryByText(/No privacy requests/i)).toBeNull();
  });

  test('a changed account cannot inherit history or acknowledge an outstanding request', async () => {
    let resolve;
    apiClient.post.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const panel = render(<PrivacyRightsPanel username="Owner" />);
    await screen.findByText(/No privacy requests/i);
    fireEvent.click(screen.getByTestId('privacy-rights-submit'));
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled();
    panel.rerender(<PrivacyRightsPanel username="Other" />);
    await act(async () => resolve({ status: 202, data: { request: {
      id: 'previous-account', status: 'received', request_type: 'access', details: '', created_at: '2026-11-14T12:00:00Z',
    } } }));
    expect(screen.queryByText(/previous-account/)).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
  });
});
