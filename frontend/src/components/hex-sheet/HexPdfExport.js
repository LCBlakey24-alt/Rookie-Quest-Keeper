import React, { useRef, useState } from 'react';
import { FileDown } from 'lucide-react';
import { toast } from 'sonner';
import * as Dialog from '@radix-ui/react-dialog';
// Its stylesheet is imported once in App.js: this dialog is used by both the
// hex and classic sheet chunks, and a per-chunk import gives the CSS
// extractor two conflicting orders.
import { EXPORT_KINDS, exportCharacterSheetPdf } from '@/utils/characterPdfExport';

/**
 * The Export PDF dialog on the character sheet: a filled, editable colour
 * sheet; a printable black-and-white sheet with play boxes left blank; or a
 * blank sheet. Values that do not fit their boxes are appended on
 * continuation pages rather than dropped.
 */
export default function HexPdfExport({ character, onClose }) {
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState(true);
  const returnFocus = useRef(document.activeElement);

  const run = async (kind) => {
    if (busy) return;
    setBusy(kind);
    try {
      const result = await exportCharacterSheetPdf(character, kind);
      if (result.overflowCount > 0) {
        toast.success('Sheet exported. Some long entries are on continuation pages at the back.');
      } else {
        toast.success('Sheet exported.');
      }
      setOpen(false);
    } catch (error) {
      console.error('PDF export failed', error);
      toast.error(error?.message || 'The sheet could not be exported.');
    } finally {
      setBusy('');
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
      <Dialog.Portal>
      <Dialog.Overlay className="hex-pdf-export__overlay">
      <Dialog.Content className="hex-pdf-export" data-testid="hex-pdf-export"
        aria-modal="true" aria-busy={Boolean(busy)}
        onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}
        onPointerDownOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (returnFocus.current?.isConnected) returnFocus.current.focus();
          // Let the focus trap finish before the parent restores its menu
          // trigger (the Export menu item itself may no longer exist).
          onClose();
        }}
      >
        <Dialog.Title>Export PDF</Dialog.Title>
        <Dialog.Description className="hex-pdf-export__hint">An eight-page A4 character sheet in the Keeper style, with space for notes. PDF edits do not update your saved Keeper character.</Dialog.Description>
        {EXPORT_KINDS.map((kind) => (
          <button
            key={kind.id}
            type="button"
            className="hex-pdf-export__choice"
            onClick={() => run(kind.id)}
            disabled={Boolean(busy)}
            data-testid={`hex-pdf-export-${kind.id}`}
          >
            <FileDown size={18} aria-hidden="true" />
            <span>
              <strong>{busy === kind.id ? 'Preparing…' : kind.label}</strong>
              <small>{kind.detail}</small>
            </span>
          </button>
        ))}
        <button type="button" className="hex-pdf-export__close" onClick={() => setOpen(false)} disabled={Boolean(busy)}>
          Close
        </button>
      </Dialog.Content>
      </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
