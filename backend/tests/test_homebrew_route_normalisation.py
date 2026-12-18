import os
import sys
from pathlib import Path

os.environ.setdefault('MONGO_URL', 'mongodb://localhost:27017')
os.environ.setdefault('DB_NAME', 'test')
os.environ.setdefault('JWT_SECRET_KEY', 'test')
os.environ.setdefault('APP_URL', 'http://localhost:3000')
os.environ.setdefault('CORS_ORIGINS', 'http://localhost:3000')

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from routes.homebrew import _build_template, _normalise_content_type, _normalise_parsed


def test_homebrew_content_type_aliases_match_workshop_labels():
    assert _normalise_content_type('species') == 'race'
    assert _normalise_content_type('magic item') == 'magic_item'
    assert _normalise_content_type('custom-rule') == 'custom_rule'
    assert _normalise_content_type('sub class') == 'subclass'


def test_subclass_parser_accepts_common_parent_class_aliases():
    parsed = _normalise_parsed('subclass', {
        'name': 'The Gilded Scarab',
        'baseClass': 'Warlock',
        'features': [{'level': 1, 'name': 'Gilded Pact'}],
    }, '2024')

    assert parsed['parent_class'] == 'Warlock'
    assert parsed['content_type'] == 'subclass'
    assert parsed['edition'] == '2024'


def test_magic_item_parser_accepts_item_type_alias():
    parsed = _normalise_parsed('magic_item', {
        'name': 'Coin of the Scarab King',
        'item_type': 'Wondrous Item',
        'rarity': 'rare',
    }, '2014')

    assert parsed['type'] == 'Wondrous Item'
    assert parsed['content_type'] == 'magic_item'
    assert parsed['edition'] == '2014'


def test_feat_parser_preserves_explicit_origin_category():
    parsed = _normalise_parsed('feat', {
        'name': 'Village Hero',
        'category': 'Origin',
        'description': 'A level 1 story feat.',
        'benefits': ['Gain a heroic contact.'],
    }, '2024')

    assert parsed['category'] == 'origin'
    assert parsed['content_type'] == 'feat'
    assert parsed['edition'] == '2024'


def test_feat_parser_detects_epic_boons_from_prerequisites():
    parsed = _normalise_parsed('feat', {
        'name': 'Mythic Scarab Soul',
        'prerequisite': '19th-level character',
        'tags': ['Epic Boon'],
        'description': 'You become mythic.',
        'benefits': ['Increase one ability score.'],
    }, '2024')

    assert parsed['category'] == 'epic'


def test_feat_parser_defaults_unclear_feats_to_general():
    parsed = _normalise_parsed('feat', {
        'name': 'Shield-Breaker',
        'description': 'You punish guarded enemies.',
        'benefits': ['Push a shield-bearing target 5 feet once per turn.'],
    }, '2014')

    assert parsed['category'] == 'general'


def test_spell_parser_splits_mixed_class_separator_strings():
    parsed = _normalise_parsed('spell', {
        'name': 'Ashen Rebuke',
        'classes': 'Wizard; Warlock | Cleric and Bard',
    }, '2024')

    assert parsed['classes'] == ['Wizard', 'Warlock', 'Cleric', 'Bard']
    assert parsed['content_type'] == 'spell'
    assert parsed['edition'] == '2024'


def test_spell_parser_accepts_class_alias_fields():
    parsed = _normalise_parsed('spell', {
        'name': 'Verdant Starfall',
        'spellClasses': ['druid', 'ranger', 'sorcerer'],
    }, '2014')

    assert parsed['classes'] == ['Druid', 'Ranger', 'Sorcerer']


def test_spell_parser_accepts_dictionary_class_maps():
    parsed = _normalise_parsed('spell', {
        'name': 'Clockwork Ward',
        'classes': {'wizard': True, 'cleric': False, 'artificer': True},
    }, '2024')

    assert parsed['classes'] == ['Wizard', 'Artificer']


def test_class_template_exposes_spellcasting_definition():
    template = _build_template('class', '2024')

    assert '## Spellcasting' in template
    assert 'progression: full|half|third|pact' in template
    assert 'cantrips_by_level' in template
    assert 'spells_by_level' in template


def test_class_parser_preserves_spellcasting_metadata():
    spellcasting = {
        'ability': 'intelligence',
        'type': 'known',
        'progression': 'full',
        'start_level': 1,
        'cantrips_level_1': 2,
        'spells_level_1': 3,
        'cantrips_by_level': {'1': 2, '4': 3},
        'spells_by_level': {'1': 3, '2': 4, '3': 5},
        'ritual': False,
    }
    parsed = _normalise_parsed('class', {
        'name': 'Runesmith',
        'hit_die': 'd8',
        'features': [{'level': 1, 'name': 'Rune Magic'}],
        'spellcasting': spellcasting,
    }, '2024')

    assert parsed['spellcasting'] == spellcasting
    assert parsed['content_type'] == 'class'
    assert parsed['edition'] == '2024'


def _fill(template, heading, answer):
    lines = template.split('\n')
    index = lines.index(f'## {heading}')
    lines.insert(index + 2, answer)
    return '\n'.join(lines)


