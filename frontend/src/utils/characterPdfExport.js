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
import {
  fmt, gatherEquippedWeapons, getAttacksPerAction, getMonkBonusUnarmedAction,
  getOpportunityAttackProfile, getUnarmedStrikeProfile,
} from '@/components/clean-sheet/cleanCombatTabUtils';
import { gatherActionFeatures } from '@/components/clean-sheet/CleanCombatTab';
import { proficiencyBonusFor } from '@/components/hex-sheet/hexSheetModel';
import { mapFullCharacterPdfFields } from '@/data/characterPdfExtendedMapper';
import { writeEditableCharacterPdf } from '@/data/characterPdfFormWriter';

const A4 = [595.28, 841.89];

/** The three exports the sheet offers. */
export const EXPORT_KINDS = [
  { id: 'filled', label: 'Filled PDF', detail: 'Colour sheet with everything filled in. Edit it on a tablet or computer.' },
  { id: 'printable', label: 'Printable sheet', detail: 'Black and white, with HP and other play boxes left blank to write on.' },
  { id: 'blank', label: 'Blank sheet', detail: 'Empty black and white fields. Print it or fill it in on a tablet or computer.' },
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

/** The sheet's own typeface (OFL, licence alongside the file). */
export const FONT_PATH = `${process.env.PUBLIC_URL || ''}/pdf-templates/fonts/Inter-Regular.otf`;

// Chromium ignores a download attribute holding any non-ASCII character on
// blob links and saves the file as "download", so the FILENAME is
// transliterated to ASCII. The character's real name inside the PDF keeps
// its exact spelling through the embedded Inter font.
const TRANSLITERATIONS = {
  'Ł': 'L', 'ł': 'l', 'Ø': 'O', 'ø': 'o', 'Æ': 'AE', 'æ': 'ae', 'Œ': 'OE', 'œ': 'oe',
  'Þ': 'Th', 'þ': 'th', 'Ð': 'D', 'ð': 'd', 'Đ': 'D', 'đ': 'd', 'ß': 'ss', 'Ĳ': 'IJ', 'ĳ': 'ij',
};
export function exportFileName(character, edition, kind) {
  const name = String(character?.name || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[ŁłØøÆæŒœÞþÐðĐđßĲĳ]/g, (letter) => TRANSLITERATIONS[letter])
    .replace(/[^A-Za-z0-9 \-']/g, '')
    .replace(/\s+/g, ' ').trim() || 'Character';
  const suffix = kind === 'blank' ? 'blank' : kind === 'printable' ? 'print' : 'sheet';
  return `${name} - Keeper ${suffix} ${edition}.pdf`;
}

/** Builds the validated attack profiles the mappers require. */
export function attackProfilesFor(character) {
  try {
    const strength = mod(character?.strength);
    const dexterity = mod(character?.dexterity);
    const best = Math.max(strength, dexterity);
    const proficiency = proficiencyBonusFor(character);
    return [
      ...gatherEquippedWeapons(character, strength, dexterity, best, proficiency),
      getUnarmedStrikeProfile(character, strength, dexterity, proficiency),
    ].filter(Boolean);
  } catch {
    return [];
  }
}

const hitLine = (profile) => [
  `${fmt(Number(profile.attackMod || 0))} to hit`, profile.damageText,
].filter(Boolean).join(', ');

/**
 * The Actions / Bonus Actions / Reactions page, from the same combat rules
 * the sheet's own combat tab uses: real attacks, the character's saved
 * features with an action type, the Monk bonus strike and the opportunity
 * attack. Nothing is invented beyond what those helpers derive.
 */
export function actionEconomyFor(character) {
  try {
    const strength = mod(character?.strength);
    const dexterity = mod(character?.dexterity);
    const best = Math.max(strength, dexterity);
    const proficiency = proficiencyBonusFor(character);
    const attacks = attackProfilesFor(character);
    const features = gatherActionFeatures(character);
    const byType = (type) => features.filter((feature) => feature.actionType === type);
    const unarmed = getUnarmedStrikeProfile(character, strength, dexterity, proficiency);
    const monkBonus = getMonkBonusUnarmedAction(character, unarmed);
    const opportunity = getOpportunityAttackProfile(character, strength, dexterity, best, proficiency);
    const attacksPerAction = getAttacksPerAction(character);
    return {
      attacks,
      actions: [
        ...attacks.map((profile) => ({
          name: `Attack: ${profile.title}`, range: profile.range, effect: hitLine(profile),
        })),
        ...byType('action'),
      ],
      bonusActions: [
        ...(monkBonus ? [{
          name: monkBonus.title,
          requirement: 'After an unarmed or monk-weapon Attack',
          effect: hitLine(monkBonus),
        }] : []),
        ...byType('bonus'),
      ],
      reactions: [
        ...(opportunity ? [{
          name: `Opportunity Attack: ${opportunity.title}`,
          trigger: 'A creature leaves your reach',
          range: opportunity.range,
          effect: hitLine(opportunity),
        }] : []),
        ...byType('reaction'),
      ],
      combatNotes: attacksPerAction > 1
        ? { extraAttacks: `The Attack action makes ${attacksPerAction} attacks.` } : undefined,
    };
  } catch {
    return { attacks: attackProfilesFor(character), actions: [], bonusActions: [], reactions: [] };
  }
}

// Overflow can contain complete saved records. Export only player-facing
// sheet details, never arbitrary metadata or private GM fields. In particular,
// spell overflow wraps the spell in { spell, cantrip }, so it needs recursion.
const CONTINUATION_FIELDS = new Set([
  'spell', 'cantrip', 'level', 'school', 'ritual', 'concentration',
  'description', 'summary', 'text', 'effect', 'details', 'notes',
  'quantity', 'qty', 'weight', 'location', 'equipped', 'attuned',
  'type', 'damage', 'damage_type', 'damageText', 'damage_text',
  'dice', 'count', 'sides', 'bonus', 'properties', 'range', 'normal', 'long',
  'attackMod', 'attack_bonus', 'requirement', 'trigger', 'usage', 'uses', 'cost',
  'casting_time', 'duration', 'components', 'material',
  'current', 'remaining', 'max', 'maximum', 'total', 'restore', 'recovery', 'refresh',
]);
const describeValue = (value) => {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value);
  if (Array.isArray(value)) return value.map(describeValue).filter(Boolean).join('; ');
  const name = value.name || value.title || value.item_name || value.label || '';
  const rest = Object.entries(value)
    .filter(([key]) => CONTINUATION_FIELDS.has(key))
    .map(([key, entry]) => [key, describeValue(entry)])
    .filter(([, entry]) => entry !== '')
    .map(([key, entry]) => (['spell', 'description', 'summary', 'text', 'effect', 'details'].includes(key)
      ? entry : `${key.replace(/_/g, ' ')}: ${entry}`));
  return [String(name), rest.join(', ')].filter(Boolean).join(' - ');
};

function breakLongWord(word, font, size, maxWidth) {
  if (font.widthOfTextAtSize(word, size) <= maxWidth) return [word];
  const pieces = [];
  let piece = '';
  for (const letter of word) {
    if (piece && font.widthOfTextAtSize(piece + letter, size) > maxWidth) { pieces.push(piece); piece = letter; } else { piece += letter; }
  }
  if (piece) pieces.push(piece);
  return pieces;
}
function wrapToWidth(text, font, size, maxWidth) {
  const words = String(text).replace(/\s+/g, ' ').trim().split(' ')
    .flatMap((word) => breakLongWord(word, font, size, maxWidth));
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > maxWidth && line) { lines.push(line); line = word; } else { line = next; }
  }
  if (line) lines.push(line);
  return lines;
}

