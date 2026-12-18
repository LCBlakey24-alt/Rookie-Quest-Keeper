import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { DICE_DYES } from '@/components/dice3d/diceDyes';
import { preloadDiceTray3D } from '@/components/dice3d/loadDiceTray3D';
import FloatingDiceRoller from './FloatingDiceRoller';
import { requestDiceOpen } from '@/lib/diceOpenRequest';

let mockMountSerial = 0;

jest.mock('@/components/DiceRollFlicker', () => ({
  __esModule: true,
  default: ({ rollId, dyeId, onReveal, shape, anchorSelector }) => {
    const React = require('react');
    const [mount] = React.useState(() => ++mockMountSerial);
    return React.createElement(
      'div',
      {
        'data-testid': 'roll-presentation',
        'data-roll-id': rollId,
        'data-dye-id': dyeId,
        'data-mount': mount,
        'data-shape': shape,
        'data-anchor': anchorSelector,
      },
      React.createElement('button', { type: 'button', 'data-testid': 'mock-reveal-roll', onClick: onReveal }, 'Reveal'),
    );
  },
}));
jest.mock('@/components/dice3d/DiceDyePicker3D', () => ({
  __esModule: true,
  default: ({ selectedId, onSelect, onConfirm }) => {
    const React = require('react');
    const dyes = require('@/components/dice3d/diceDyes').DICE_DYES;
    return React.createElement('div', { 'data-testid': 'mock-dye-picker-3d' }, [
      React.createElement('button', { key: 'confirm', type: 'button', 'data-testid': 'dice-dye-confirm', onClick: onConfirm }, 'Choose'),
      ...dyes.map(dye => React.createElement(
      'button',
      {
        key: dye.id,
        type: 'button',
        'data-testid': `dice-dye-${dye.id}`,
        'data-rq-colour-swatch': 'true',
        'aria-pressed': selectedId === dye.id,
        style: { '--swatch-body': dye.body, '--swatch-ink': dye.ink },
        onClick: () => onSelect(dye.id),
      },
      dye.name,
      )),
    ]);
  },
}));
jest.mock('@/components/dice3d/DiceTypePreview3D', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/dice3d/loadDiceTray3D', () => ({
  __esModule: true,
  preloadDiceTray3D: jest.fn(() => Promise.resolve(null)),
}));

// Force identical numerical results: two identical 12s must still be two
// independent physical throws, and neither may be re-rolled by the renderer.
jest.mock('@/data/diceRoller', () => ({
  __esModule: true,
  rollDiceNotation: () => ({
    valid: true,
    rolls: [{ sides: 20, result: 12 }],
    total: 12,
    modifier: 0,
  }),
  parseDiceNotation: () => ({ valid: false, terms: [] }),
  getAnimationTarget: () => 12,
}));
jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: { get: () => new Promise(() => {}) },
}));
jest.mock('sonner', () => {
  const toast = () => {};
  toast.error = () => {};
  return { __esModule: true, toast };
});
jest.mock('@/lib/liveDisplayBus', () => ({
  __esModule: true,
  loadDisplayState: () => null,
  subscribeDisplayState: () => () => {},
  subscribeRemoteDisplayState: () => () => {},
}));

async function openRoller(confirmStyle = true) {
  render(<MemoryRouter initialEntries={['/']}><FloatingDiceRoller /></MemoryRouter>);
  fireEvent.click(screen.getByTestId('dice-roller-toggle'));
  await screen.findByTestId('mock-dye-picker-3d');
  if (confirmStyle) fireEvent.click(screen.getByTestId('dice-dye-confirm'));
}

test('GM Live Play keeps the shared chooser available without a floating badge covering its tool rail', async () => {
  render(<MemoryRouter initialEntries={['/gm-screen/test-campaign']}><FloatingDiceRoller /></MemoryRouter>);
  expect(screen.queryByTestId('dice-roller-toggle')).not.toBeInTheDocument();
  fireEvent(window, new Event('rq-dice-open'));
  expect(await screen.findByTestId('mock-dye-picker-3d')).toBeInTheDocument();
  expect(screen.getByRole('dialog', { name: 'Dice wheel' })).toBeVisible();
});

