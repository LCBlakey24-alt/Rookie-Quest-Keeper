# Rookie Quest Keeper Character Sheet V8 — Slate and Ember

Four A4 fillable PDFs: D&D 5e 2014 and 2024 × Colour and BW. V8 is a **restyle of V7 only**: the same eight pages and the same 504 editable AcroForm fields (names, types, pages, rectangles and flags are identical to V7, checked by `source/check_fields_match_v7.py`). Page content, rules text and the SRD CC-BY attribution on page 8 are unchanged.

**What changed from V7:** the Neon Coast look (navy sky bands, pink → violet → blue rules and hexagon edges, Cinzel headings) is replaced by the current **Slate and Ember** look (see the top section of `docs/DESIGN_SYSTEM.md`), adapted for paper:

- White page body so it prints cheaply; graphite header (`#111214`) and footer (`#1A1B1F`) bands with off-white `#EDEDEF` titles.
- One accent, ember `#F2994A`, used sparingly: the thin rule under the header, the section-title marks and the six ability hexagons. Ordinary boxes have thin neutral grey `#C9C9CE` edges; checkbox hexes are neutral grey.
- Ink text `#1A1B1F`, muted labels `#6B6B73`; Inter for headings and text. The wordmark uses Cinzel only if a Cinzel TTF/OTF is installed on the build machine; these files were built with Inter.
- Logo: the flying-pennant K (`frontend/public/brand/rqk-symbol.png`, in place since 17 December 2026; earlier builds used the campaign book and before that the hexagon badge), embedded once per file. Colour files show it as drawn (off-white letter, ember flag) on the graphite band. The BW variant sits on light grey bands, so the build makes a greyscale copy with a near-black letter and a mid-grey flag; BW files are pure greyscale.
- Two small printed-label fixes (no field changes): the section divider sits 2.4pt higher so the Identity labels no longer touch it, and the page 4 "Range / notes" label now sits over its own column instead of running into the second column's "LVL".

**Quick start:** open a PDF in an AcroForm-capable reader, type into the boxes and tick the small hexagons, then save a copy. To print for handwriting, use A4 at actual size / 100%.

**Pages:** 1 core play sheet, 2 actions/bonus actions/reactions, 3 expanded combat and resources, 4 spells, 5 inventory, 6 features/story, 7 session journal, 8 edition-specific rules reference.

**Known limitations** are the same as V7: static AcroForms do not recalculate modifiers, spell and inventory rows are finite, and real-device printing/accessibility are not yet proven. See [HANDOFF.md](./HANDOFF.md) and the V7 [playtable audit](../character-sheet-v7/PLAYTABLE_AUDIT.md).
