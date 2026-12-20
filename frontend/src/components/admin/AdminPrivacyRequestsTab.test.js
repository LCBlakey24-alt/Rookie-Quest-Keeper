import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import apiClient from '@/lib/apiClient';
import { toast } from 'sonner';
import AdminPrivacyRequestsTab from './AdminPrivacyRequestsTab';

jest.mock('@/lib/apiClient', () => ({ __esModule: true, default: { get: jest.fn(), patch: jest.fn() } }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

const fixture = {
  id: 'privacy-1',
  username: 'TableMember',
  request_type: 'access',
  details: 'Please let me know what you hold.',
  status: 'received',
  created_at: '2026-11-14T12:00:00Z',
  updated_at: '2026-11-14T12:00:00Z',
  admin_notes: '',
  public_note: '',
};

describe('Admin privacy rights queue', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    apiClient.get.mockResolvedValue({ status: 200, data: [fixture] });
  });

  test('admin sees request and can record private notes and a public update', async () => {
    apiClient.patch.mockResolvedValue({ status: 200, data: {
      ...fixture, updated_at: '2026-11-18T00:00:00Z', status: 'in_review', admin_notes: 'Internal note',
      public_note: 'Request is being reviewed.',
    } });
    render(<AdminPrivacyRequestsTab username="Staff" />);
    expect(await screen.findByText(/access — TableMember/)).toBeInTheDocument();
    const statusSelect = screen.getByLabelText('Status');
    fireEvent.change(statusSelect, { target: { value: 'in_review' } });
    fireEvent.change(screen.getByLabelText(/Internal operator notes/i), { target: { value: 'Internal note' } });
    fireEvent.change(screen.getByLabelText(/Message visible to this requester/i), { target: { value: 'Request is being reviewed.' } });
    fireEvent.click(screen.getByRole('button', { name: /Save review status/i }));
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledWith('/admin/privacy/requests/privacy-1', {
      status: 'in_review',
      admin_notes: 'Internal note',
      public_note: 'Request is being reviewed.',
      expected_updated_at: fixture.updated_at,
    }, { rqkExpectedAccount: 'Staff' }));
    expect(toast.success).toHaveBeenCalledWith('Request status saved.');
  });

  test('error when protected queue is unavailable is visible', async () => {
    apiClient.get.mockRejectedValueOnce(new Error('forbidden'));
    render(<AdminPrivacyRequestsTab username="Staff" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/unable to read the protected privacy request queue/i);
  });

  test.each([[{}], [[{ ...fixture, status: 'unknown' }]], [[fixture, fixture]]])(
    'a malformed queue cannot report an empty list or a pending count %#', async data => {
      apiClient.get.mockResolvedValueOnce({ status: 200, data });
      render(<AdminPrivacyRequestsTab username="Staff" />);
      expect(await screen.findByRole('alert')).toHaveTextContent(/unable to read/i);
      expect(screen.queryByText(/No privacy requests|0 request/i)).toBeNull();
    });

  test.each([{}, { id: 'another' }, { username: 'another' }, { admin_notes: '' }, { updated_at: fixture.updated_at }])(
    'unconfirmed changes keep the draft and the last confirmed count %#', async fields => {
      const next = { ...fixture, admin_notes: 'Review', status: 'closed', updated_at: '2026-11-18T00:00:00Z' };
      apiClient.patch.mockResolvedValueOnce({ status: 200, data: Object.keys(fields).length ? { ...next, ...fields } : {} });
      render(<AdminPrivacyRequestsTab username="Staff" />);
      fireEvent.change(await screen.findByLabelText('Status'), { target: { value: 'closed' } });
      fireEvent.change(screen.getByLabelText(/Internal operator notes/), { target: { value: 'Review' } });
      expect(screen.getByText(/1 request/)).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: /Save review status/ }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/confirm/i);
      expect(screen.getByLabelText(/Internal operator notes/)).toHaveValue('Review');
      expect(toast.success).not.toHaveBeenCalled();
      expect(screen.getByText(/1 request/)).toBeVisible();
    });

  test('a conflict requires refresh, with a chance to copy drafts first', async () => {
    apiClient.patch.mockRejectedValueOnce({ response: { status: 409 } });
    const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
      render(<AdminPrivacyRequestsTab username="Staff" />);
      fireEvent.change(await screen.findByLabelText(/Internal operator notes/), { target: { value: 'Review' } });
      fireEvent.click(screen.getByRole('button', { name: /Save review status/ }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/changed/i);
      expect(screen.getByRole('button', { name: /Save review status/ })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      expect(screen.getByLabelText(/Internal operator notes/)).toHaveValue('Review');
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      expect(await screen.findByLabelText(/Internal operator notes/)).toHaveValue('');
      expect(apiClient.patch).toHaveBeenCalledTimes(1);
    } finally { confirm.mockRestore(); }
  });

  test('saving a second request keeps the first draft and its conflict warning', async () => {
    const other = { ...fixture, id: 'privacy-2' };
    apiClient.get.mockResolvedValueOnce({ status: 200, data: [fixture, other] });
    apiClient.patch.mockRejectedValueOnce({ response: { status: 409 } })
      .mockResolvedValueOnce({ status: 200, data: {
        ...other, updated_at: '2026-11-18T00:00:00Z', admin_notes: 'Second',
      } });
    render(<AdminPrivacyRequestsTab username="Staff" />);
    const [first, second] = await screen.findAllByLabelText(/Internal operator notes/);
    const [saveFirst, saveSecond] = screen.getAllByRole('button', { name: /Save review status/ });
    fireEvent.change(first, { target: { value: 'First' } });
    fireEvent.click(saveFirst);
    expect(await screen.findByRole('alert')).toHaveTextContent(/changed/i);
    fireEvent.change(second, { target: { value: 'Second' } });
    fireEvent.click(saveSecond);
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('alert')).toHaveTextContent(/changed/i);
    expect(first).toHaveValue('First');
    expect(saveFirst).toBeDisabled();
  });

  test('only a confirmed save updates the status count and unlocks refresh', async () => {
    let resolve;
    const changed = jest.fn();
    apiClient.patch.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    render(<AdminPrivacyRequestsTab username="Staff" onSaved={changed} />);
    fireEvent.change(await screen.findByLabelText('Status'), { target: { value: 'closed' } });
    fireEvent.click(screen.getByRole('button', { name: /Save review status/ }));
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled();
    expect(changed).not.toHaveBeenCalled();
    await act(async () => resolve({ status: 200, data: {
      ...fixture, status: 'closed', updated_at: '2026-11-18T00:00:00Z',
    } }));
    expect(changed).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/0 request/)).toBeVisible();
  });
});