describe('fresh physical dice presentation', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockMountSerial = 0;
    preloadDiceTray3D.mockClear();
  });

  test('replays the visual component even when successive results match', async () => {
    await openRoller();
    fireEvent.click(screen.getByTestId('roll-d20-btn'));
    const first = screen.getByTestId('roll-presentation');
    const firstRollId = first.getAttribute('data-roll-id');
    const firstMount = first.getAttribute('data-mount');
    fireEvent.click(screen.getByTestId('mock-reveal-roll'));

    fireEvent.click(screen.getByTestId('roll-d20-btn'));
    const second = screen.getByTestId('roll-presentation');
    expect(second.getAttribute('data-roll-id')).not.toBe(firstRollId);
    expect(second.getAttribute('data-mount')).not.toBe(firstMount);
    fireEvent.click(screen.getByTestId('mock-reveal-roll'));
    expect(screen.getAllByTestId('roll-result')).toHaveLength(2);
  });

  test('captures the chosen dye for each roll, not the picker default', async () => {
    await openRoller(false);
    const moss = DICE_DYES.find(dye => dye.id === 'moss');
    const swatch = screen.getByTestId('dice-dye-moss');
    expect(swatch).toHaveAttribute('data-rq-colour-swatch', 'true');
    expect(swatch.style.getPropertyValue('--swatch-body')).toBe(moss.body);

    fireEvent.click(swatch);
    fireEvent.click(screen.getByTestId('dice-dye-confirm'));
    fireEvent.click(screen.getByTestId('roll-d20-btn'));
    expect(screen.getByTestId('roll-presentation')).toHaveAttribute('data-dye-id', 'moss');

    fireEvent.click(screen.getByRole('button', { name: 'Change style' }));
    fireEvent.click(screen.getByTestId('dice-dye-amber'));
    // The last throw's palette is a snapshot and must not change mid-flight.
    expect(screen.getByTestId('roll-presentation')).toHaveAttribute('data-dye-id', 'moss');
    fireEvent.click(screen.getByTestId('dice-dye-confirm'));
    fireEvent.click(screen.getByTestId('roll-d20-btn'));
    expect(screen.getByTestId('roll-presentation')).toHaveAttribute('data-dye-id', 'amber');
  });


  test('Home centre opens a wheel in place without creating a boxed dice panel', async () => {
    render(<MemoryRouter initialEntries={['/home']}><FloatingDiceRoller /></MemoryRouter>);
    fireEvent(window, new Event('rq-dice-open'));
    await screen.findByTestId('mock-dye-picker-3d');
    const overlay = screen.getByTestId('dice-wheel-overlay');
    const chooser = screen.getByTestId('dice-roller-panel');
    expect(overlay.parentElement).toBe(document.body);
    expect(chooser).toHaveClass('rq-floating-dice__panel--wheel');
    expect(chooser).toHaveAttribute('aria-label', 'Dice wheel');
    fireEvent.click(screen.getByTestId('dice-dye-confirm'));
    expect(screen.getByTestId('global-dice-wheel').querySelectorAll('.guild-wheel__inner-mode')).toHaveLength(3);
    fireEvent.click(screen.getByTestId('roll-d20-btn'));
    expect(screen.getByTestId('roll-presentation')).toHaveAttribute('data-shape', 'hex');
    expect(screen.getByTestId('roll-presentation')).toHaveAttribute('data-anchor', '.rq-dice-wheel-overlay .guild-wheel__svg');
    fireEvent.click(screen.getByTestId('dice-roller-close'));
    expect(screen.queryByTestId('dice-wheel-overlay')).not.toBeInTheDocument();
  });

  test('a Home D20 tap before lazy roller mount opens the dice picker exactly once', async () => {
    // The wheel chunk isn't mounted yet. An ordinary browser event would be
    // lost and Home's centre would appear broken on slow phones.
    requestDiceOpen();
    const view = render(<MemoryRouter initialEntries={['/home']}><FloatingDiceRoller /></MemoryRouter>);
    await screen.findByTestId('mock-dye-picker-3d');
    expect(screen.getAllByTestId('dice-wheel-overlay')).toHaveLength(1);
    view.unmount();
    // The request is consumed, not replayed after navigating back to Home.
    render(<MemoryRouter initialEntries={['/home']}><FloatingDiceRoller /></MemoryRouter>);
    expect(screen.queryByTestId('dice-wheel-overlay')).not.toBeInTheDocument();
  });

  test('does not start a second 3D renderer during material selection', async () => {
    render(<MemoryRouter initialEntries={['/home']}><FloatingDiceRoller /></MemoryRouter>);
    fireEvent(window, new Event('rq-dice-open'));
    await screen.findByTestId('mock-dye-picker-3d');
    expect(preloadDiceTray3D).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('dice-dye-confirm'));
    expect(screen.getByTestId('global-dice-wheel')).toBeInTheDocument();
    expect(preloadDiceTray3D).toHaveBeenCalledTimes(1);
  });

  test('the rail can prewarm on hover without also loading a second scene on opening', async () => {
    render(<MemoryRouter initialEntries={['/home']}><FloatingDiceRoller /></MemoryRouter>);
    const toggle = screen.getByTestId('dice-roller-toggle');
    fireEvent.pointerEnter(toggle);
    expect(preloadDiceTray3D).toHaveBeenCalledTimes(1);
    fireEvent.click(toggle);
    await screen.findByTestId('mock-dye-picker-3d');
    expect(preloadDiceTray3D).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('dice-dye-confirm'));
    expect(preloadDiceTray3D).toHaveBeenCalledTimes(2);
  });
});
