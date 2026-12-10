import React, { useState } from 'react';
import { FileDown } from 'lucide-react';
import { toast } from 'sonner';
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
      onClose();
    } catch (error) {
      console.error('PDF export failed', error);
      toast.error(error?.message || 'The sheet could not be exported.');
    } finally {
      setBusy('');
    }
  };

  return (
    <div
      className="hex-pdf-export__overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Export character sheet PDF"
      onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }}
    >
      <div className="hex-pdf-export" data-testid="hex-pdf-export">
        <h2>Export PDF</h2>
        <p className="hex-pdf-export__hint">An eight-page A4 character sheet in the Keeper style.</p>
        {EXPORT_KINDS.map((kind) => (
          <button
            key={kind.id}
            type="button"
            className="hex-pdf-export__choice"
            onClick={() => run(kind.id)}
            disabled={Boolean(busy)}
            data-testid={`hex-pdf-export-${kind.id}`}
            autoFocus={kind.id === 'filled'}
          >
            <FileDown size={18} aria-hidden="true" />
            <span>
              <strong>{busy === kind.id ? 'Preparing…' : kind.label}</strong>
              <small>{kind.detail}</small>
            </span>
          </button>
        ))}
        <button type="button" className="hex-pdf-export__close" onClick={onClose} disabled={Boolean(busy)}>
          Close
        </button>
      </div>
    </div>
  );
}
