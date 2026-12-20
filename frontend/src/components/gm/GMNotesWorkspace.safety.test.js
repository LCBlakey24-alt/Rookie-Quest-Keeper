import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import { clearAuthToken, setAuthToken } from '@/lib/auth';
import GMNotesWorkspace from './GMNotesWorkspace';

jest.mock('@/lib/apiClient', () => ({ get: jest.fn(), post: jest.fn(), delete: jest.fn() }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

const note = { id: 'one', campaign_id: 'gm', content: 'First plan' };
const auth = sub => setAuthToken(['fixture', btoa(JSON.stringify({ sub })), 'fixture'].join('.'));
const change = value => fireEvent.change(screen.getByTestId('gm-note-input'), { target: { value } });
const click = name => fireEvent.click(screen.getByRole('button', { name }));
let notes;
beforeEach(() => {
  auth('FixtureGM');
  notes = () => Promise.resolve({ data: [] });
  apiClient.get.mockImplementation(url => url.endsWith('/ingame-notes') ? notes() : Promise.resolve({ data: [] }));
});
afterEach(() => { jest.restoreAllMocks(); clearAuthToken(); });

test('a delayed save keeps the next draft and its receipt belongs to this exact campaign', async () => {
  let release;
  apiClient.post.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  render(<GMNotesWorkspace campaignId="gm" />);
  await screen.findByText('No notes yet.');
  change(note.content);
  click('Save Note');
  change('Next plan');
  fireEvent.keyDown(screen.getByTestId('gm-note-input'), { key: 'Enter', metaKey: true });
  expect(apiClient.post).toHaveBeenCalledTimes(1);
  expect(apiClient.post).toHaveBeenCalledWith('/campaigns/gm/ingame-notes', { content: note.content }, { rqkExpectedAuthScope: 'user:fixturegm' });
  await act(async () => release({ status: 201, data: note }));
  expect(screen.getByTestId('gm-note-input')).toHaveValue('Next plan');
  expect(screen.getByText(note.content)).toBeInTheDocument();
  expect(toast.success).toHaveBeenCalledWith('Note saved');
});

test('unconfirmed writes leave a recoverable draft without suggestions', async () => {
  apiClient.post.mockResolvedValueOnce({ status: 200, data: {} });
  render(<GMNotesWorkspace campaignId="gm" />);
  await screen.findByText('No notes yet.');
  change(note.content);
  click('Save Note');
  expect(await screen.findByRole('alert')).toHaveTextContent(/could not confirm/i);
  expect(screen.getByTestId('gm-note-input')).toHaveValue(note.content);
  expect(apiClient.post).toHaveBeenCalledTimes(1);
  expect(toast.success).not.toHaveBeenCalled();
});

test.each([null, {}, [{ ...note, campaign_id: 'other' }], [null]])('invalid reads are unavailable, never a blank library %#', async data => {
  notes = async () => ({ data });
  render(<GMNotesWorkspace campaignId="gm" />);
  expect(await screen.findByRole('alert')).toHaveTextContent(/could not load/i);
  expect(screen.queryByText('No notes yet.')).not.toBeInTheDocument();
  expect(screen.queryByText(note.content)).not.toBeInTheDocument();
});

test('a refresh that started before a save cannot replace the new note', async () => {
  let release;
  notes = () => new Promise(resolve => { release = resolve; });
  apiClient.post.mockResolvedValueOnce({ status: 201, data: note });
  render(<GMNotesWorkspace campaignId="gm" />);
  change(note.content);
  click('Save Note');
  await waitFor(() => expect(toast.success).toHaveBeenCalled());
  await act(async () => release({ data: [] }));
  expect(screen.getByText(note.content)).toBeInTheDocument();
});

test('a temporary outage keeps the last confirmed list, refusal conceals it', async () => {
  notes = async () => ({ data: [note] });
  render(<GMNotesWorkspace campaignId="gm" />);
  expect(await screen.findByText(note.content)).toBeInTheDocument();
  notes = async () => { throw new Error('outage'); };
  click('Refresh');
  expect(await screen.findByRole('alert')).toHaveTextContent(/could not load/i);
  expect(screen.getByText(note.content)).toBeInTheDocument();
  notes = async () => { throw Object.assign(new Error(), { response: { status: 403 } }); };
  click('Refresh');
  expect(await screen.findByText(/check your campaign access/i)).toHaveAttribute('role', 'alert');
  expect(screen.queryByText(note.content)).not.toBeInTheDocument();
  expect(screen.queryByTestId('gm-note-input')).not.toBeInTheDocument();
});

test('a late campaign or account response cannot replace the new campaign or carry over drafts', async () => {
  let release;
  notes = () => new Promise(resolve => { release = resolve; });
  const view = render(<GMNotesWorkspace campaignId="gm" />);
  change('Earlier campaign');
  notes = async () => ({ data: [] });
  view.rerender(<GMNotesWorkspace campaignId="two" />);
  expect(screen.getByTestId('gm-note-input')).toHaveValue('');
  change('Earlier account');
  await act(async () => auth('AnotherFixtureGM'));
  await act(async () => release({ data: [note] }));
  expect(screen.getByTestId('gm-note-input')).toHaveValue('');
  expect(screen.queryByText(note.content)).not.toBeInTheDocument();
});

test('an empty deletion response is not a confirmed removal', async () => {
  notes = async () => ({ data: [note] });
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  apiClient.delete.mockResolvedValueOnce({ status: 200, data: {} });
  render(<GMNotesWorkspace campaignId="gm" />);
  await screen.findByText(note.content);
  click('Delete note');
  await waitFor(() => expect(toast.error).toHaveBeenCalled());
  expect(screen.getByText(note.content)).toBeInTheDocument();
  expect(toast.success).not.toHaveBeenCalled();
});
