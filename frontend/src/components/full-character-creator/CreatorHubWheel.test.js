import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { BookOpen, Shield, Sparkles } from 'lucide-react';

import CreatorHubWheel, { wedgePath } from './CreatorHubWheel';

const items = (states) => [
  { id: 'setup', label: 'Name', icon: Sparkles, summary: 'Pip', state: states[0] },
  { id: 'species', label: 'Race', icon: Shield, summary: 'Elf', state: states[1] },
  { id: 'background', label: 'Background', icon: BookOpen, summary: 'Sage', state: states[2] },
];

test('every part is a wedge button that says its state, and opens its page', () => {
  const onOpen = jest.fn();
  render(<CreatorHubWheel items={items(['done', 'todo', 'default'])} onOpen={onOpen} ready={false} />);
  expect(screen.getByRole('button', { name: 'Name: Pip, done' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Race: Elf, to do' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Background: Sage, ready to check' })).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('creator-hub-species'));
  expect(onOpen).toHaveBeenLastCalledWith('species');
  fireEvent.keyDown(screen.getByTestId('creator-hub-background'), { key: 'Enter' });
  expect(onOpen).toHaveBeenLastCalledWith('background');
});

test('only parts the player has finished count as done; the centre opens the next part to do', () => {
  const onOpen = jest.fn();
  const onComplete = jest.fn();
  render(<CreatorHubWheel items={items(['done', 'default', 'todo'])} onOpen={onOpen} onComplete={onComplete} ready={false} />);
  expect(screen.getByRole('status')).toHaveTextContent('1 of 3 parts done.');
  fireEvent.click(screen.getByTestId('creator-hub-centre'));
  expect(onOpen).toHaveBeenCalledWith('background');
  expect(onComplete).not.toHaveBeenCalled();
});

test('when the wheel is complete the centre creates the character', () => {
  const onComplete = jest.fn();
  render(<CreatorHubWheel items={items(['done', 'done', 'done'])} onOpen={jest.fn()} onComplete={onComplete} ready name="Pip" />);
  const centre = screen.getByRole('button', { name: 'Create character' });
  fireEvent.click(centre);
  expect(onComplete).toHaveBeenCalledTimes(1);
});

test('while the completion animation runs, wedges and centre ignore presses', () => {
  const onOpen = jest.fn();
  const onComplete = jest.fn();
  render(<CreatorHubWheel items={items(['done', 'done', 'done'])} onOpen={onOpen} onComplete={onComplete} ready phase="spinning" />);
  fireEvent.click(screen.getByTestId('creator-hub-setup'));
  fireEvent.click(screen.getByTestId('creator-hub-centre'));
  expect(onOpen).not.toHaveBeenCalled();
  expect(onComplete).not.toHaveBeenCalled();
  expect(screen.getByTestId('creator-hub')).toHaveClass('is-spinning');
});

test('wedge paths are closed ring segments', () => {
  expect(wedgePath(0, 7)).toMatch(/^M [-\d.]+ [-\d.]+ A 98 98 0 0 1 .* A 52 52 0 0 0 .* Z$/);
});
