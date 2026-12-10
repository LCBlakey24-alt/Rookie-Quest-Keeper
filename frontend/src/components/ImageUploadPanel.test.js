import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import ImageUploadPanel from './ImageUploadPanel';

test('invalid and oversized selections keep the current image and explain how to retry', () => {
  const onSelectImage = jest.fn();
  const { container } = render(<ImageUploadPanel selectedImage="/kept.png" onSelectImage={onSelectImage} />);
  const input = container.querySelector('input');
  const choose = file => fireEvent.change(input, { target: { files: [file] } });
  choose(new File(['text'], 'notes.txt', { type: 'text/plain' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Choose an image file');
  choose(new File([new Uint8Array(4 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' }));
  expect(screen.getByRole('alert')).toHaveTextContent('up to 4 MB');
  expect(screen.getByRole('img')).toHaveAttribute('src', '/kept.png');
  expect(onSelectImage).not.toHaveBeenCalled();
});

test('a late decode from an earlier choice cannot replace newer artwork', () => {
  const readers = [];
  const images = [];
  const readerSpy = jest.spyOn(window, 'FileReader').mockImplementation(() => {
    const reader = { readAsDataURL: jest.fn(), result: 'data:image/png;base64,' + readers.length };
    readers.push(reader);
    return reader;
  });
  const imageSpy = jest.spyOn(window, 'Image').mockImplementation(() => {
    const image = {};
    images.push(image);
    return image;
  });
  try {
    const select = jest.fn();
    const { container } = render(<ImageUploadPanel onSelectImage={select} />);
    for (const name of ['first.png', 'second.png']) {
      fireEvent.change(container.querySelector('input'), { target: { files: [new File(['fixture'], name, { type: 'image/png' })] } });
      act(() => readers[readers.length - 1].onload());
    }
    act(() => images[1].onload());
    act(() => images[0].onload());
    expect(select).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledWith(readers[1].result, { source: 'upload', name: 'second.png' });
  } finally {
    readerSpy.mockRestore();
    imageSpy.mockRestore();
  }
});
