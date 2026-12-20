import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { clearAuthToken, setAuthToken } from '@/lib/auth';
import apiClient from '@/lib/apiClient';
import GMHandoutsWorkspace from './GMHandoutsWorkspace';
import { GMHandoutsTab } from '../tabs/HandoutsTab';

jest.mock('@/components/RookFormFillPanel', () => () => null);
jest.mock('@/lib/apiClient', () => ({ get: jest.fn(), post: jest.fn() }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

const handout = { id: 'letter', campaign_id: 'camp', title: 'Orders', updated_at: 'v1',
  content: 'Find the old gate.', delivery_status: [], allow_player_sharing: false };
const people = [{ username: 'pilot', character_name: 'Scout' }, { username: 'sailor', character_name: 'Scout' }];
const receipt = actual => ({ status: 200, data: { shared_count: actual.length, shared_with: actual, updated_at: 'v2' } });
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const auth = sub => setAuthToken(['fixture', btoa(JSON.stringify({ sub })), 'fixture'].join('.'));
let rows;
let roster;
beforeEach(() => {
  auth('FixtureGM');
  rows = [handout];
  roster = { recipients: people };
  apiClient.get.mockImplementation(async url => ({ data: url.endsWith('/handouts') ? rows : roster }));
});
afterEach(() => { clearAuthToken(); });

describe.each([['Prep', GMHandoutsWorkspace], ['Live Play', GMHandoutsTab]])('%s handout delivery', (mode, View) => {
  const show = async () => {
    const view = render(<View campaignId="camp" />);
    const title = await screen.findByText('Orders');
    if (mode === 'Prep') fireEvent.click(title);
    return view;
  };

  test('review and cancel do not write, confirm freezes the exact roster and checks the saved revision', async () => {
    await show();
    click('Reveal all');
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(screen.getByText(/Player forwarding is off/)).toBeInTheDocument();
    click('Cancel');
    expect(apiClient.post).not.toHaveBeenCalled();
    let resolve;
    apiClient.post.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    click('Reveal all');
    const confirm = screen.getByRole('button', { name: 'Confirm reveal' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    expect(apiClient.post).toHaveBeenCalledWith('/campaigns/camp/handouts/letter/share',
      { recipients: ['pilot', 'sailor'], expected_updated_at: 'v1' }, { rqkExpectedAuthScope: 'user:fixturegm' });
    expect(screen.queryByText(/Revealed to 2 players/)).not.toBeInTheDocument();
    await act(async () => resolve(receipt(['sailor', 'pilot'])));
    expect(screen.getByText('Revealed to 2 players.')).toBeVisible();
    expect(screen.getByText(/Known by 2/)).toBeVisible();
  });

  test('same-named characters remain distinct, missing receipt never claims success and a retry uses the current version', async () => {
    apiClient.post.mockResolvedValueOnce({ status: 200, data: {} }).mockResolvedValueOnce(receipt(['pilot']))
      .mockResolvedValueOnce({ status: 200, data: { shared_count: 2, shared_with: ['pilot', 'sailor'], updated_at: 'v3' } });
    await show();
    expect(screen.getByRole('button', { name: /Reveal to selected/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Scout.*pilot/ }));
    click(/Reveal to selected/);
    click('Confirm reveal');
    expect(await screen.findByRole('alert')).toHaveTextContent('Delivery unconfirmed');
    expect(toast.success).not.toHaveBeenCalled();
    expect(apiClient.post.mock.calls[0][1].recipients).toEqual(['pilot']);
    click(/Reveal to selected/);
    click('Confirm reveal');
    expect(await screen.findByText('Revealed to 1 player.')).toBeVisible();
    expect(screen.getByText(/Known by 1/)).toBeVisible();
    click('Reveal all');
    click('Confirm reveal');
    expect(await screen.findByText('Revealed to 2 players.')).toBeVisible();
    expect(apiClient.post.mock.calls[2][1].expected_updated_at).toBe('v2');
  });

  test.each([[[]], [['pilot']], [['pilot', 'pilot']], [['pilot', 'wrong']]])('mismatched delivery report %# shows no confirmed names', async actual => {
    apiClient.post.mockResolvedValueOnce(receipt(actual));
    await show();
    click('Reveal all');
    click('Confirm reveal');
    expect(await screen.findByRole('alert')).toHaveTextContent('Delivery unconfirmed');
    expect(screen.queryByText(/Known by/)).not.toBeInTheDocument();
  });

  test('a changed roster requires fresh review and never broadcasts an empty selection', async () => {
    apiClient.post.mockRejectedValueOnce({ response: { status: 409 } });
    await show();
    fireEvent.click(screen.getByRole('checkbox', { name: /pilot/ }));
    click(/Reveal to selected/);
    roster = { recipients: [people[1]] };
    click('Confirm reveal');
    expect(await screen.findByText(/handout or party changed/i)).toBeVisible();
    await screen.findByRole('checkbox', { name: /sailor/ });
    expect(screen.queryByRole('checkbox', { name: /pilot/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reveal to selected/ })).toBeDisabled();
    expect(apiClient.post).toHaveBeenCalledTimes(1);
  });

  test('a failed audience lookup is distinct from an empty roster', async () => {
    roster = { recipients: [null] };
    await show();
    expect(screen.getByRole('button', { name: 'Reveal all' })).toBeDisabled();
    expect(screen.queryByText(/No linked players/)).not.toBeInTheDocument();
    roster = { recipients: people };
    click('Retry players');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reveal all' })).toBeEnabled());
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  test('a failed or mismatched library cannot become an empty workspace', async () => {
    rows = [{ ...handout, campaign_id: 'other' }];
    render(<View campaignId="camp" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load handouts');
    expect(screen.queryByText('Orders')).not.toBeInTheDocument();
  });

  test('a receipt must confirm a new version even with the right names', async () => {
    apiClient.post.mockResolvedValueOnce({ status: 200, data: { shared_count: 2, shared_with: ['pilot', 'sailor'] } });
    await show();
    click('Reveal all');
    click('Confirm reveal');
    expect(await screen.findByRole('alert')).toHaveTextContent('Delivery unconfirmed');
    expect(screen.queryByText(/Known by/)).not.toBeInTheDocument();
  });

  test('an authorization failure blocks access even when the handout list finishes later', async () => {
    let finish;
    apiClient.get.mockImplementationOnce(() => new Promise(done => { finish = done; }))
      .mockRejectedValueOnce({ response: { status: 403 } });
    render(<View campaignId="camp" />);
    await act(async () => finish({ data: rows }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load handouts');
    expect(screen.queryByText('Orders')).not.toBeInTheDocument();
    click('Retry handouts');
    expect(await screen.findByText('Orders')).toBeVisible();
  });

  test('offline handouts are readable, with a reconnect action before sharing', async () => {
    apiClient.get.mockResolvedValueOnce({ data: rows, rqkOffline: true });
    await show();
    expect(screen.getByText(/Offline copy/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Reveal all' })).toBeDisabled();
    click('Refresh');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reveal all' })).toBeEnabled());
  });

  test('filtering out an entry while delivery is pending preserves the response', async () => {
    let resolve;
    apiClient.post.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    await show();
    click('Reveal all');
    click('Confirm reveal');
    fireEvent.change(screen.getByLabelText('Search handouts'), { target: { value: 'something else' } });
    await act(async () => resolve({ status: 200, data: {} }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Orders.*Delivery unconfirmed/);
  });

  test('switching accounts discards an open review and a delayed acknowledgement', async () => {
    let resolve;
    apiClient.post.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    await show();
    click('Reveal all');
    click('Confirm reveal');
    rows = [];
    await act(async () => auth('OtherFixtureGM'));
    await act(async () => resolve(receipt(['pilot', 'sailor'])));
    expect(screen.queryByText('Orders')).not.toBeInTheDocument();
    expect(screen.queryByText(/Revealed to/)).not.toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });
});
