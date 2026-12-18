import {
  actionEconomyFor, appendContinuationPages, attackProfilesFor, exportCharacterSheetPdf,
  exportFileName, normalizePunctuation, stripVolatileValues, templatePathFor,
} from './characterPdfExport';
import { V7_FIELD_NAMES, V7_CHECKBOX_NAMES } from '@/data/characterPdfV7FieldSchema';

const checkboxNames = new Set(V7_CHECKBOX_NAMES);

function mockPdfLib(edition) {
  const fields = V7_FIELD_NAMES.map((name) => {
    const field = {
      getName: () => name,
      setText: jest.fn(),
      check: jest.fn(),
      uncheck: jest.fn(),
    };
    return field;
  });
  const byName = new Map(fields.map((field) => [field.getName(), field]));
  const form = {
    getFields: () => fields,
    getTextField: (name) => {
      if (checkboxNames.has(name)) throw new Error('not text');
      return byName.get(name);
    },
    getCheckBox: (name) => {
      if (!checkboxNames.has(name)) throw new Error('not checkbox');
      return byName.get(name);
    },
    updateFieldAppearances: jest.fn(),
  };
  const pages = [];
  const mockFont = () => ({ widthOfTextAtSize: (text, size) => text.length * size * 0.55 });
  const doc = {
    getPageCount: () => 8,
    getPages: () => Array.from({ length: 8 }, () => ({ getSize: () => ({ width: 595.28, height: 841.89 }) })),
    getTitle: () => `Rookie Quest Keeper - Interactive Character Sheet (${edition} edition) V8`,
    getForm: () => form,
    registerFontkit: jest.fn(),
    embedFont: jest.fn(async () => mockFont()),
    addPage: jest.fn(() => {
      const page = { drawText: jest.fn(), drawLine: jest.fn(), drawRectangle: jest.fn() };
      pages.push(page);
      return page;
    }),
    save: jest.fn(async () => new Uint8Array([37, 80, 68, 70])),
  };
  return {
    pdfLib: {
      PDFDocument: { load: jest.fn(async () => doc) },
      StandardFonts: { Helvetica: 'H', HelveticaBold: 'HB' },
      rgb: (r, g, b) => ({ r, g, b }),
    },
    fontkit: { tag: 'fontkit' },
    fontBytes: new Uint8Array([1]),
    doc, byName, pages,
  };
}

const baseCharacter = {
  name: 'Mira Fenwalker',
  rules_edition: '2014',
  character_class: 'Fighter',
  level: 3,
  strength: 16, dexterity: 14, constitution: 14, intelligence: 10, wisdom: 12, charisma: 8,
  max_hp: 28, current_hit_points: 17, temp_hp: 3,
  hit_dice: '3d10', hit_dice_remaining: 2,
  death_saves_successes: 1, death_saves_failures: 2,
  conditions: ['Poisoned'],
  inspiration: true,
};

test('strips only play-state boxes for the printable sheet', () => {
  const values = {
    'identity.name': 'Mira', 'combat.max_hp': '28', 'combat.current_hp': '17',
    'combat.temp_hp': '3', 'combat.hit_dice.total': '3', 'combat.hit_dice.remaining': '2',
    'combat.death_saves.success.1': true, 'combat.exhaustion.level.1': true,
    'combat.inspiration': true, 'combat.conditions': 'Poisoned',
    'magic.slots.3.total': '2', 'magic.slots.3.spent': '1',
    'resources.1.name': 'Second Wind', 'resources.1.current': '1', 'resources.1.maximum': '1',
    'actions.resources.1.remaining': '1',
  };
  const kept = stripVolatileValues(values);
  expect(kept).toEqual({
    'identity.name': 'Mira', 'combat.max_hp': '28', 'combat.hit_dice.total': '3',
    'magic.slots.3.total': '2', 'resources.1.name': 'Second Wind', 'resources.1.maximum': '1',
  });
});

