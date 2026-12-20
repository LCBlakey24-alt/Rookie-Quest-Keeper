import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import NotesTab from './NotesTab';
import { useNoteSharing } from './NoteSharing';
import { campaignOwner } from './campaignOwner';
import { clearAuthToken, setAuthToken } from '@/lib/auth';

jest.mock('@/lib/apiClient', () => ({ post: jest.fn() }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

const note = { id: 'note-1', content: 'Path through the marsh', campaign_id: 'camp' };
function Workspace({ entry }) {
  const sharing = useNoteSharing('camp', campaignOwner());
  return <NotesTab campaignId="camp" composer={{ draft: '', suggestions: [] }} sessionNotes={[entry]} sharing={sharing} />;
}

beforeEach(() => setAuthToken(['fixture', btoa(JSON.stringify({ sub: 'FixtureGM' })), 'fixture'].join('.')));
afterEach(() => clearAuthToken());
const show = (entry = note) => <Workspace entry={entry} />;
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const review = () => click('Share with Players');
const confirm = () => click('Share with party');

test('review discloses personal copies and the exact optional timeline excerpt before anything is posted', () => {
  const content = 'a'.repeat(199) + '🐉 beyond the marsh';
  render(show({ ...note, content }));
  review();
  expect(screen.getByText(/personal copy/i)).toBeInTheDocument();
  const toggle = screen.getByRole('checkbox', { name: /campaign timeline/i });
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  expect(screen.getByText('a'.repeat(199) + '🐉...')).toBeInTheDocument();
  click('Cancel');
  expect(apiClient.post).not.toHaveBeenCalled();
  review();
  expect(screen.getByRole('checkbox')).not.toBeChecked();
});

test('one pending share at a time and no success until an actual count arrives', async () => {
  let release;
  apiClient.post.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  render(show());
  review();
  const send = screen.getByRole('button', { name: 'Share with party' });
  fireEvent.click(send);
  fireEvent.click(send);
  expect(apiClient.post).toHaveBeenCalledTimes(1);
  const [path, body] = apiClient.post.mock.calls[0];
  expect(path).toBe('/campaigns/camp/sync-note');
  expect(body).toEqual({ note_content: note.content, note_type: 'gm_note', title: 'Campaign Update', create_timeline_event: false });
  expect(toast.success).not.toHaveBeenCalled();
  await act(async () => release({ status: 200, data: { synced_count: 2, timeline_event_id: null } }));
  expect(screen.getByText(/Shared with 2 players/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /share/i })).not.toBeInTheDocument();
});

test('zero is a no-op and leaves the GM in control of retry', async () => {
  apiClient.post.mockResolvedValueOnce({ status: 200, data: { synced_count: 0 } })
    .mockResolvedValueOnce({ status: 200, data: { synced_count: 1, timeline_event_id: 'evt' } });
  render(show());
  review();
  fireEvent.click(screen.getByRole('checkbox'));
  confirm();
  expect(await screen.findByText(/No eligible players/)).toBeInTheDocument();
  expect(toast.success).not.toHaveBeenCalled();
  confirm();
  expect(await screen.findByText(/Shared with 1 player.*timeline/)).toBeInTheDocument();
  expect(apiClient.post.mock.calls[1][1].create_timeline_event).toBe(true);
});

test.each([null, {}, { synced_count: '1' }, { synced_count: -1 }, { synced_count: 1.5 }])(
  'unconfirmed response %j never claims delivery or automatically retries', async data => {
    apiClient.post.mockResolvedValueOnce({ status: 200, data });
    render(show());
    review();
    confirm();
    expect(await screen.findByRole('alert')).toHaveTextContent(/check with players/i);
    expect(toast.success).not.toHaveBeenCalled();
    expect(apiClient.post).toHaveBeenCalledTimes(1);
  });

test('timeline uncertainty after confirmed copies warns against sending those copies again', async () => {
  apiClient.post.mockResolvedValueOnce({ status: 200, data: { synced_count: 1 } });
  render(show());
  review();
  fireEvent.click(screen.getByRole('checkbox'));
  confirm();
  expect(await screen.findByRole('alert')).toHaveTextContent(/Shared with 1 player.*timeline.*unconfirmed/i);
  expect(screen.queryByRole('button', { name: /share/i })).not.toBeInTheDocument();
});

test('no send on edited text or an entry from a different campaign', () => {
  const view = render(show());
  review();
  view.rerender(show({ ...note, content: 'A changed plan' }));
  expect(screen.queryByRole('button', { name: 'Share with party' })).not.toBeInTheDocument();
  view.rerender(show({ ...note, campaign_id: 'other' }));
  expect(screen.queryByText(note.content)).not.toBeInTheDocument();
  expect(apiClient.post).not.toHaveBeenCalled();
});

test('changing accounts between review and send blocks the request', () => {
  render(show());
  review();
  act(() => setAuthToken(['fixture', btoa(JSON.stringify({ sub: 'OtherGM' })), 'fixture'].join('.')));
  confirm();
  expect(apiClient.post).not.toHaveBeenCalled();
});

test('switching tools during a share does not discard the pending or confirmed state', async () => {
  let release;
  apiClient.post.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const view = render(show());
  review();
  confirm();
  view.rerender(show(null));
  view.rerender(show());
  expect(screen.getByText('Sharing with players…')).toHaveAttribute('role', 'status');
  await act(async () => release({ status: 200, data: { synced_count: 1 } }));
  expect(screen.getByText('Shared with 1 player.')).toBeInTheDocument();
  expect(apiClient.post).toHaveBeenCalledTimes(1);
});

test('a lost reply never implies a safe automatic retry', async () => {
  apiClient.post.mockRejectedValueOnce(new Error('connection interrupted'));
  render(show());
  review();
  confirm();
  expect(await screen.findByRole('alert')).toHaveTextContent(/check with players/i);
  expect(apiClient.post).toHaveBeenCalledTimes(1);
});
