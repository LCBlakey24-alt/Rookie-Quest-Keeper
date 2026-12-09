#!/usr/bin/env python3
"""QA for the V8 character-sheet PDFs (adapted from V7's test_rqk_v7.py).

Checks every variant for: 8 pages, 504 uniquely named widgets, V8 metadata,
widgets inside the page and not overlapping each other, printed text not
overlapping form fields or other printed text, edition-specific page content,
the SRD CC-BY attribution, and Slate and Ember colours only (no pink/violet/blue
left; BW variants pure greyscale). Then fills a made-up level 3 character,
saves, reopens and confirms the values persisted. The 2024 colour filled copy
is written to examples/.

Usage: python3 design/character-sheet-v8/source/test_rqk_v8.py [--v8 DIR]
"""
from pathlib import Path
from itertools import combinations
import argparse, colorsys, json, tempfile
import fitz

HERE = Path(__file__).resolve().parent
V8_DIR = HERE.parent

# Made-up sample: a level 3 ranger. Synthetic data for QA only.
EXAMPLE = {
    'identity.name': 'Tamsin Reedwhistle', 'identity.class': 'Ranger / Hunter', 'identity.level': '3',
    'identity.player': 'Sample', 'identity.species': 'Wood Elf', 'identity.background': 'Guide',
    'identity.xp': '900', 'identity.alignment': 'Neutral good',
    'identity.languages': 'Common, Elvish', 'identity.training': "Cartographer's tools",
    'abilities.str.score': '10', 'abilities.str.modifier': '+0', 'abilities.str.save_bonus': '+2',
    'abilities.dex.score': '16', 'abilities.dex.modifier': '+3', 'abilities.dex.save_bonus': '+5',
    'abilities.con.score': '14', 'abilities.con.modifier': '+2', 'abilities.con.save_bonus': '+2',
    'abilities.int.score': '12', 'abilities.int.modifier': '+1', 'abilities.int.save_bonus': '+1',
    'abilities.wis.score': '14', 'abilities.wis.modifier': '+2', 'abilities.wis.save_bonus': '+2',
    'abilities.cha.score': '8', 'abilities.cha.modifier': '-1', 'abilities.cha.save_bonus': '-1',
    'abilities.str.save_proficient': True, 'abilities.dex.save_proficient': True,
    'combat.ac': '15', 'combat.initiative': '+3', 'combat.speed': '35',
    'combat.proficiency_bonus': '+2', 'combat.passive_perception': '14',
    'combat.passive_insight': '12', 'combat.passive_investigation': '11',
    'combat.spell_save_dc': '12', 'combat.spell_attack_bonus': '+4',
    'combat.inspiration': True, 'combat.max_hp': '28', 'combat.current_hp': '21', 'combat.temp_hp': '0',
    'combat.hit_dice.type': 'd10', 'combat.hit_dice.remaining': '2', 'combat.hit_dice.total': '3',
    'combat.death_saves.success.1': True, 'combat.exhaustion.level.1': True,
    'combat.conditions': 'None', 'combat.concentration_summary': "Hunter's Mark",
    'combat.defences_summary': 'Adv. vs Charmed',
    'skills.perception.bonus': '+4', 'skills.perception.proficient': True,
    'skills.stealth.bonus': '+5', 'skills.stealth.proficient': True,
    'skills.survival.bonus': '+4', 'skills.survival.proficient': True,
    'attacks.1.name': 'Longbow', 'attacks.1.attack_bonus': '+7',
    'attacks.1.damage': '1d8+3 piercing', 'attacks.1.range': '150/600',
    'attacks.2.name': 'Shortsword', 'attacks.2.attack_bonus': '+5',
    'attacks.2.damage': '1d6+3 piercing', 'attacks.2.range': '5 ft',
    'actions.action.1.name': 'Longbow attack', 'actions.action.1.requirement': 'Action',
    'actions.action.1.range': '150 ft', 'actions.action.1.effect': '1d8+3 piercing',
    'actions.action.1.usage': 'At will',
    'actions.bonus.1.name': "Hunter's Mark", 'actions.bonus.1.usage': '1 slot',
    'actions.reaction.1.name': 'Opportunity Attack', 'actions.reaction.1.trigger': 'Enemy leaves reach',
    'actions.resources.1.name': 'Favored Enemy', 'actions.resources.1.remaining': '1',
    'actions.resources.1.total': '2', 'actions.resources.1.recharge': 'Long rest',
    'combat.details.attacks.1.name': 'Longbow', 'combat.details.attacks.1.attack_bonus': '+7',
    'combat.details.attacks.1.damage': '1d8+3 piercing',
    'combat.details.attacks.1.properties': 'Ammunition, heavy, two-handed',
    'combat.hit_dice.breakdown': '3d10 Ranger',
    'resources.1.name': 'Favored Enemy', 'resources.1.current': '1', 'resources.1.maximum': '2',
    'magic.casting_ability': 'Wisdom', 'magic.save_dc': '12', 'magic.attack_bonus': '+4',
    'magic.slots.1.total': '3', 'magic.slots.1.spent': '1',
    'magic.spells.1.name': "Hunter's Mark", 'magic.spells.1.level': '1',
    'magic.spells.2.name': 'Cure Wounds', 'magic.spells.2.level': '1',
    'inventory.items.1.name': 'Longbow', 'inventory.items.1.quantity': '1',
    'inventory.items.2.name': 'Arrows', 'inventory.items.2.quantity': '20',
    'currency.gp': '14', 'currency.sp': '6', 'features.1.name': 'Favored Enemy',
    'features.1.effect': "Hunter's Mark without a slot, twice per long rest",
    'story.backstory': 'Grew up guiding travellers through the marsh roads.',
    'journal.notes.1': 'Found a broken compass that points to the old mill.',
}

