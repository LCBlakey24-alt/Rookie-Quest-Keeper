// A GM save may suggest actions. Only a separate, reviewed operation may publish or apply one.
import React from 'react';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import LiveSessionGridPage from './LiveSessionGridPage';
import { clearAuthToken, setAuthToken } from '@/lib/auth';

jest.mock('@/data/gmReferenceTablesByEdition', () => ({ GM_REFERENCE_PACK_TABLES_BY_EDITION: [] }));
jest.mock('@/lib/apiClient', () => ({ get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn(), delete: jest.fn() }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() } }));

const apiClient = require('@/lib/apiClient');
const { toast } = require('sonner');
const CAMPAIGN = 'camp-1';

function openLivePlay() {
  return render(
    <MemoryRouter initialEntries={[`/gm-screen/${CAMPAIGN}`]}>
      <Routes>
        <Route path="/gm-screen/:campaignId" element={<LiveSessionGridPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** Drive the real handler the Notes tool is given. */
async function saveNoteThroughTheUi(text) {
  openLivePlay();
  await screen.findByTestId('live-session-grid');
  fireEvent.click(screen.getByTestId('live-tool-notes'));
  const box = await screen.findByTestId('live-quick-note');
  fireEvent.change(box, { target: { value: text } });
  // The real control NotesTab renders, found by its label rather than a
  // testid it does not have.
  const save = screen.getByRole('button', { name: /save/i });
  await act(async () => { fireEvent.click(save); });
}

const syncCalls = () => apiClient.post.mock.calls.filter(([url]) => String(url).includes('/sync'));
const noteCalls = () => apiClient.post.mock.calls.filter(([url]) => /\/ingame-notes$/.test(String(url)));

const receipt = content => ({ status: 201, data: { id: 'note-1', campaign_id: CAMPAIGN, content } });

afterEach(() => clearAuthToken());
beforeEach(() => {
  localStorage.clear();
  setAuthToken(['fixture', btoa(JSON.stringify({ sub: 'FixtureGM' })), 'fixture'].join('.'));
  apiClient.get.mockImplementation(async url => ({ data: url.endsWith('/live-bootstrap') ? {
    campaign: { id: CAMPAIGN }, players: [], notes: [], scenarios: [], calendar: null,
  } : [] }));
  apiClient.post.mockImplementation(async (url, body) => receipt(body.content));
});

test('saving a note that says a character died never calls the campaign mutation endpoint', async () => {
  await saveNoteThroughTheUi('Rina died when the bridge collapsed.');

  await waitFor(() => expect(noteCalls().length).toBe(1));
  expect(syncCalls()).toHaveLength(0);
});

test('a note about an NPC travelling does not call it either', async () => {
  await saveNoteThroughTheUi('Bran has chosen to move to Moonfall.');

  await waitFor(() => expect(noteCalls().length).toBe(1));
  expect(syncCalls()).toHaveLength(0);
});

test('the note is still reported saved', async () => {
  await saveNoteThroughTheUi('Rina died.');
  await waitFor(() => expect(toast.success).toHaveBeenCalled());
});

test('a note still saves when the optional suggestion read fails', async () => {
  // Note-save success must not depend on an optional downstream call.
  apiClient.post.mockImplementation((url, body) => (String(url).includes('/suggestions')
    ? Promise.reject(new Error('offline'))
    : Promise.resolve(receipt(body.content))));
  await saveNoteThroughTheUi('Rina died.');

  await waitFor(() => expect(noteCalls().length).toBe(1));
  await waitFor(() => expect(toast.success).toHaveBeenCalled());
  expect(syncCalls()).toHaveLength(0);
});

test('the source no longer contains an automatic sync call at all', () => {
  // Belt and braces: the handler could be refactored without the mounted
  // tests noticing if some other code path reintroduced the call.
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, 'LiveSessionGridPage.js'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  expect(src).not.toContain('/sync');
  expect(src).not.toContain('syncNoteIntoCampaignState');
});

test.each([
  { status: 200, data: {} },
  { status: 202, data: { id: 'a', content: 'Draft', campaign_id: CAMPAIGN } },
  { status: 201, data: { id: 'a', content: 'Draft', campaign_id: 'other' } },
  { status: 201, data: { id: 'a', content: 'Old draft', campaign_id: CAMPAIGN } },
  { status: 201, data: { id: '', content: 'Draft', campaign_id: CAMPAIGN } },
])('an unconfirmed receipt keeps the draft and does not trigger suggestions %#', async response => {
  apiClient.post.mockResolvedValueOnce(response);
  await saveNoteThroughTheUi('Draft');
  expect(screen.getByTestId('live-quick-note')).toHaveValue('Draft');
  expect(screen.getByText(/Could not confirm the save/)).toBeInTheDocument();
  expect(screen.queryByText('Share with Players')).not.toBeInTheDocument();
  expect(apiClient.post).toHaveBeenCalledTimes(1);
  expect(toast.success).not.toHaveBeenCalled();
});

test('a slow save survives tool changes, blocks repeated keys and keeps newer text', async () => {
  let release;
  apiClient.post.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  await saveNoteThroughTheUi('First');
  const box = screen.getByTestId('live-quick-note');
  fireEvent.change(box, { target: { value: 'Second' } });
  fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
  fireEvent.click(screen.getByTestId('live-tool-overview'));
  fireEvent.click(screen.getByTestId('live-tool-notes'));
  expect(await screen.findByTestId('live-quick-note')).toHaveValue('Second');
  expect(noteCalls()).toHaveLength(1);
  expect(toast.success).not.toHaveBeenCalled();
  await act(async () => release(receipt('First')));
  expect(screen.getByTestId('live-quick-note')).toHaveValue('Second');
  expect(screen.getByText('First')).toBeInTheDocument();
  expect(toast.success).toHaveBeenCalledWith('Note saved');
});

test('an account switch clears the old draft and ignores its response', async () => {
  let release;
  apiClient.post.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  await saveNoteThroughTheUi('Private notes');
  await act(async () => setAuthToken(['fixture', btoa(JSON.stringify({ sub: 'FixtureOther' })), 'fixture'].join('.')));
  await act(async () => release(receipt('Private notes')));
  expect(await screen.findByTestId('live-quick-note')).toHaveValue('');
  expect(screen.queryByText('Private notes')).not.toBeInTheDocument();
  expect(apiClient.post).toHaveBeenCalledTimes(1);
  expect(toast.success).not.toHaveBeenCalled();
});

test.each([null, [{ id: 'missing' }]])('a failed notes read never looks like a fresh campaign %#', async notes => {
  apiClient.get.mockImplementation(async url => ({ data: url.endsWith('/live-bootstrap') ? {
    campaign: { id: CAMPAIGN }, players: [], notes, scenarios: [], calendar: null,
  } : [] }));
  openLivePlay();
  fireEvent.click(await screen.findByTestId('live-tool-notes'));
  await screen.findByTestId('live-quick-note');
  expect(screen.getByText(/could not load recent notes/i)).toBeInTheDocument();
  expect(screen.queryByText('No notes yet.')).not.toBeInTheDocument();
});

test('a rolled table result opens an unsaved draft and appends to existing text', async () => {
  localStorage.setItem('gm.liveMode.focus.' + CAMPAIGN, JSON.stringify({ activeTool: 'tables' }));
  apiClient.get.mockImplementation(async url => ({ data: url.endsWith('/live-bootstrap') ? {
    campaign: { id: CAMPAIGN }, players: [], notes: [], scenarios: [], calendar: null,
  } : url.endsWith('/tables') ? [{
    id: 't1', campaign_id: CAMPAIGN, name: 'Tide watch', die: 'd120', entries: [{ range: '1-120', text: 'Fresh wind' }],
  }] : [] }));
  openLivePlay();
  const roll = async () => {
    const panel = await screen.findByTestId('live-roll-tables-panel');
    fireEvent.click(await within(panel).findByRole('button', { name: /Tide watch/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Roll d120' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to Notes' }));
    return screen.findByTestId('live-quick-note');
  };
  const first = await roll();
  expect(first.value).toMatch(/^Tide watch: d120 rolled \d+ — Fresh wind$/);
  expect(screen.getByText('No notes yet.')).toBeInTheDocument();
  fireEvent.change(first, { target: { value: 'Prior draft' } });
  fireEvent.click(screen.getByTestId('live-tool-tables'));
  expect((await roll()).value).toMatch(/^Prior draft\nTide watch: d120 rolled \d+ — Fresh wind$/);
  expect(noteCalls()).toHaveLength(0);
  expect(syncCalls()).toHaveLength(0);
}, 15000);
