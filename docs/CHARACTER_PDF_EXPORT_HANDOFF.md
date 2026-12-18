# Character PDF export — developer handoff

Current checkpoint: 10 December 2026. The website uses **V8 Slate and Ember** templates, integrated by #1092 and polished by #1093. V6/V7 implementation notes are historical; do not reintroduce their visual styling or obsolete page counts.

## Available exports

- **Filled PDF:** colour accents, current saved statistics and play state; editable on a tablet or computer.
- **Printable sheet:** black and white, saved statistics and equipment, with changing play-state boxes left blank for pencil.
- **Blank sheet:** empty black-and-white editable form, also suitable for printing.

All use eight A4 pages and 504 editable fields, separately for 2014 and 2024. Pages are Play Sheet; Actions / Bonus Actions / Reactions; Expanded Combat; Spellcasting; Inventory; Features and Details; Adventure Journal; Rules Reference. White paper backgrounds conserve ink. Inter text, graphite headings and restrained ember accents follow the current design system.

See [V8 archive](../design/character-sheet-v8/README.md), [design system](DESIGN_SYSTEM.md), and [roadmap](ROOKIE_QUEST_PRODUCT_ROADMAP.md). V8 retains V7's field identifiers, so source modules named V7 remain intentional.

## Implementation and privacy

- Website entry points: hex sheet and classic sheet share `HexPdfExport`.
- `frontend/src/utils/characterPdfExport.js` fetches static templates, maps the already-authorised character and downloads locally. No external PDF service receives character data.
- `characterPdfCoreMapper` and `characterPdfExtendedMapper` map sheet fields. Combat profiles use existing Keeper helpers; the PDF is not a separate rules engine.
- `characterPdfFormWriter` validates edition, A4 geometry, field names and field types before writing with MIT-licensed pdf-lib.
- Inter is embedded using fontkit; its OFL licence is beside the public font. Do not bring prototype PyMuPDF into production without a separate licensing review.
- Overflow goes to readable continuation pages, one item per paragraph, with grayscale styling for print exports. Supported player-facing nested details are included; arbitrary metadata and private GM fields are excluded.
- Exported files are independent copies. Editing a PDF neither recalculates its fields nor updates Keeper.
- Journal fields provide notes space. Continuation text is printed content, not additional editable form fields.

## Verification and remaining work

Regression coverage includes the actual shipped 2014/2024 PDF files, blank and populated exports, 504 retained fields, save/reopen editing, A4 dimensions, overflow details, private metadata exclusion, monochrome continuations and pagination. Set `PDF_REVIEW_DIR` when running `characterPdfExport.integration.test.js` to produce synthetic review samples outside the repository.

Still required before claiming complete print/accessibility coverage:

- Physical A4 printing and US Letter fit checks; real tablet editing in multiple PDF readers.
- Full keyboard/tab-order and tagged-PDF accessibility review.
- Unsupported-script/font coverage; Inter does not support every writing system.
- A broader rules/multiclass export audit. The export only includes mapped fields, not every property stored on a character.
- Long-field legibility: the writer currently auto-sizes single-line values. Review very wide text and multiline fields against a minimum readable size.
- Licensing/attribution review of distributed rules text and assets, tracked in the launch register. Editable forms are not legal certification.

Use disposable fixtures only for screenshots and test artifacts. Do not export real accounts or GM secrets into a public review.

Tracked feature: [#906](https://github.com/LCBlakey24-alt/Rookie-Quest-Keeper/issues/906).
