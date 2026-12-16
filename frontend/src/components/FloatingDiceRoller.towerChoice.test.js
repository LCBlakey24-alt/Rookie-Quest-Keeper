import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { loadDiceStyle, loadTowerSkinId } from '@/lib/diceStylePreference';
import FloatingDiceRoller from './FloatingDiceRoller';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(() => new Promise(() => {})) },
}));

jest.mock('sonner', () => {
  const toast = jest.fn();
  toast.error = jest.fn();
  return { __esModule: true, toast };
});

jest.mock('@/components/DiceRollFlicker', () => ({
  __esModule: true,
  default: ({ onReveal }) => (
    <div data-testid="mock-flicker">
      <button type="button" data-testid="mock-reveal-roll" onClick={onReveal}>Reveal</button>
    </div>
  ),
}));

jest.mock('@/components/dice3d/DiceDyePicker3D', () => ({
  __esModule: true,
  default: ({ selectedId, onSelect, onConfirm }) => {
    const dyes = require('@/components/dice3d/diceDyes').DICE_DYES;
    return (
      <div data-testid="mock-dye-picker-3d">
        <button type="button" data-testid="dice-dye-confirm" onClick={onConfirm}>Choose</button>
        {dyes.map((dye) => (
          <button
            key={dye.id}
            type="button"
            data-testid={`dice-dye-${dye.id}`}
            aria-label={dye.name}
            aria-pressed={selectedId === dye.id}
            onClick={() => onSelect(dye.id)}
          >20</button>
        ))}
      </div>
    );
  },
}));
jest.mock('@/components/dice3d/DiceTypePreview3D', () => ({ __esModule: true, default: () => <div data-testid="mock-die-preview" /> }));

jest.mock('@/lib/liveDisplayBus', () => ({
  __esModule: true,
  loadDisplayState: jest.fn(() => null),
  subscribeDisplayState: jest.fn(() => () => {}),
  subscribeRemoteDisplayState: jest.fn(() => () => {}),
}));

async function openPanel() {
  const view = render(
    <MemoryRouter initialEntries={['/']}>
      <FloatingDiceRoller />
    </MemoryRouter>
  );
  fireEvent.click(screen.getByTestId('dice-roller-toggle'));
  // React.lazy resolves on a separate turn. Await the real picker so the
  // Suspense transition is part of the test's act boundary, even on a busy
  // parallel CI worker.
  await screen.findByTestId('mock-dye-picker-3d', {}, { timeout: 5000 });
  return view;
}

jest.mock('@/components/dice3d/loadTowerThumbnails', () => ({ loadTowerThumbnails: () => Promise.resolve({}) }));

describe('choosing a dice tower from the roller', () => {
  beforeEach(() => window.localStorage.clear());

  test('the roller shows tray or tower and lets you pick a tower design', async () => {
    await openPanel();
    expect(screen.getByTestId('roller-rig-label')).toHaveTextContent('Dice tray');
    expect(screen.queryByTestId('roller-rig-sheet')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('roller-rig-choice'));
    expect(screen.getByTestId('roller-rig-choice')).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByTestId('dice-style-tower'));
    expect(loadDiceStyle()).toBe('tower');
    expect(screen.getByTestId('roller-rig-label')).toHaveTextContent(/^Tower · /);
    fireEvent.click(screen.getByTestId('tower-skin-surprise'));
    expect(loadTowerSkinId()).toBe('surprise');
    expect(screen.getByTestId('roller-rig-label')).toHaveTextContent('Tower · Surprise me');
    fireEvent.click(screen.getByTestId('roller-rig-done'));
    expect(screen.queryByTestId('roller-rig-sheet')).not.toBeInTheDocument();
  });
});
