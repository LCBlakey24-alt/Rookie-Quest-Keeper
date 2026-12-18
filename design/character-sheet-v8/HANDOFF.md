# Rookie Quest Keeper — character-sheet V8 handoff

**Created:** 9 December 2026. **Status:** current look for the editable A4 sheet; still a prototype and **not** wired into live Keeper. V8 replaces V7's Neon Coast styling with Slate and Ember. The form contract is unchanged, so everything in the [V7 handoff](../character-sheet-v7/HANDOFF.md) about field names, integration, PR #911 and legal guardrails still applies; only use V8 files for anything new.

## Direct files

- [2024 colour PDF](./artifacts/RQK_Character_Sheet_V8_2024_Colour_Editable.pdf), [2024 black-and-white PDF](./artifacts/RQK_Character_Sheet_V8_2024_BW_Editable.pdf)
- [2014 colour PDF](./artifacts/RQK_Character_Sheet_V8_2014_Colour_Editable.pdf), [2014 black-and-white PDF](./artifacts/RQK_Character_Sheet_V8_2014_BW_Editable.pdf)
- [2024 filled sample](./examples/RQK_Character_Sheet_V8_2024_Colour_Filled_Example.pdf) (made-up level 3 ranger)
- Previews: [all pages](./previews/RQK_Character_Sheet_V8_2024_All_Pages.jpg), [page 1](./previews/RQK_Character_Sheet_V8_2024_Page_1.png), [page 2](./previews/RQK_Character_Sheet_V8_2024_Page_2.png), [BW page 1](./previews/RQK_Character_Sheet_V8_2024_BW_Page_1.png)
- Field maps: [2014](./field-maps/RQK_Character_Sheet_V8_2014_Field_Map.json), [2024](./field-maps/RQK_Character_Sheet_V8_2024_Field_Map.json) (the `fields` arrays are identical to V7's)
- [QA results](./qa/RQK_V8_QA_Results.json)

## Verified template contract (unchanged from V7)

- Four variants (2014 / 2024 × colour / greyscale), **8 A4 pages**, **504 uniquely named AcroForm widgets** each, stored flat in `/AcroForm /Fields` with dotted names as in V7.
- `source/check_fields_match_v7.py` compares every V8 widget with the matching V7 PDF: name, type, page, rectangle (to 0.01pt), field flags, the top-level field list, page count and field-map fields. **Result: all four variants match V7 exactly.**
- `source/test_rqk_v8.py` (adapted from V7's test) checks 8 pages / 504 unique fields / V8 metadata, widgets inside the page and not overlapping, **no printed text over a field and no printed text over other text**, edition-specific page content, the SRD 5.1 / 5.2.1 CC-BY attribution, **palette** (colour files: only neutral greys and ember/peach hues; BW files: greys only, greyscale logo), then fills a sample character, saves, reopens and checks values persist and render. **Result: all pass.**

## Rebuilding

```sh
pip install "pymupdf==1.24.14" pillow pypdf
python3 design/character-sheet-v8/source/build_rqk_fillable_v8.py      # writes artifacts/, field-maps/, previews/
python3 design/character-sheet-v8/source/check_fields_match_v7.py
python3 design/character-sheet-v8/source/test_rqk_v8.py --qa-out design/character-sheet-v8/qa/RQK_V8_QA_Results.json
```

- Paths are repo-relative (`--out DIR` changes the output folder). Fonts come from the system Inter install (`/usr/share/fonts/opentype/inter`, or set `RQK_INTER_DIR`); a Cinzel TTF/OTF is used for the wordmark only if one is installed (`RQK_CINZEL_FONT`). Do not commit font files.
- **Use PyMuPDF 1.24.x.** PyMuPDF 2.x turns the dotted field names into a parent/kid field hierarchy (13 top-level fields instead of 504), which differs from V7 and may break the PR #911 writer. The builder refuses that output.
- `source/build_rqk_sheet_style.py` holds the Slate and Ember palette and drawing helpers (it replaces V7's `build_rqk_sheet_v3.py`). `source/build_rqk_fillable_v6.py` is the page-layout base, and `source/build_rqk_fillable_v8.py` adds pages 1–3, the header, footer and logo. Field coordinates in both layout files are unchanged from V7.
- PyMuPDF is AGPL/commercial; it is used only for authoring and QA here. The V7 licensing notes apply to any production exporter.

## Not done / still open

- No physical print, tablet or PDF-accessibility test (same as V7).
- The optional Midnight Magenta sheet theme in the app has no PDF equivalent; V8 follows the default Slate and Ember look only.
