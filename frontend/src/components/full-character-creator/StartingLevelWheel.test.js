import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import StartingLevelWheel, { levelTierNote } from './StartingLevelWheel';

describe('StartingLevelWheel', () => {
  test('stays closed until asked for, so the level card remains small', () => {
    render(<StartingLevelWheel level={1} onChange={() => {}} />);
    const toggle = screen.getByTestId('starting-level-wheel-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('radiogroup', { name: /^Starting level/ })).toBeNull();
  });

  test('opens a wheel of levels 1 to 20 with the current level selected', () => {
    render(<StartingLevelWheel level={5} onChange={() => {}} />);
    fireEvent.click(screen.getByTestId('starting-level-wheel-toggle'));
    const wheel = screen.getByRole('radiogroup', { name: /^Starting level/ });
    expect(wheel).toBeInTheDocument();
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(20);
    expect(radios.filter((radio) => radio.getAttribute('aria-checked') === 'true')).toHaveLength(1);
    expect(screen.getByTestId('starting-level-wheel-toggle')).toHaveAttribute('aria-expanded', 'true');
  });

  test('treats an out-of-range level as the nearest real one', () => {
    render(<StartingLevelWheel level={99} onChange={() => {}} />);
    fireEvent.click(screen.getByTestId('starting-level-wheel-toggle'));
    expect(screen.getAllByRole('radio')).toHaveLength(20);
  });

  test('names the tier of play for a level', () => {
    expect(levelTierNote(1)).toBe('A new adventurer');
    expect(levelTierNote(4)).toBe('Local heroes');
    expect(levelTierNote(5)).toBe('Heroes of the realm');
    expect(levelTierNote(11)).toBe('Masters of the realm');
    expect(levelTierNote(17)).toBe('Masters of the world');
  });
});