test('swaps typographic punctuation for ASCII but keeps other text as is', () => {
  const out = normalizePunctuation({
    'combat.details.attacks.1.properties': 'Versatile • 1d10 – two‑handed…',
    'identity.name': 'Łukasz',
    'combat.inspiration': true,
  });
  expect(out['combat.details.attacks.1.properties']).toBe('Versatile - 1d10 - two-handed...');
  expect(out['identity.name']).toBe('Łukasz');
  expect(out['combat.inspiration']).toBe(true);
});

test('chooses the V8 template by edition and export kind', () => {
  expect(templatePathFor('2014', 'filled')).toContain('V8_2014_Colour_Editable.pdf');
  expect(templatePathFor('2024', 'printable')).toContain('V8_2024_BW_Editable.pdf');
  expect(templatePathFor('2024', 'blank')).toContain('V8_2024_BW_Editable.pdf');
});

test('names the download after the character without unsafe characters', () => {
  expect(exportFileName({ name: 'Mira Fenwalker' }, '2014', 'filled')).toBe('Mira Fenwalker - Keeper sheet 2014.pdf');
  // Chromium saves blob links with any non-ASCII download name as
  // "download", so accented names are transliterated in the FILENAME only.
  expect(exportFileName({ name: ' Péa/ \\x' }, '2024', 'printable')).toBe('Pea x - Keeper print 2024.pdf');
  expect(exportFileName({ name: 'Łúna Ørnsdóttir' }, '2014', 'filled')).toBe('Luna Ornsdottir - Keeper sheet 2014.pdf');
  expect(exportFileName({}, '2014', 'blank')).toBe('Character - Keeper blank 2014.pdf');
});

test('derives attack profiles from equipped weapons through the combat rules', () => {
  const character = {
    ...baseCharacter,
    equipment: [{ name: 'Longsword', type: 'weapon', equipped: true, damage: '1d8', damage_type: 'slashing' }],
  };
  const attacks = attackProfilesFor(character);
  expect(attacks.length).toBeGreaterThan(0);
  expect(attacks[0].title.toLowerCase()).toContain('longsword');
});

test('builds the action economy from weapons, features and standard combat rules', () => {
  const character = {
    ...baseCharacter,
    equipment: [{ name: 'Longsword', type: 'weapon', equipped: true, damage: '1d8', damage_type: 'slashing' }],
    class_features: [
      { name: 'Cunning Action', action_type: 'bonus action', description: 'Dash, Disengage or Hide.' },
      { name: 'Protection', action_type: 'reaction', description: 'Impose disadvantage on an attack.' },
      // Resource-backed features stay off the list: they live in the trackers.
      { name: 'Second Wind', action_type: 'bonus action', description: 'Regain 1d10 + level HP.' },
    ],
  };
  const economy = actionEconomyFor(character);
  const names = (list) => list.map((entry) => entry.name || entry.title);
  expect(names(economy.actions).some((name) => name.includes('Attack: ') && name.toLowerCase().includes('longsword'))).toBe(true);
  expect(names(economy.bonusActions)).toContain('Cunning Action');
  expect(names(economy.bonusActions)).not.toContain('Second Wind');
  expect(names(economy.reactions).some((name) => name.startsWith('Opportunity Attack:'))).toBe(true);
  expect(names(economy.reactions)).toContain('Protection');
  expect(economy.attacks.length).toBeGreaterThan(0);
});

