import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import { clearAuthToken, setAuthToken } from '@/lib/auth';
import GMHandoutsWorkspace from './GMHandoutsWorkspace';
import { GMHandoutsTab } from '../tabs/HandoutsTab';

jest.mock('@/components/RookFormFillPanel', () => () => null);
jest.mock('@/lib/apiClient', () => ({ get: jest.fn(), put: jest.fn(), post: jest.fn(), delete: jest.fn() }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

const note = { id: 'ledger', campaign_id: 'one', updated_at: 'original', category: 'letter',
  title: 'Orders', content: 'The old gate', allow_player_sharing: false,
  image_url: '', attachment_url: 'local.pdf', attachment_name: 'Map.pdf', attachment_type: 'application/pdf' };
const confirm = (fields = {}) => ({ status: 200, data: { ...note, updated_at: 'next', ...fields } });
const auth = sub => setAuthToken(['fixture', btoa(JSON.stringify({ sub })), 'fixture'].join('.'));
const button = name => screen.getByRole('button', { name });
const click = name => fireEvent.click(button(name));
const content = () => screen.getByRole('textbox', { name: /Content/ });
const change = (input, value) => fireEvent.change(input, { target: { value } });
let rows;
beforeEach(() => {
  auth('FixtureGM');
  rows = [note];
  apiClient.get.mockImplementation(async url => ({ data: url.endsWith('/handouts') ? rows : { recipients: [] } }));
  jest.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => { jest.restoreAllMocks(); clearAuthToken(); });

describe.each([['Prep', GMHandoutsWorkspace], ['Live', GMHandoutsTab]])('%s handout editor', (mode, View) => {
  const save = /^Save( Entry)?$/;
  const create = mode === 'Prep' ? 'New' : 'New Entry';
  const open = async () => {
    const view = render(<View campaignId="one" />);
    const title = await screen.findByText('Orders');
    if (mode === 'Prep') fireEvent.click(title);
    return view;
  };

  test('sends the opened version once and closes only after an exact receipt', async () => {
    let done;
    apiClient.put.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
    await open();
    click('Edit');
    expect(button(create)).toBeDisabled();
    change(content(), '  Find the key. ');
    click(save);
    expect(content()).toBeDisabled();
    expect(button('Cancel')).toBeDisabled();
    expect(apiClient.put).toHaveBeenCalledTimes(1);
    expect(apiClient.put).toHaveBeenCalledWith('/campaigns/one/handouts/ledger',
      expect.objectContaining({ title: 'Orders', expected_updated_at: 'original', attachment_url: 'local.pdf',
        content: 'Find the key.', allow_player_sharing: false }), { rqkExpectedAuthScope: 'user:fixturegm' });
    expect(toast.success).not.toHaveBeenCalled();
    await act(async () => done(confirm({ content: 'Find the key.' })));
    expect(await screen.findByText('Find the key.')).toBeVisible();
    expect(screen.queryByRole('button', { name: save })).toBeNull();
    expect(toast.success).toHaveBeenCalledTimes(1);
    click('Edit');
    apiClient.put.mockResolvedValueOnce(confirm({ updated_at: 'last' }));
    change(content(), note.content);
    click(save);
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(2));
    expect(apiClient.put.mock.calls[1][1].expected_updated_at).toBe('next');
  });

  test.each([{}, { id: 'different' }, { campaign_id: 'different' }, { updated_at: 'original' },
    { title: 'wrong' }, { attachment_url: '' }, { allow_player_sharing: true }])(
    'an incomplete or different save keeps the draft %#', async fields => {
      await open();
      click('Edit');
      change(content(), 'My draft');
      apiClient.put.mockResolvedValueOnce(Object.keys(fields).length ? confirm({ content: 'My draft', ...fields }) : { status: 200, data: {} });
      click(save);
      expect(await screen.findByRole('alert')).toHaveTextContent('Save unconfirmed');
      expect(content()).toHaveValue('My draft');
      expect(toast.success).not.toHaveBeenCalled();
      expect(apiClient.post).not.toHaveBeenCalled();
    });

  test('a changed or removed handout requires review and never silently creates another one', async () => {
    await open();
    click('Edit');
    change(content(), 'Review this');
    apiClient.put.mockRejectedValueOnce({ response: { status: 409 } });
    click(save);
    expect(await screen.findByRole('alert')).toHaveTextContent(/changed or was removed/i);
    expect(content()).toHaveValue('Review this');
    expect(button(save)).toBeDisabled();
    expect(apiClient.post).not.toHaveBeenCalled();
    rows = [{ ...note, title: 'Updated elsewhere' }];
    click('Reload handouts');
    expect(await screen.findByText('Updated elsewhere')).toBeVisible();
    expect(apiClient.put).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
  });

  test('new handout stays editable on failure and a successful receipt adds only one item', async () => {
    await open();
    click(create);
    change(screen.getByRole('textbox', { name: /Title/ }), '  Visiting  ');
    change(content(), 'A secret');
    apiClient.post.mockResolvedValueOnce({ status: 200, data: {} });
    click(save);
    expect(await screen.findByRole('alert')).toHaveTextContent('Save unconfirmed');
    expect(content()).toHaveValue('A secret');
    expect(toast.success).not.toHaveBeenCalled();
    apiClient.post.mockImplementationOnce(async (_, data) => ({ status: 200, data: {
      ...data, id: 'parcel', campaign_id: 'one', updated_at: 'new', shared_with: [],
    } }));
    click(save);
    expect(await screen.findByText('Visiting')).toBeVisible();
    expect(apiClient.post.mock.calls[1][1]).not.toHaveProperty('expected_updated_at');
    expect(apiClient.post.mock.calls[1][2]).toEqual({ rqkExpectedAuthScope: 'user:fixturegm' });
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  test('deletion warns about existing copies, sends a revision and waits for the deletion receipt', async () => {
    await open();
    window.confirm.mockReturnValueOnce(false);
    click(/^Delete/);
    expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/player copies/i));
    expect(apiClient.delete).not.toHaveBeenCalled();
    apiClient.delete.mockResolvedValueOnce({ status: 200, data: {} });
    click(/^Delete/);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByText('Orders')).toBeVisible();
    expect(toast.success).not.toHaveBeenCalled();
    expect(apiClient.delete).toHaveBeenCalledWith('/campaigns/one/handouts/ledger',
      { data: { expected_updated_at: 'original' }, rqkExpectedAuthScope: 'user:fixturegm' });
    apiClient.delete.mockResolvedValueOnce({ status: 200, data: { deleted_deliveries: 2, message: 'Handout deleted' } });
    click(/^Delete/);
    await waitFor(() => expect(screen.queryByText('Orders')).toBeNull());
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  const choose = (view, name = 'Key.png', type = 'image/png') => fireEvent.change(
    view.container.querySelector('input[type=file]'),
    { target: { files: [new File(['image'], name, { type })] } },
  );
  const readers = () => {
    const pending = [];
    jest.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function () { pending.push(this); });
    return pending;
  };

  test('a cancelled or older file read cannot leak into the next entry', async () => {
    const queue = readers();
    const view = await open();
    click('Edit');
    choose(view);
    expect(button(save)).toBeDisabled();
    click('Cancel');
    click(create);
    change(screen.getByRole('textbox', { name: /Title/ }), 'Book');
    choose(view, 'Page.png');
    choose(view, 'Final.png');
    queue.forEach((reader, i) => {
      Object.defineProperty(reader, 'result', { value: 'data:image/png;base64,' + btoa('file' + i) });
    });
    act(() => { queue[2].onload(); queue[1].onload(); queue[0].onload(); });
    expect(button(save)).toBeEnabled();
    apiClient.post.mockResolvedValueOnce({});
    click(save);
    expect(apiClient.post.mock.calls[0][1]).toMatchObject({
      attachment_name: 'Final.png', attachment_type: 'image/png', attachment_url: queue[2].result,
      image_url: queue[2].result,
    });
    await screen.findByRole('alert');
  });

  test('a failed attachment never silently saves an older file or discards the draft', async () => {
    const queue = readers();
    const view = await open();
    click('Edit');
    change(content(), 'In progress');
    choose(view);
    expect(button(save)).toBeDisabled();
    act(() => queue[0].onerror());
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not read/i);
    expect(button(save)).toBeDisabled();
    expect(content()).toHaveValue('In progress');
    expect(apiClient.put).not.toHaveBeenCalled();
    click('Keep current draft');
    apiClient.put.mockResolvedValueOnce(confirm({ content: 'In progress' }));
    click(save);
    expect(apiClient.put.mock.calls[0][1]).toMatchObject({ attachment_name: 'Map.pdf', attachment_url: 'local.pdf' });
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  });

  test('refreshes read counts after editing a previously delivered entry', async () => {
    rows = [{ ...note, delivery_status: [{ username: 'one', read: true }], shared_with: ['one'] }];
    await open();
    click('Edit');
    const receipt = confirm({ shared_with: ['one'] });
    rows = [{ ...receipt.data, delivery_status: [{ username: 'one', read: false }], unread_count: 1 }];
    apiClient.put.mockResolvedValueOnce(receipt);
    click(save);
    expect(await screen.findByText(/1 unread/)).toBeVisible();
  });

  test('an account switch discards an old edit acknowledgement', async () => {
    let done;
    apiClient.put.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
    await open();
    click('Edit');
    click(save);
    rows = [];
    await act(async () => auth('FixtureOther'));
    await act(async () => done(confirm()));
    expect(screen.queryByText('Orders')).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
  });

  test('viewing an offline copy cannot write an unseen revision', async () => {
    apiClient.get.mockResolvedValueOnce({ data: rows, rqkOffline: true });
    await open();
    expect(button(create)).toBeDisabled();
    expect(button('Edit')).toBeDisabled();
    expect(button(/^Delete/)).toBeDisabled();
  });
});
