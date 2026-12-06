/**
 * The character sheet on a tablet or desktop: everything on one page, every number
 * rolling through the same handlers as the wheel. Synthetic character, mocked API.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import HexCharacterSheet, { BOARD_QUERY } from './HexCharacterSheet';
import { boardSkillRows, passivePerception } from './HexSheetBoard';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), patch: jest.fn(), post: jest.fn(), put: jest.fn() },
}));
jest.mock('sonner', () => {
  const toast = Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() });
  return { toast, Toaster: () => null };
});
jest.mock('@/components/clean-sheet/CleanSpellsTab', () => function MockSpellsTab() { return <div data-testid="spells-list" />; });
const rolled = [];
jest.mock('@/components/DiceRollFlicker', () => function MockFlicker(props) {
  rolled.push(props);
  return <div data-testid="dice-flicker">{props.label} {props.total}</div>;
});
jest.mock('@/components/LevelUpWizard', () => function MockLevelUp() { return null; });

const apiClient = require('@/lib/apiClient').default;

const WREN = {
  id: 'char-wren', name: 'Wren', level: 3, character_class: 'Rogue',
  strength: 10, dexterity: 17, constitution: 13, intelligence: 12, wisdom: 14, charisma: 10,
  saving_throw_proficiencies: ['dexterity', 'intelligence'], skill_proficiencies: ['Stealth', 'Perception'],
  max_hit_points: 21, current_hit_points: 9,
};

function setScreen(matchesBoard) {
  window.matchMedia = jest.fn((query) => ({
    matches: matchesBoard && query === BOARD_QUERY,
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
  }));
}

async function openSheet() {
  apiClient.get.mockResolvedValue({ data: WREN });
  render(
    <MemoryRouter initialEntries={[`/characters/${WREN.id}`]}>
      <Routes><Route path="/characters/:characterId" element={<HexCharacterSheet />} /></Routes>
    </MemoryRouter>,
  );
}

const originalMatchMedia = window.matchMedia;
beforeEach(() => { jest.clearAllMocks(); rolled.length = 0; });
afterEach(() => { window.matchMedia = originalMatchMedia; });

test('a big screen shows the whole sheet instead of the wheel', async () => {
  setScreen(true);
  await openSheet();
  expect(await screen.findByTestId('hex-board')).toBeInTheDocument();
  expect(screen.queryByTestId('hex-wheel')).not.toBeInTheDocument();
  expect(screen.getByTestId('hex-sheet')).toHaveClass('hex-sheet--board');
  expect(screen.getByTestId('hex-board-hp')).toHaveTextContent('9 / 21');
  expect(screen.getByTestId('hex-board-initiative')).toHaveTextContent('+3');
  // All six abilities, all six saves and all eighteen skills are on screen at once.
  expect(screen.getAllByTestId(/^hex-board-ability-/)).toHaveLength(6);
  expect(screen.getAllByTestId(/^hex-board-save-/)).toHaveLength(6);
  expect(screen.getAllByTestId(/^hex-board-skill-/)).toHaveLength(18);
});

test('the board starts at tablet width, and phones (even on their side) keep the wheel', () => {
  expect(BOARD_QUERY).toBe('(min-width: 720px) and (min-height: 600px)');
});

test('a phone keeps the wheel', async () => {
  setScreen(false);
  await openSheet();
  expect(await screen.findByTestId('hex-wheel')).toBeInTheDocument();
  expect(screen.queryByTestId('hex-board')).not.toBeInTheDocument();
});

test('checks, saves, skills, initiative and dice roll through the sheet', async () => {
  setScreen(true);
  await openSheet();
  fireEvent.click(await screen.findByTestId('hex-board-ability-dexterity'));
  expect(rolled.at(-1).label).toBe('Dexterity Check');
  expect(rolled.at(-1).modifier).toBe(3);
  fireEvent.click(screen.getByTestId('hex-board-save-dexterity'));
  expect(rolled.at(-1).label).toBe('Dexterity Save');
  expect(rolled.at(-1).modifier).toBe(5);
  fireEvent.click(screen.getByTestId('hex-board-skill-stealth'));
  expect(rolled.at(-1).label).toBe('Stealth');
  expect(rolled.at(-1).modifier).toBe(5);
  fireEvent.click(screen.getByTestId('hex-board-initiative'));
  expect(rolled.at(-1).label).toBe('Initiative');
  fireEvent.click(screen.getByTestId('hex-board-die-8'));
  expect(rolled.at(-1).rolls[0].sides).toBe(8);
});

test('hit points open their own page, and Back returns to the board', async () => {
  setScreen(true);
  await openSheet();
  fireEvent.click(await screen.findByTestId('hex-board-hp'));
  expect(screen.queryByTestId('hex-board')).not.toBeInTheDocument();
  expect(screen.getByTestId('hex-sheet')).toHaveAttribute('data-view', 'hp');
  fireEvent.click(screen.getByTestId('hex-back'));
  expect(screen.getByTestId('hex-board')).toBeInTheDocument();
});

test('the panel tabs switch between actions, magic, equipment, traits and notes', async () => {
  setScreen(true);
  await openSheet();
  const actions = await screen.findByTestId('hex-board-tab-actions');
  expect(actions).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByTestId('hex-board-actions')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('hex-board-tab-magic'));
  expect(screen.getByTestId('hex-board-tab-magic')).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByTestId('spells-list')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('hex-board-tab-traits'));
  expect(screen.getByTestId('hex-traits-details')).toBeInTheDocument();
});

test('passive Perception is 10 plus the Perception modifier', () => {
  const rows = boardSkillRows(WREN, 2);
  // Wisdom +2, proficient +2.
  expect(passivePerception(rows)).toBe(14);
});
