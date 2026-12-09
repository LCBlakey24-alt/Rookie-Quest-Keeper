/**
 * Live character PDF export: fills the editable V8 Slate and Ember templates
 * (8 A4 pages, 504 AcroForm fields, same field contract as archived V7).
 *
 * The caller must already be looking at an authorised character record; this
 * module performs no character or campaign reads of its own. Values that do
 * not fit their printed box are never silently dropped: they are written out
 * on appended continuation pages instead.
 */
import { mod } from '@/components/clean-sheet/cleanSheetUtils';
import { gatherEquippedWeapons } from '@/components/clean-sheet/cleanCombatTabUtils';
import { proficiencyBonusFor } from '@/components/hex-sheet/hexSheetModel';
import { mapFullCharacterPdfFields } from '@/data/characterPdfExtendedMapper';
import { writeEditableCharacterPdf } from '@/data/characterPdfFormWriter';

const A4 = [595.28, 841.89];

/** The three exports the sheet offers. */
export const EXPORT_KINDS = [
  { id: 'filled', label: 'Filled PDF', detail: 'Colour sheet with everything filled in. Edit it on a tablet or computer.' },
  { id: 'printable', label: 'Printable sheet', detail: 'Black and white, with HP and other play boxes left blank to write on.' },
  { id: 'blank', label: 'Blank sheet', detail: 'An empty black and white sheet.' },
];

/**
 * Play-state boxes a printed sheet should leave blank for pencil:
 * anything that changes during a session rather than between sessions.
 */
const VOLATILE_PATTERNS = [
  /^combat\.current_hp$/, /^combat\.temp_hp$/,
  /^combat\.hit_dice\.remaining$/,
  /^combat\.death_saves\./, /^combat\.exhaustion\./,
  /^combat\.inspiration$/, /^combat\.conditions$/,
  /^combat\.concentration_summary$/,
  /^magic\.slots\.\d+\.spent$/,
  /^magic\.pact\.remaining$/, /^magic\.concentration\.current$/,
  /^resources\.\d+\.current$/, /^actions\.resources\.\d+\.remaining$/,
];
export function stripVolatileValues(values) {
  const kept = {};
  for (const [key, value] of Object.entries(values)) {
    if (!VOLATILE_PATTERNS.some((pattern) => pattern.test(key))) kept[key] = value;
  }
  return kept;
}

/**
 * The sheet's form font covers Latin-1 only, and the writer rightly refuses
 * anything outside it. Typographic punctuation the app itself inserts
 * (bullets, dashes, curly quotes) has exact ASCII equivalents, so swap those
 * rather than fail; genuinely non-Latin text still gets the writer's error.
 */
const PUNCTUATION = [
  [/[•·∙]/g, '-'], [/[‐‑–—−]/g, '-'],
  [/[‘’′]/g, "'"], [/[“”″]/g, '"'],
  [/…/g, '...'], [/[×]/g, 'x'], [/[   ]/g, ' '],
];
export function normalizePunctuation(values) {
  const out = {};
  for (const [key, value] of Object.entries(values)) {
    out[key] = typeof value === 'string'
      ? PUNCTUATION.reduce((text, [pattern, plain]) => text.replace(pattern, plain), value)
      : value;
  }
  return out;
}

export function templatePathFor(edition, kind) {
  const ed = edition === '2024' ? '2024' : '2014';
  const style = kind === 'filled' ? 'Colour' : 'BW';
  return `${process.env.PUBLIC_URL || ''}/pdf-templates/RQK_Character_Sheet_V8_${ed}_${style}_Editable.pdf`;
}

