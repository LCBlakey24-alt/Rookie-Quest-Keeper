import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { clearAuthToken, setAuthToken } from '@/lib/auth';
import apiClient from '@/lib/apiClient';
import LiveSessionGridPage from './LiveSessionGridPage';

jest.mock('@/lib/apiClient', () => ({ get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn(), delete: jest.fn() }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() } }));

const places = [
  { id: 'a', name: 'East Docks', description: 'Wrong docks' },
  { id: 'b', name: 'East Docks', description: 'Correct docks' },
];
const npcs = [
  { id: 'sailor', name: 'First mate', location_id: 'b', location: 'East Docks' },
  { id: 'tailor', name: 'Shipwright', location_id: 'a', location: 'East Docks' },
  { id: 'cook', name: 'East Docks Cook', location_id: 'elsewhere' },
  { id: 'unknown', name: 'No location ID', location: 'East Docks' },
];
const originalWidth = window.innerWidth;
const originalPath = window.location.href;
beforeEach(() => {
  localStorage.clear();
  window.innerWidth = 390;
  window.dispatchEvent(new Event('resize'));
  setAuthToken(['fixture', btoa(JSON.stringify({ sub: 'FixtureGM' })), 'fixture'].join('.'));
  apiClient.get.mockImplementation(async url => {
    const section = url.split('/').pop();
    const data = {
      'live-bootstrap': { campaign: { id: 'one' }, players: [], notes: [], scenarios: [], calendar: null },
      'live-state': { companion_npc_ids: [] },
      npcs, locations: places, timeline: { events: [] },
    };
    return { data: data[section] || [] };
  });
});
afterEach(() => { window.history.replaceState({}, '', originalPath); window.innerWidth = originalWidth; clearAuthToken(); });

const open = tool => {
  localStorage.setItem('gm.liveMode.focus.one', JSON.stringify({ activeTool: tool }));
  window.history.replaceState({}, '', '/gm-screen/one');
  render(<MemoryRouter initialEntries={['/gm-screen/one']}>
    <Routes><Route path="/gm-screen/:campaignId" element={<LiveSessionGridPage />} /></Routes>
  </MemoryRouter>);
};

test.each(['maps', 'npcs'])('%s can start a private note with the phone drawer closed', async tool => {
  open(tool);
  if (tool === 'maps') fireEvent.click((await screen.findAllByText('East Docks', {}, { timeout: 4000 }))[1]);
  else fireEvent.click(await screen.findByTestId('roster-select-sailor'));
  expect(screen.queryByTestId('live-tool-notes')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Quick Note' }));
  expect(await screen.findByTestId('live-quick-note')).toHaveValue(tool === 'maps' ? 'East Docks: ' : 'First mate: ');
  expect(localStorage.getItem('gm.liveNotePrefill.one')).toBeNull();
  expect(apiClient.post).not.toHaveBeenCalled();
});

test('Location and NPCs Here respect the selected place even with matching names', async () => {
  open('npcs');
  fireEvent.click(await screen.findByTestId('roster-select-sailor'));
  fireEvent.click(screen.getByRole('button', { name: 'Location' }));
  expect(await screen.findByText('Correct docks')).toBeInTheDocument();
  expect(screen.queryByText('Wrong docks')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'NPCs Here' }));
  expect(await screen.findByTestId('roster-select-sailor')).toBeInTheDocument();
  expect(screen.queryByTestId('roster-select-tailor')).not.toBeInTheDocument();
  expect(screen.queryByTestId('roster-select-cook')).not.toBeInTheDocument();
  expect(screen.queryByTestId('roster-select-unknown')).not.toBeInTheDocument();
  expect(localStorage.getItem('gm.liveLocationFocus.one')).toBeNull();
  expect(localStorage.getItem('gm.liveNpcSearch.one')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Clear location filter' }));
  expect(screen.getByTestId('roster-select-tailor')).toBeInTheDocument();
  expect(apiClient.post).not.toHaveBeenCalled();
});

test('old device-only content cannot reappear in a new workspace', async () => {
  localStorage.setItem('gm.liveNotePrefill.one', 'Stale note');
  open('notes');
  const input = await screen.findByTestId('live-quick-note');
  fireEvent.focus(input);
  expect(input).toHaveValue('');
  expect(localStorage.getItem('gm.liveNotePrefill.one')).toBe('Stale note');
});