V8_COLOURS_NOTE = 'only neutral greys plus ember/peach hues are allowed in colour variants'


def colour_ok(c, mono):
    if c is None:
        return True
    if len(c) == 1:
        return True
    if len(c) == 4:  # CMYK should not appear; treat as failure
        return False
    r, g, b = c[:3]
    if max(r, g, b) - min(r, g, b) < 0.06:
        return True  # neutral grey / graphite
    if mono:
        return False
    h, s, v = colorsys.rgb_to_hsv(r, g, b)
    return 0.03 <= h <= 0.14  # ember / peach / amber only; no pink, violet or blue


def span_boxes(page):
    out = []
    for block in page.get_text('dict')['blocks']:
        for ln in block.get('lines', []):
            for sp in ln['spans']:
                if not sp['text'].strip():
                    continue
                # Tight box: baseline-based cap/descender height, not full line box.
                x0, y0, x1, y1 = sp['bbox']
                oy = sp['origin'][1]
                size = sp['size']
                out.append((fitz.Rect(x0, oy - 0.72 * size, x1, oy + 0.18 * size), sp['text'], sp['color']))
    return out


def check_variant(path, ed, mode, fill_dir, v8):
    d = fitz.open(path)
    mono = mode == 'BW'
    assert len(d) == 8, (path, len(d))
    assert 'V8' in d.metadata['title'] and f'({ed} edition)' in d.metadata['title'], d.metadata
    fields = [(i, w) for i, p in enumerate(d) for w in (p.widgets() or [])]
    assert len(fields) == 504, (ed, mode, len(fields))
    assert len({w.field_name for _, w in fields}) == 504
    by_name = {w.field_name: w for _, w in fields}
    widget_overlaps, text_over_field, text_text, bad_colours = [], [], [], set()
    for i, p in enumerate(d):
        ws = list(p.widgets() or [])
        for w in ws:
            assert p.rect.contains(w.rect) and w.rect.width >= 5 and w.rect.height >= 5, (w.field_name, w.rect)
        for a, b in combinations(ws, 2):
            r = a.rect & b.rect
            if not r.is_empty and r.get_area() > 0.5:
                widget_overlaps.append((i + 1, a.field_name, b.field_name))
        spans = span_boxes(p)
        for box, txt, _ in spans:
            for w in ws:
                r = box & w.rect
                if not r.is_empty and r.get_area() > 0.5:
                    text_over_field.append((i + 1, txt, w.field_name))
        for (b1, t1, _), (b2, t2, _) in combinations(spans, 2):
            r = b1 & b2
            if not r.is_empty and r.get_area() > 0.5:
                text_text.append((i + 1, t1, t2))
        for _, _, col in spans:
            rgb = ((col >> 16) & 255) / 255, ((col >> 8) & 255) / 255, (col & 255) / 255
            if not colour_ok(rgb, mono):
                bad_colours.add(('text', i + 1, tuple(round(v, 3) for v in rgb)))
        for dr in p.get_drawings():
            for key in ('color', 'fill'):
                if not colour_ok(dr.get(key), mono):
                    bad_colours.add((key, i + 1, tuple(round(v, 3) for v in dr[key])))
        for img in p.get_images(full=True):
            pix = fitz.Pixmap(d, img[0])
            if mono:
                assert pix.colorspace is None or pix.colorspace.n == 1, ('BW logo not greyscale', pix.colorspace)
    assert not widget_overlaps, widget_overlaps[:10]
    assert not text_over_field, text_over_field[:10]
    assert not text_text, text_text[:10]
    assert not bad_colours, (V8_COLOURS_NOTE, sorted(bad_colours)[:10])
    f1 = {w.field_name for w in d[0].widgets() or []}
    f2 = {w.field_name for w in d[1].widgets() or []}
    f3 = {w.field_name for w in d[2].widgets() or []}
    assert not any(x.startswith('combat.quick') for x in f1)
    assert {'actions.action.1.name', 'actions.bonus.1.name', 'actions.reaction.1.name'} <= f2
    assert 'combat.details.attacks.10.name' in f3
    assert 'magic.spells.24.name' in {w.field_name for w in d[3].widgets() or []}
    assert 'journal.notes.2' in {w.field_name for w in d[6].widgets() or []}
    txt8 = d[7].get_text()
    assert ('SRD 5.1' if ed == '2014' else 'SRD 5.2.1') in txt8
    assert 'Creative Commons Attribution 4.0' in txt8
    if ed == '2014':
        assert 'farther attackers disadvantage' in txt8
    else:
        assert 'immune to Poisoned condition' in txt8
    txt2 = d[1].get_text()
    if ed == '2014':
        assert 'Cast a Spell' in txt2
    else:
        assert 'Utilize' in txt2 and 'Influence' in txt2
    assert '01 / 08' in d[0].get_text() and '08 / 08' in d[7].get_text()
    missing = set(EXAMPLE) - set(by_name)
    assert not missing, missing
    for page in d:
        for w in page.widgets() or []:
            if w.field_name in EXAMPLE:
                value = EXAMPLE[w.field_name]
                w.field_value = w.on_state() if value is True else str(value)
                w.update()
    if ed == '2024' and mode == 'Colour':
        (v8 / 'examples').mkdir(exist_ok=True)
        out = v8 / 'examples' / 'RQK_Character_Sheet_V8_2024_Colour_Filled_Example.pdf'
    else:
        out = fill_dir / f'RQK_V8_{ed}_{mode}_filled.pdf'
    d.save(out, garbage=4, deflate=True)
    d.close()
    v = fitz.open(out)
    actual = {w.field_name: w.field_value for p in v for w in p.widgets() or []}
    for k, val in EXAMPLE.items():
        if val is True:
            assert actual[k] not in ('Off', '', None, False), (k, actual[k])
        else:
            assert actual[k] == val, (k, actual[k])
    assert actual['combat.exhaustion.level.2'] == 'Off'
    assert len(v) == 8 and v.is_form_pdf == 504
    # Rendered page text must show the filled values (appearance streams exist).
    shown = v[0].get_text()
    assert 'Tamsin Reedwhistle' in shown and 'Longbow' in shown, 'filled values not rendered'
    v.close()
    return dict(edition=ed, mode=mode, pages=8, fields=504, form_persisted=True, widget_overlaps=0,
                text_over_field=0, text_text_overlaps=0, off_palette_colours=0,
                pdf_kb=round(path.stat().st_size / 1024))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--v8', type=Path, default=V8_DIR)
    ap.add_argument('--qa-out', type=Path, help='optional path for a JSON results file')
    args = ap.parse_args()
    results = []
    with tempfile.TemporaryDirectory() as tmp:
        for ed in ('2014', '2024'):
            for mode in ('Colour', 'BW'):
                path = args.v8 / 'artifacts' / f'RQK_Character_Sheet_V8_{ed}_{mode}_Editable.pdf'
                results.append(check_variant(path, ed, mode, Path(tmp), args.v8))
                print(ed, mode, '8 pages; 504 unique fields; no widget/text overlaps; palette OK; fills persist')
    if args.qa_out:
        args.qa_out.write_text(json.dumps(results, indent=2) + '\n')
    print('ALL TESTS PASSED')


if __name__ == '__main__':
    main()