export function exportFileName(character, edition, kind) {
  const name = String(character?.name || '').replace(/[^\w \-']/g, '').replace(/\s+/g, ' ').trim() || 'Character';
  const suffix = kind === 'blank' ? 'blank' : kind === 'printable' ? 'print' : 'sheet';
  return `${name} - Keeper ${suffix} ${edition}.pdf`;
}

/** Builds the validated attack profiles the mappers require. */
export function attackProfilesFor(character) {
  try {
    const strength = mod(character?.strength);
    const dexterity = mod(character?.dexterity);
    return gatherEquippedWeapons(
      character, strength, dexterity, Math.max(strength, dexterity), proficiencyBonusFor(character),
    );
  } catch {
    return [];
  }
}

const toLatin1 = (text) => String(text).replace(/[^ -ÿ]/g, '?').replace(/\s+/g, ' ').trim();
const describeValue = (value) => {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value);
  if (Array.isArray(value)) return value.map(describeValue).filter(Boolean).join('; ');
  const name = value.name || value.title || value.item_name || value.label || '';
  const rest = Object.entries(value)
    .filter(([key, entry]) => entry !== null && entry !== undefined && entry !== ''
      && typeof entry !== 'object' && !['name', 'title', 'item_name', 'label'].includes(key))
    .slice(0, 4)
    .map(([key, entry]) => `${key.replace(/_/g, ' ')} ${entry}`);
  return [String(name), rest.join(', ')].filter(Boolean).join(' - ') || '(complex entry)';
};

function wrapLine(text, width) {
  const words = toLatin1(text).split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > width && line) { lines.push(line); line = word; } else { line = next; }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Appends continuation pages listing every mapped value that did not fit a
 * printed box, so no character data is silently lost from the export.
 */
export async function appendContinuationPages(pdfLib, bytes, overflow, warnings) {
  if (!overflow.length && !warnings.length) return bytes;
  const doc = await pdfLib.PDFDocument.load(bytes);
  const font = await doc.embedFont(pdfLib.StandardFonts.Helvetica);
  const bold = await doc.embedFont(pdfLib.StandardFonts.HelveticaBold);
  const margin = 48;
  const size = 9.5;
  const leading = 13;
  let page = doc.addPage(A4);
  let y = A4[1] - margin;
  const ensureRoom = (needed) => {
    if (y - needed < margin) { page = doc.addPage(A4); y = A4[1] - margin; }
  };
  const draw = (text, useBold = false, indent = 0) => {
    for (const line of wrapLine(text, 100 - indent / 4)) {
      ensureRoom(leading);
      page.drawText(line, { x: margin + indent, y, size, font: useBold ? bold : font });
      y -= leading;
    }
  };
  draw('Continuation - entries that did not fit their boxes on the sheet', true);
  y -= leading / 2;
  for (const record of overflow) {
    ensureRoom(leading * 2);
    draw(String(record.field), true);
    draw(describeValue(record.value), false, 12);
    y -= leading / 2;
  }
  if (warnings.length) {
    ensureRoom(leading * 2);
    draw('Notes', true);
    for (const warning of warnings) draw(String(warning), false, 12);
  }
  return doc.save();
}

async function fetchTemplate(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('The sheet template could not be downloaded.');
  return new Uint8Array(await response.arrayBuffer());
}

function downloadBytes(bytes, fileName) {
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/**
 * Export one character as a PDF and hand it to the browser as a download.
 *
 * @param {object} character already-authorised character record.
 * @param {string} kind 'filled' | 'printable' | 'blank'.
 * @param {object} [deps] test injection: { pdfLib, getTemplate, download }.
 */
export async function exportCharacterSheetPdf(character, kind, deps = {}) {
  const getTemplate = deps.getTemplate || fetchTemplate;
  const download = deps.download || downloadBytes;

  const mapping = mapFullCharacterPdfFields(character, {
    attacks: attackProfilesFor(character),
  });
  const edition = mapping.edition;
  const templateBytes = await getTemplate(templatePathFor(edition, kind));
  if (kind === 'blank') {
    download(templateBytes, exportFileName(character, edition, kind));
    return { edition, overflowCount: 0 };
  }

  const pdfLib = deps.pdfLib || await import('pdf-lib');
  const values = normalizePunctuation(
    kind === 'printable' ? stripVolatileValues(mapping.values) : mapping.values,
  );
  // Overflowing values are not written into fields; they go to appended
  // continuation pages below, so the writer receives an export-ready mapping.
  const written = await writeEditableCharacterPdf(templateBytes, {
    edition, values, overflow: [], warnings: mapping.warnings, exportReady: true,
  }, { pdfLib, expectedEdition: edition });
  const finished = await appendContinuationPages(pdfLib, written, mapping.overflow, mapping.warnings);
  download(finished, exportFileName(character, edition, kind));
  return { edition, overflowCount: mapping.overflow.length };
}
