import React, { useRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import useDialDrag from './useDialDrag';

// jsdom has no PointerEvent; React reads pointerId and client coordinates.
class TestPointerEvent extends MouseEvent {
  constructor(type, init = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
  }
}
beforeAll(() => { window.PointerEvent = TestPointerEvent; });

function Dial({ onTurn, onSettle, onTap }) {
  const svgRef = useRef(null);
  const rotationRef = useRef(0);
  const turnTo = (next) => { rotationRef.current = next; };
  const { handlers } = useDialDrag({
    svgRef, rotationRef, turnTo, step: 30,
    targetAttribute: 'data-sector', ignoreSelector: '[data-centre]',
    onTurn, onSettle, onTap,
  });
  return (
    <svg ref={svgRef} data-testid="dial" {...handlers}>
      <path data-sector="2" data-testid="wedge" />
      <circle data-centre data-testid="centre" />
    </svg>
  );
}

const setup = () => {
  const calls = { onTurn: jest.fn(), onSettle: jest.fn(), onTap: jest.fn() };
  render(<Dial {...calls} />);
  return calls;
};

test('a press and release without turning is a tap on the wedge', () => {
  const calls = setup();
  fireEvent.pointerDown(screen.getByTestId('wedge'), { pointerId: 1, button: 0, clientX: 0, clientY: -100 });
  fireEvent.pointerUp(screen.getByTestId('wedge'), { pointerId: 1, clientX: 0, clientY: -100 });
  expect(calls.onTap).toHaveBeenCalledWith('2');
  expect(calls.onSettle).not.toHaveBeenCalled();
});

test('dragging turns the dial and settles on a step', () => {
  const calls = setup();
  const wedge = screen.getByTestId('wedge');
  fireEvent.pointerDown(wedge, { pointerId: 1, button: 0, clientX: 0, clientY: -100 });
  fireEvent.pointerMove(wedge, { pointerId: 1, clientX: 100, clientY: 0 });
  fireEvent.pointerUp(wedge, { pointerId: 1, clientX: 100, clientY: 0 });
  expect(calls.onTurn).toHaveBeenCalled();
  expect(calls.onTap).not.toHaveBeenCalled();
  const [settled] = calls.onSettle.mock.calls[0];
  expect(Math.abs(settled % 30)).toBe(0);
});

test('a press on the centre or off the wedges does nothing', () => {
  const calls = setup();
  fireEvent.pointerDown(screen.getByTestId('centre'), { pointerId: 1, button: 0 });
  fireEvent.pointerUp(screen.getByTestId('centre'), { pointerId: 1 });
  fireEvent.pointerDown(screen.getByTestId('dial'), { pointerId: 2, button: 0 });
  fireEvent.pointerUp(screen.getByTestId('dial'), { pointerId: 2 });
  expect(calls.onTap).not.toHaveBeenCalled();
  expect(calls.onSettle).not.toHaveBeenCalled();
});
