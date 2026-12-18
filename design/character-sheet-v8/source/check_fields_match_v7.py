#!/usr/bin/env python3
"""Fail if any V8 PDF's form widgets differ from the matching V7 PDF.

Compares every widget's name, type, page, rectangle (to 0.01 pt) and field
flags, the top-level AcroForm field list (flat dotted names), the widget and
page counts, and the field-map field lists. Exit code 1 on any difference.

Usage: python3 design/character-sheet-v8/source/check_fields_match_v7.py [--v8 DIR]
"""
from pathlib import Path
import argparse, json, sys
import fitz
import pypdf

HERE = Path(__file__).resolve().parent
V8_DIR = HERE.parent
V7_DIR = V8_DIR.parent / 'character-sheet-v7'


def widgets(path):
    doc = fitz.open(path)
    out = {}
    for pno, page in enumerate(doc):
        for w in page.widgets() or []:
            assert w.field_name not in out, f'duplicate field {w.field_name} in {path}'
            out[w.field_name] = (w.field_type_string, pno + 1, tuple(round(v, 2) for v in w.rect), w.field_flags)
    pages = len(doc)
    doc.close()
    # Top-level /AcroForm /Fields entries and their /T names (V7 is flat).
    acro = pypdf.PdfReader(path).trailer['/Root']['/AcroForm']
    top = sorted(str(f.get_object().get('/T')) for f in acro['/Fields'])
    return pages, out, top


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--v8', type=Path, default=V8_DIR)
    args = ap.parse_args()
    problems = []
    for ed in ('2014', '2024'):
        for var in ('Colour', 'BW'):
            p7 = V7_DIR / 'artifacts' / f'RQK_Character_Sheet_V7_{ed}_{var}_Editable.pdf'
            p8 = args.v8 / 'artifacts' / f'RQK_Character_Sheet_V8_{ed}_{var}_Editable.pdf'
            n7, w7, t7 = widgets(p7)
            n8, w8, t8 = widgets(p8)
            diffs = []
            if t7 != t8:
                diffs.append(f'AcroForm top-level fields differ: V7 {len(t7)} / V8 {len(t8)}')
            if n7 != n8:
                diffs.append(f'page count V7={n7} V8={n8}')
            for name in sorted(set(w7) - set(w8)):
                diffs.append(f'missing in V8: {name}')
            for name in sorted(set(w8) - set(w7)):
                diffs.append(f'extra in V8: {name}')
            for name in sorted(set(w7) & set(w8)):
                if w7[name] != w8[name]:
                    diffs.append(f'{name}: V7={w7[name]} V8={w8[name]}')
            status = 'OK' if not diffs else f'{len(diffs)} DIFFERENCES'
            print(f'{ed} {var}: V7 {len(w7)} widgets / V8 {len(w8)} widgets, pages {n7}/{n8}: {status}')
            problems += [f'{ed} {var}: {d}' for d in diffs]
        m7 = json.loads((V7_DIR / 'field-maps' / f'RQK_Character_Sheet_V7_{ed}_Field_Map.json').read_text())
        m8 = json.loads((args.v8 / 'field-maps' / f'RQK_Character_Sheet_V8_{ed}_Field_Map.json').read_text())
        same = m7['fields'] == m8['fields']
        print(f'{ed} field map: {len(m7["fields"])} / {len(m8["fields"])} entries: {"identical" if same else "DIFFERENT"}')
        if not same:
            problems.append(f'{ed} field-map fields differ from V7')
    if problems:
        print('\n'.join(problems[:50]))
        sys.exit(1)
    print('ALL V8 WIDGETS MATCH V7 (name, type, page, rect, flags, flat field tree)')


if __name__ == '__main__':
    main()
