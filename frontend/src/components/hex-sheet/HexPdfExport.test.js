import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import HexPdfExport from './HexPdfExport';
import { exportCharacterSheetPdf } from '@/utils/characterPdfExport';
import { toast } from 'sonner';

jest.mock('@/utils/characterPdfExport', () => ({
  ...jest.requireActual('@/utils/characterPdfExport'), exportCharacterSheetPdf: jest.fn(),
}));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
afterEach(() => jest.clearAllMocks());

test('dialog keeps keyboard focus inside and Escape closes when idle', async () => {
  const onClose = jest.fn();
  render(<><button>Outside</button><HexPdfExport character={{}} onClose={onClose} /></>);
  expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');
  screen.getByText('Outside').focus();
  expect(screen.getByRole('dialog')).toContainElement(document.activeElement);
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
});

test('busy export cannot dismiss or claim success before the download completes', async () => {
  let finish;
  exportCharacterSheetPdf.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const onClose = jest.fn();
  render(<HexPdfExport character={{}} onClose={onClose} />);
  fireEvent.click(screen.getByTestId('hex-pdf-export-filled'));
  expect(screen.getByRole('dialog')).toHaveAttribute('aria-busy', 'true');
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  expect(onClose).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
  await act(async () => finish({ overflowCount: 1 }));
  expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('continuation'));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
});
