"""Exercise real display sanitisation and route handlers with synthetic storage."""
import asyncio
import os
import secrets
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET_KEY", secrets.token_hex(32))
os.environ.setdefault("APP_URL", "http://localhost:3000")
os.environ.setdefault("CORS_ORIGINS", "http://localhost:3000")

from routes import combat_initiative_submissions as route
from utils.player_display_payload import sanitize_player_display_payload

BATTLE = 'rqk-battle-' + 'a' * 32
OTHER = 'rqk-battle-' + 'b' * 32


@pytest.fixture
def storage(monkeypatch):
    records = AsyncMock()
    records.delete_many.return_value = SimpleNamespace(deleted_count=1)
    characters = AsyncMock()
    characters.find_one.return_value = {'id': 'hero', 'name': 'Scout'}
    monkeypatch.setattr(route, 'db', SimpleNamespace(
        player_characters=characters, combat_initiative_submissions=records))
    for permission in ('verify_campaign_membership', 'verify_campaign_ownership'):
        monkeypatch.setattr(route, permission, AsyncMock())
    monkeypatch.setattr(route, 'active_combat_id', AsyncMock(return_value=BATTLE))
    return records


def test_only_opaque_battle_ids_survive_public_display():
    for combat_id in (BATTLE, OTHER):
        payload = sanitize_player_display_payload('combat', {
            'combat_id': combat_id, 'scenario_id': 'private', 'title': 'Bridge', 'notes': 'hidden',
        })
        assert payload == {'combat_id': combat_id, 'title': 'Bridge'}
        assert route.combat_id_from_display({'mode': 'combat', 'payload': payload}) == combat_id
    for value in ('private name', ['secret'], 'rqk-battle-123', None):
        payload = sanitize_player_display_payload('combat', {'combat_id': value, 'title': 'Bridge'})
        assert payload == {'title': 'Bridge'}
        assert route.combat_id_from_display({'mode': 'combat', 'payload': payload}) == 'Bridge'


@pytest.mark.parametrize('active', ['', BATTLE])
def test_unscoped_cleanup_cannot_erase_battles(storage, active):
    route.active_combat_id.return_value = active
    result = asyncio.run(route.clear_combat_initiative_submissions('camp', username='gm'))
    route.verify_campaign_ownership.assert_awaited_once_with('camp', 'gm')
    storage.delete_many.assert_not_awaited()
    assert result['deleted'] == 0


def test_replay_can_clear_only_its_own_battle(storage):
    asyncio.run(route.clear_combat_initiative_submissions('camp', username='gm', combat_id=OTHER))
    storage.delete_many.assert_awaited_once_with({'campaign_id': 'camp', 'combat_id': OTHER})


def test_legacy_cleanup_restricts_by_active_title(storage):
    route.active_combat_id.return_value = 'Bridge'
    asyncio.run(route.clear_combat_initiative_submissions('camp', username='gm'))
    storage.delete_many.assert_awaited_once_with({'campaign_id': 'camp', 'combat_id': 'Bridge'})


@pytest.mark.parametrize('value', [None, '', True, 2.5, '3.1', 101, -21])
def test_reject_invalid_totals(storage, value):
    with pytest.raises(HTTPException) as exc:
        asyncio.run(route.submit_combat_initiative('camp', {'combat_id': BATTLE, 'initiative': value}, 'player'))
    assert exc.value.status_code == 400
    storage.update_one.assert_not_awaited()


def test_stale_phone_cannot_submit_for_next_battle(storage):
    with pytest.raises(HTTPException) as exc:
        asyncio.run(route.submit_combat_initiative('camp', {'combat_id': OTHER, 'initiative': 12}, 'player'))
    assert exc.value.status_code == 409
    storage.update_one.assert_not_awaited()


def test_server_uses_authenticated_link_and_active_battle(storage):
    result = asyncio.run(route.submit_combat_initiative('camp', {
        'combat_id': BATTLE, 'initiative': 0, 'character_id': 'not-mine',
    }, 'player'))
    route.verify_campaign_membership.assert_awaited_once_with('camp', 'player')
    assert result['initiative'] == 0
    assert storage.update_one.await_args.args[0] == {
        'campaign_id': 'camp', 'combat_id': BATTLE, 'character_id': 'hero',
    }


def test_unlabelled_phone_must_refresh_for_new_fights(storage):
    with pytest.raises(HTTPException) as exc:
        asyncio.run(route.submit_combat_initiative('camp', {'initiative': 11}, 'player'))
    assert exc.value.status_code == 409
    storage.update_one.assert_not_awaited()


def test_existing_phone_and_legacy_table_remain_compatible(storage):
    route.active_combat_id.return_value = 'Bridge'
    result = asyncio.run(route.submit_combat_initiative('camp', {'initiative': '12'}, 'player'))
    assert result['combat_id'] == 'Bridge'
    assert result['initiative'] == 12