test('filled export fills the Actions page rows', async () => {
  const m = mockPdfLib('2014');
  const character = {
    ...baseCharacter,
    equipment: [{ name: 'Longsword', type: 'weapon', equipped: true, damage: '1d8', damage_type: 'slashing' }],
    class_features: [{ name: 'Cunning Action', action_type: 'bonus action', description: 'Dash, Disengage or Hide.' }],
  };
  await exportCharacterSheetPdf(character, 'filled', {
    pdfLib: m.pdfLib,
    fontkit: m.fontkit,
    getTemplate: async () => new Uint8Array([1]),
    download: () => {},
  });
  expect(m.byName.get('actions.action.1.name').setText)
    .toHaveBeenCalledWith(expect.stringContaining('Attack:'));
  expect(m.byName.get('actions.action.1.effect').setText)
    .toHaveBeenCalledWith(expect.stringContaining('to hit'));
  const reactionNames = [1, 2].map((n) => m.byName.get(`actions.reaction.${n}.name`).setText.mock.calls.flat()).flat();
  expect(reactionNames.some((name) => String(name).startsWith('Opportunity Attack:'))).toBe(true);
  const bonusNames = [1, 2].map((n) => m.byName.get(`actions.bonus.${n}.name`).setText.mock.calls.flat()).flat();
  expect(bonusNames).toContain('Cunning Action');
});

test('blank export downloads the untouched template without pdf-lib', async () => {
  const downloads = [];
  const result = await exportCharacterSheetPdf(baseCharacter, 'blank', {
    getTemplate: async (url) => { downloads.push(url); return new Uint8Array([1, 2]); },
    download: (bytes, fileName) => downloads.push(fileName),
  });
  expect(result.edition).toBe('2014');
  expect(downloads[0]).toContain('V8_2014_BW_Editable.pdf');
  expect(downloads[1]).toBe('Mira Fenwalker - Keeper blank 2014.pdf');
});

test('filled export writes values, embeds Inter and keeps volatile boxes', async () => {
  const m = mockPdfLib('2014');
  let saved = null;
  const fetched = [];
  await exportCharacterSheetPdf({ ...baseCharacter, notes: 'My session notes', gm_notes: 'PRIVATE_SENTINEL' }, 'filled', {
    pdfLib: m.pdfLib,
    fontkit: m.fontkit,
    getTemplate: async (url) => { fetched.push(url); return new Uint8Array([1]); },
    download: (bytes, fileName) => { saved = fileName; },
  });
  expect(saved).toBe('Mira Fenwalker - Keeper sheet 2014.pdf');
  expect(fetched.some((url) => url.includes('Inter-Regular.otf'))).toBe(true);
  expect(m.doc.registerFontkit).toHaveBeenCalledWith(m.fontkit);
  expect(m.doc.embedFont).toHaveBeenCalled();
  expect(m.byName.get('identity.name').setText).toHaveBeenCalledWith('Mira Fenwalker');
  expect(m.byName.get('combat.current_hp').setText).toHaveBeenCalledWith('17');
  expect(m.byName.get('combat.inspiration').check).toHaveBeenCalled();
  expect(m.byName.get('journal.notes.1').setText).toHaveBeenCalledWith('My session notes');
  expect([...m.byName.values()].flatMap(field => field.setText.mock.calls).flat()).not.toContain('PRIVATE_SENTINEL');
});

test('non-Latin character names export through the embedded font', async () => {
  const m = mockPdfLib('2014');
  await exportCharacterSheetPdf({ ...baseCharacter, name: 'Łúna Ørn' }, 'filled', {
    pdfLib: m.pdfLib,
    fontkit: m.fontkit,
    getTemplate: async () => new Uint8Array([1]),
    download: () => {},
  });
  expect(m.byName.get('identity.name').setText).toHaveBeenCalledWith('Łúna Ørn');
});

test('printable export leaves play-state boxes blank', async () => {
  const m = mockPdfLib('2014');
  await exportCharacterSheetPdf(baseCharacter, 'printable', {
    pdfLib: m.pdfLib,
    fontkit: m.fontkit,
    getTemplate: async () => new Uint8Array([1]),
    download: () => {},
  });
  expect(m.byName.get('identity.name').setText).toHaveBeenCalledWith('Mira Fenwalker');
  expect(m.byName.get('combat.max_hp').setText).toHaveBeenCalledWith('28');
  expect(m.byName.get('combat.current_hp').setText).not.toHaveBeenCalled();
  expect(m.byName.get('combat.inspiration').check).not.toHaveBeenCalled();
  expect(m.byName.get('combat.conditions').setText).not.toHaveBeenCalled();
});

