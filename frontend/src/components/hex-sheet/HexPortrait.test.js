import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import HexPortrait from './HexPortrait';

test('a replacement portrait displays after a previous image failed', () => {
  const { container, rerender } = render(<HexPortrait url="/missing.jpg" name="River Vale" />);
  fireEvent.error(container.querySelector('img'));
  expect(screen.getByText('RV')).toBeInTheDocument();
  rerender(<HexPortrait url="/new.jpg" name="River Vale" />);
  expect(container.querySelector('img')).toHaveAttribute('src', '/new.jpg');
  expect(screen.queryByText('RV')).toBeNull();
});