def test_template_bundle_separates_types_without_saving_and_rejects_invalid_entries():
    import asyncio
    import pytest
    from fastapi import HTTPException
    from routes.homebrew import parse_template_upload, parse_template_upload_v2

    subclass = _fill(_build_template('subclass', '2024'), 'Name', 'Synthetic Tide')
    weapon = _fill(_build_template('magic_item', '2024'), 'Name', 'Synthetic Blade')
    async def read(text):
        return await parse_template_upload_v2(content_type='subclass', edition='2024', text=text, file=None, username='fixture')
    result = asyncio.run(read(subclass + '\n' + weapon))
    assert [(entry['content_type'], entry['draft']['name']) for entry in result['entries']] == [
        ('subclass', 'Synthetic Tide'), ('magic_item', 'Synthetic Blade')]
    assert all(entry['draft']['edition'] == '2024' for entry in result['entries'])
    with pytest.raises(HTTPException) as legacy:
        asyncio.run(parse_template_upload(content_type='subclass', edition='2024', text=subclass + '\n' + weapon, file=None, username='fixture'))
    assert legacy.value.status_code == 409 and 'updated Homebrew Workshop' in legacy.value.detail
    with pytest.raises(HTTPException) as legacy_invalid:
        asyncio.run(parse_template_upload(content_type='subclass', edition='2024', text=subclass + '\n# Rook Homebrew Template: Unknown\n## Name\nThing', file=None, username='fixture'))
    assert legacy_invalid.value.status_code == 409
    with pytest.raises(HTTPException) as missing:
        asyncio.run(read(subclass + '\n' + _build_template('magic_item', '2024')))
    assert missing.value.status_code == 422 and 'Template 2' in missing.value.detail
    with pytest.raises(HTTPException) as unknown:
        asyncio.run(read(subclass + '\n# Rook Homebrew Template: Unknown\n## Name\nThing'))
    assert unknown.value.status_code == 422 and 'Template 2' in unknown.value.detail


def test_template_bundle_reads_a_real_word_document():
    import asyncio
    import io
    from docx import Document
    from fastapi import UploadFile
    from routes.homebrew import parse_template_upload_v2

    document = Document()
    for line in (_fill(_build_template('subclass'), 'Name', 'Word subclass') + '\n' +
                 _fill(_build_template('magic_item'), 'Name', 'Word weapon')).splitlines():
        document.add_paragraph(line)
    contents = io.BytesIO()
    document.save(contents)
    contents.seek(0)
    upload = UploadFile(filename='homebrew.docx', file=contents)
    result = asyncio.run(parse_template_upload_v2(content_type='subclass', edition='2014', text=None, file=upload, username='fixture'))
    assert [entry['draft']['name'] for entry in result['entries']] == ['Word subclass', 'Word weapon']


def test_every_downloaded_template_reads_back_without_ai():
    import asyncio
    from fastapi import HTTPException
    from routes.homebrew import CONTENT_TYPES, parse_template_upload

    for content_type in sorted(CONTENT_TYPES):
        template = _build_template(content_type, '2024')
        # An untouched template has no name, so it is not read as a draft.
        try:
            asyncio.run(parse_template_upload(content_type=content_type, edition='2024', text=template, file=None, username='gm'))
            raise AssertionError(f'{content_type}: an empty template should not become a draft')
        except HTTPException as error:
            assert error.status_code == 422 and error.detail == 'not_a_template'

        filled = _fill(template, 'Name', f'Synthetic {content_type}')
        result = asyncio.run(parse_template_upload(content_type=content_type, edition='2024', text=filled, file=None, username='gm'))
        assert result['parsed_by'] == 'template'
        assert result['draft']['name'] == f'Synthetic {content_type}'
        assert result['draft']['edition'] == '2024'
        # The worked example at the end of some templates is never read.
        assert 'Gilded Scarab' not in str(result['draft'])


def test_single_labelled_template_uses_its_own_type_in_another_workshop_tab():
    import asyncio
    from routes.homebrew import parse_template_upload_v2

    source = _fill(_fill(_build_template('subclass'), 'Name', 'Harbour Warden'), 'Parent Class', 'Fighter')
    result = asyncio.run(parse_template_upload_v2(content_type='spell', edition='2014', text=source, file=None, username='fixture'))
    assert result['content_type'] == 'subclass'
    assert result['draft']['parent_class'] == 'Fighter'


def test_single_unknown_or_unnamed_labelled_template_returns_an_actionable_error():
    import asyncio
    import pytest
    from fastapi import HTTPException
    from routes.homebrew import parse_template_upload_v2

    for source in ['# Rook Homebrew Template: Unknown\n## Name\nMystery', '# Rook Homebrew Template:\n## Name\nMystery', _build_template('spell')]:
        with pytest.raises(HTTPException) as error:
            asyncio.run(parse_template_upload_v2(content_type='spell', edition='2014', text=source, file=None, username='fixture'))
        assert error.value.status_code == 422
        assert error.value.detail != 'not_a_template'