test('continuation pages list every overflowing value instead of dropping it', async () => {
  const m = mockPdfLib('2014');
  const overflow = [
    { field: 'inventory.items', value: [{ name: 'Bedroll', quantity: 1 }, { name: 'Rations', quantity: 9 }] },
    { field: 'story.backstory', value: 'x'.repeat(600) },
  ];
  const bytes = await appendContinuationPages(m.pdfLib, m.fontkit, new Uint8Array([1]), overflow, ['A warning line.'], m.fontBytes);
  expect(bytes).toBeInstanceOf(Uint8Array);
  expect(m.doc.addPage).toHaveBeenCalled();
  const drawn = m.pages.flatMap((page) => page.drawText.mock.calls.map((call) => call[0])).join('\n');
  expect(drawn).toContain('Inventory / items');
  expect(drawn).toContain('Bedroll');
  expect(drawn).toContain('Story / backstory');
  expect(drawn).toContain('A warning line.');
  expect(drawn).toContain('CONTINUATION 1');
  expect(m.pages[0].drawRectangle).toHaveBeenCalled();
  expect(await appendContinuationPages(m.pdfLib, m.fontkit, new Uint8Array([9]), [], [], m.fontBytes)).toEqual(new Uint8Array([9]));
});

test('continuations preserve wrapped spells and all supported details without exporting private metadata', async () => {
  const m = mockPdfLib('2024');
  await appendContinuationPages(m.pdfLib, m.fontkit, new Uint8Array([1]), [
    { field: 'magic.spells', value: [{ spell: { name: 'Test Light', level: 0, ritual: false,
      concentration: true, range: '60 ft', duration: '1 minute', description: 'Synthetic spell description.',
      gm_notes: 'PRIVATE_SENTINEL', private_notes: 'PRIVATE_SENTINEL', owner_id: 'PRIVATE_SENTINEL' }, cantrip: true }] },
    { field: 'inventory.items', value: [{ name: 'Practice staff', quantity: 0, weight: 4, equipped: false,
      damage: { dice: '1d6', damage_type: 'bludgeoning', private_notes: 'PRIVATE_SENTINEL' },
      notes: 'A long item description for the printable appendix.' }] },
  ], [], m.fontBytes);
  const drawn = m.pages.flatMap(page => page.drawText.mock.calls.map(call => call[0])).join(' ');
  for (const detail of ['Test Light', 'ritual: false', 'concentration: true', 'Synthetic spell description.',
    'cantrip: true', 'quantity: 0', 'equipped: false', '1d6', 'bludgeoning', 'printable appendix.']) {
    expect(drawn).toContain(detail);
  }
  expect(drawn).not.toContain('PRIVATE_SENTINEL');
  expect(drawn).not.toContain('(complex entry)');
});

test('printable export uses only grayscale on every continuation page and keeps text within page margins', async () => {
  const m = mockPdfLib('2014');
  await exportCharacterSheetPdf({ ...baseCharacter, backstory: 'Long synthetic story. '.repeat(500) }, 'printable', {
    pdfLib: m.pdfLib, fontkit: m.fontkit, getTemplate: async () => new Uint8Array([1]), download: () => {},
  });
  expect(m.pages.length).toBeGreaterThan(1);
  for (const page of m.pages) {
    for (const [, options] of page.drawText.mock.calls) {
      expect(options.x).toBeGreaterThanOrEqual(48);
      expect(options.y).toBeGreaterThanOrEqual(30);
      expect(options.y).toBeLessThan(841.89 - 48);
    }
    const colours = [
      ...page.drawText.mock.calls.map(([, options]) => options.color),
      ...page.drawLine.mock.calls.map(([options]) => options.color),
      ...page.drawRectangle.mock.calls.map(([options]) => options.color),
    ];
    for (const { r, g, b } of colours) {
      expect(r).toBe(g);
      expect(g).toBe(b);
    }
  }
});
