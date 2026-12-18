/** @jest-environment node */
import { readFileSync, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import * as pdfLib from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { exportCharacterSheetPdf } from './characterPdfExport';

const getTemplate = async url => new Uint8Array(readFileSync(join(__dirname, '../../public', url)));

// Exercise the shipped PDFs and embedded Inter, not mocked form fields.
test.each(['2014', '2024'].flatMap(edition => ['filled', 'printable', 'blank'].map(kind => [edition, kind])))(
  'real %s %s PDF retains editable fields and the correct play state', async (edition, kind) => {
  const character = {
    name: 'Mira Fenwalker', rules_edition: edition, character_class: 'Fighter', level: 3,
    strength: 16, dexterity: 14, constitution: 14, intelligence: 10, wisdom: 12, charisma: 8,
    max_hp: 28, current_hit_points: 17, temp_hp: 3,
    inventory: Array.from({ length: 20 }, (_, index) => ({
      name: `Practice item ${index + 1}`, quantity: index + 1, weight: 2, notes: 'Synthetic export fixture',
    })),
    backstory: 'A traveller who keeps careful notes. '.repeat(50),
    gm_notes: 'PRIVATE_SENTINEL',
  };
    let bytes;
    await exportCharacterSheetPdf(character, kind, { pdfLib, fontkit, getTemplate, download: result => { bytes = result; } });
    const document = await pdfLib.PDFDocument.load(bytes);
    const form = document.getForm();
    expect(form.getFields()).toHaveLength(504);
    expect(form.getTextField('identity.name').getText() || '').toBe(kind === 'blank' ? '' : character.name);
    expect(form.getTextField('combat.current_hp').getText() || '').toBe(kind === 'filled' ? '17' : '');
    expect(document.getPageCount()).toBeGreaterThanOrEqual(kind === 'blank' ? 8 : 9);
    for (const page of document.getPages()) {
      // The source PDFs round A4 to whole points; continuation pages do not.
      expect(Math.abs(page.getSize().width - 595.28)).toBeLessThan(1);
      expect(Math.abs(page.getSize().height - 841.89)).toBeLessThan(1);
    }
    // Prove the populated file can be edited and saved again.
    form.getTextField('identity.name').setText('Edited test name');
    const reopened = await pdfLib.PDFDocument.load(await document.save());
    expect(reopened.getForm().getTextField('identity.name').getText()).toBe('Edited test name');
    if (process.env.PDF_REVIEW_DIR) {
      mkdirSync(process.env.PDF_REVIEW_DIR, { recursive: true });
      writeFileSync(join(process.env.PDF_REVIEW_DIR, `${edition}-${kind}.pdf`), bytes);
    }
}, 60000);