/** 'combat.details.attacks' -> 'Combat / details / attacks'. */
export function continuationLabel(field) {
  const plain = String(field).replace(/_/g, ' ').replace(/\./g, ' / ');
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}

/**
 * Appends continuation pages listing every mapped value that did not fit a
 * printed box, so no character data is silently lost from the export. The
 * pages follow the printed sheet's look: white paper, graphite text, an
 * ember rule, Inter type and the standard footer. One full (not subset)
 * Inter face: pdf-lib's subset OTF output is refused by MuPDF-based
 * viewers, and weight contrast is done with size and colour instead.
 */
export async function appendContinuationPages(pdfLib, fontkit, bytes, overflow, warnings, fontBytes, { monochrome = false } = {}) {
  if (!overflow.length && !warnings.length) return bytes;
  const doc = await pdfLib.PDFDocument.load(bytes);
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fontBytes, { subset: false });
  const semi = font;
  const ember = monochrome ? pdfLib.rgb(0.2, 0.2, 0.2) : pdfLib.rgb(0.949, 0.6, 0.29);
  const graphite = pdfLib.rgb(0.12, 0.12, 0.12);
  const body = pdfLib.rgb(0.24, 0.24, 0.24);
  const muted = pdfLib.rgb(0.45, 0.45, 0.45);
  const hairline = pdfLib.rgb(0.85, 0.85, 0.85);
  const margin = 48;
  const width = A4[0] - margin * 2;
  const size = 9.5;
  const leading = 13.5;
  let page;
  let pageNumber = 0;
  let y = 0;
  const newPage = () => {
    pageNumber += 1;
    page = doc.addPage(A4);
    page.drawRectangle({ x: margin, y: A4[1] - 52, width, height: 3, color: ember });
    page.drawText('ROOKIE QUEST KEEPER', { x: margin, y: A4[1] - 68, size: 7, font: semi, color: muted });
    page.drawText('CONTINUATION', { x: margin, y: A4[1] - 88, size: 13, font: semi, color: graphite });
    page.drawText('Additional character-sheet details. Space below can be used for handwritten notes.', {
      x: margin, y: A4[1] - 102, size: 8.5, font, color: muted,
    });
    page.drawLine({ start: { x: margin, y: 42 }, end: { x: margin + width, y: 42 }, thickness: 0.5, color: hairline });
    page.drawText('ROOKIE QUEST KEEPER', { x: margin, y: 30, size: 7, font: semi, color: muted });
    const label = `CONTINUATION ${pageNumber}`;
    page.drawText(label, { x: margin + width - semi.widthOfTextAtSize(label, 7), y: 30, size: 7, font: semi, color: muted });
    y = A4[1] - 126;
  };
  newPage();
  const ensureRoom = (needed) => { if (y - needed < 56) newPage(); };
  const draw = (text, drawFont, drawSize, color, indent = 0) => {
    for (const line of wrapToWidth(text, drawFont, drawSize, width - indent)) {
      ensureRoom(leading);
      page.drawText(line, { x: margin + indent, y, size: drawSize, font: drawFont, color });
      y -= leading;
    }
  };
  overflow.forEach((record, index) => {
    ensureRoom(leading * 2.5);
    draw(continuationLabel(record.field), semi, size, graphite);
    const entries = Array.isArray(record.value) ? record.value : [record.value];
    for (const entry of entries) {
      draw(describeValue(entry), font, size, body, 14);
      if (entries.length > 1) y -= 4;
    }
    if (index < overflow.length - 1 || warnings.length) {
      y -= 4;
      ensureRoom(leading);
      page.drawLine({ start: { x: margin, y: y + 4 }, end: { x: margin + width, y: y + 4 }, thickness: 0.5, color: hairline });
      y -= 8;
    }
  });
  if (warnings.length) {
    ensureRoom(leading * 2.5);
    draw('NOTES', semi, 8, muted);
    y -= 2;
    for (const warning of warnings) draw(String(warning), font, size, body, 14);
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

  const economy = actionEconomyFor(character);
  const mapping = mapFullCharacterPdfFields(character, {
    attacks: economy.attacks,
    actions: economy.actions,
    bonusActions: economy.bonusActions,
    reactions: economy.reactions,
    combatNotes: economy.combatNotes,
    // This is the player's own Notes panel; never include GM/private notes.
    playerNotes: typeof character.notes === 'string' ? { notes: character.notes } : undefined,
  });
  const edition = mapping.edition;
  const templateBytes = await getTemplate(templatePathFor(edition, kind));
  if (kind === 'blank') {
    download(templateBytes, exportFileName(character, edition, kind));
    return { edition, overflowCount: 0 };
  }

  const [pdfLib, fontkitModule, regularFont] = await Promise.all([
    deps.pdfLib || import('pdf-lib'),
    deps.fontkit || import('@pdf-lib/fontkit'),
    getTemplate(FONT_PATH),
  ]);
  const fontkit = fontkitModule.default || fontkitModule;
  const values = normalizePunctuation(
    kind === 'printable' ? stripVolatileValues(mapping.values) : mapping.values,
  );
  // Overflowing values are not written into fields; they go to appended
  // continuation pages below, so the writer receives an export-ready mapping.
  const written = await writeEditableCharacterPdf(templateBytes, {
    edition, values, overflow: [], warnings: mapping.warnings, exportReady: true,
  }, { pdfLib, expectedEdition: edition, appearanceFontBytes: regularFont, fontkit });
  const finished = await appendContinuationPages(
    pdfLib, fontkit, written, mapping.overflow, mapping.warnings, regularFont,
    { monochrome: kind === 'printable' },
  );
  download(finished, exportFileName(character, edition, kind));
  return { edition, overflowCount: mapping.overflow.length };
}
