"""Roll each campaign table once with its own die, including short custom lists."""
import asyncio
import importlib.util
import os
import secrets
import sys
from pathlib import Path
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import HTTPException

os.environ.setdefault('MONGO_URL', 'mongodb://127.0.0.1:27017')
os.environ.setdefault('DB_NAME', 'test')
os.environ.setdefault('JWT_SECRET_KEY', secrets.token_hex(32))
os.environ.setdefault('APP_URL', 'http://localhost:3000')
os.environ.setdefault('CORS_ORIGINS', 'http://localhost:3000')
root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root))
spec = importlib.util.spec_from_file_location('campaign_tables_under_test', root / 'routes' / 'tables.py')
tables = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tables)


def rows(*ranges):
    return [{'range': value, 'text': f'Outcome {i}'} for i, value in enumerate(ranges)]


@pytest.mark.parametrize('die,ranges,expected', [
    ('', ['1', '2', '3', '4'], 'd4'),
    ('d4', ['1', '2', '3', '4'], 'd4'),
    ('D6', ['1–2', '6-3'], 'd6'),
    ('d8', ['1-4'], 'd8'),
    ('d20', ['1-4'], 'd20'),
    ('d100', ['1-40', '41-100'], 'd100'),
    ('d6', ['1-4', '5-8'], 'd8'),
    ('reference', ['1-4'], 'reference'),
    ('d20', ['Wharf', 'Harbour'], 'reference'),
    ('', ['1'], 'reference'),
    ('', ['1-9007199254740992'], 'reference'),
    ('d4', ['1' * 5000], 'reference'),
    ('d' + '9' * 5000, ['1-4'], 'reference'),
])
def test_read_respects_saved_choices_and_infers_only_missing_dice(die, ranges, expected):
    original = {'id': 'record1', 'name': 'Tides', 'die': die, 'entries': rows(*ranges)}
    assert tables.normalise_table_document(original)['die'] == expected
    assert original['die'] == die


def test_new_short_table_without_explicit_die_uses_the_last_face():
    payload = tables.CampaignTableCreate(name='Beacons', entries=rows('1-2', '3-4'))
    assert tables.normalise_die(payload.die, payload.entries) == 'd4'


@pytest.mark.parametrize('face,expected', [(1, '1-2'), (2, '1-2'), (3, '3-4'), (4, '3-4')])
def test_each_face_is_reachable_on_a_single_roll(monkeypatch, face, expected):
    roll = Mock(return_value=face)
    monkeypatch.setattr(tables.random, 'randint', roll)
    result = tables.roll_campaign_table({'die': 'd4', 'entries': rows('1-2', '3-4')})
    roll.assert_called_once_with(1, 4)
    assert result['roll'] == face
    assert result['result']['range'] == expected


def test_uncovered_result_never_rerolls_or_substitutes_a_row(monkeypatch):
    roll = Mock(return_value=3)
    monkeypatch.setattr(tables.random, 'randint', roll)
    with pytest.raises(HTTPException) as exc:
        tables.roll_campaign_table({'die': 'd6', 'entries': rows('1-2', '4-6')})
    assert exc.value.status_code == 400
    assert '3' in exc.value.detail and 'd6' in exc.value.detail
    roll.assert_called_once_with(1, 6)


@pytest.mark.parametrize('die, ranges', [
    ('reference', ['1', '2']),
    ('d4', ['1', '0-2']),
    ('d4', ['one', '2']),
    ('d4', ['1-2', '2-4']),
])
def test_invalid_or_ambiguous_tables_dont_make_a_roll(monkeypatch, die, ranges):
    roll = Mock(return_value=2)
    monkeypatch.setattr(tables.random, 'randint', roll)
    with pytest.raises(HTTPException) as exc:
        tables.roll_campaign_table({'die': die, 'entries': rows(*ranges)})
    assert exc.value.status_code == 400
    roll.assert_not_called()


@pytest.mark.parametrize('public', [False, True])
def test_gm_and_player_rolls_use_the_same_die_and_keep_their_own_access_checks(monkeypatch, public):
    lookup = AsyncMock(return_value={'id': 't1', 'die': 'd4', 'name': 'Crossroads', 'entries': rows('1-3', '4')})
    member, owner = AsyncMock(), AsyncMock()
    monkeypatch.setattr(tables, 'verify_campaign_membership', member)
    monkeypatch.setattr(tables, 'verify_campaign_ownership', owner)
    monkeypatch.setattr(tables, 'find_campaign_table_or_404', lookup)
    roll = Mock(return_value=4)
    monkeypatch.setattr(tables.random, 'randint', roll)
    if public:
        result = asyncio.run(tables.roll_player_safe_campaign_table_result('one', 't1', 'member'))
        member.assert_awaited_once_with('one', 'member')
        lookup.assert_awaited_once_with('one', 't1', player_safe_only=True)
    else:
        result = asyncio.run(tables.roll_campaign_table_result('one', 't1', 'gm'))
        owner.assert_awaited_once_with('one', 'gm')
        lookup.assert_awaited_once_with('one', 't1')
    assert (result.die, result.roll, result.result['range']) == ('d4', 4, '4')
    roll.assert_called_once_with(1, 4)
