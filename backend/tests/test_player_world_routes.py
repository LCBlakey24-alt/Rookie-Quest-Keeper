"""Players see only GM-revealed NPCs and places, and only player-safe fields."""
import asyncio
import importlib.util
import os
from pathlib import Path
import sys

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
for key, value in {
    'MONGO_URL': 'mongodb://localhost:27017',
    'DB_NAME': 'rookiequestkeeper_test',
    'JWT_SECRET_KEY': 'unit-test-secret',
    'APP_URL': 'http://localhost:3000',
    'CORS_ORIGINS': 'http://localhost:3000',
}.items():
    os.environ.setdefault(key, value)

spec = importlib.util.spec_from_file_location('player_world_under_test', ROOT / 'routes' / 'player_world.py')
player_world = importlib.util.module_from_spec(spec)
spec.loader.exec_module(player_world)

from models import Location, LocationCreate, LocationUpdate, NPCCreate, NPCUpdate  # noqa: E402

GM_SECRET = 'SECRET: the mayor is the cult leader'


class FakeCursor:
    def __init__(self, rows):
        self.rows = rows

    async def to_list(self, length):
        return self.rows[:length]


class FakeCollection:
    """Applies the query filter but ignores the projection, like a careless DB layer."""

    def __init__(self, rows):
        self.rows = rows
        self.calls = []

    def find(self, query, projection):
        self.calls.append((query, projection))
        matched = [row for row in self.rows if all(row.get(key) == value for key, value in query.items())]
        return FakeCursor(matched)


class FakeDb:
    def __init__(self, npcs=(), locations=()):
        self.npcs = FakeCollection(list(npcs))
        self.locations = FakeCollection(list(locations))


def _npc(**overrides):
    record = {
        'id': 'npc-1', 'campaign_id': 'camp-1', 'name': 'Mayor Thessaly',
        'portrait_url': 'https://img.example/mayor.png', 'image_url': '',
        'player_summary': 'Runs the town council. Friendly, if busy.',
        'player_discovery_status': 'known',
        'description': GM_SECRET, 'backstory': GM_SECRET, 'notes': GM_SECRET,
        'personality': GM_SECRET, 'role': 'Cult leader', 'location': 'Hidden shrine',
        'statblock_notes': GM_SECRET, 'hp': 44, 'ac': 15, 'actions': [{'name': 'Dagger'}],
    }
    record.update(overrides)
    return record


def _location(**overrides):
    record = {
        'id': 'loc-1', 'campaign_id': 'camp-1', 'name': 'Balderin',
        'location_type': 'City', 'player_summary': 'A busy river port.',
        'player_discovery_status': 'known',
        'description': GM_SECRET, 'notes': GM_SECRET, 'notable_npcs': GM_SECRET,
        'places_of_interest': [{'name': 'Secret vault', 'description': GM_SECRET}],
    }
    record.update(overrides)
    return record


@pytest.fixture
def member(monkeypatch):
    checked = []

    async def allow(campaign_id, username):
        checked.append((campaign_id, username))
        return {'id': campaign_id}

    monkeypatch.setattr(player_world, 'verify_campaign_membership', allow)
    return checked


def _use_db(monkeypatch, fake):
    monkeypatch.setattr(player_world, 'db', fake)
    return fake


def test_known_npcs_only_and_only_player_safe_fields(monkeypatch, member):
    fake = _use_db(monkeypatch, FakeDb(npcs=[
        _npc(),
        _npc(id='npc-2', name='Hooded stranger', player_discovery_status='unknown'),
        _npc(id='npc-3', name='Other campaign NPC', campaign_id='camp-2'),
        _npc(id='npc-4', name='Legacy record without the field', player_discovery_status=None),
    ]))

    result = asyncio.run(player_world.list_player_npcs('camp-1', 'player-a'))

    assert result == [{
        'id': 'npc-1', 'name': 'Mayor Thessaly',
        'portrait_url': 'https://img.example/mayor.png',
        'player_summary': 'Runs the town council. Friendly, if busy.',
    }]
    assert GM_SECRET not in repr(result)
    query, projection = fake.npcs.calls[0]
    assert query == {'campaign_id': 'camp-1', 'player_discovery_status': 'known'}
    assert member == [('camp-1', 'player-a')]


def test_npc_query_never_reads_gm_fields(monkeypatch, member):
    fake = _use_db(monkeypatch, FakeDb())
    asyncio.run(player_world.list_player_npcs('camp-1', 'player-a'))
    _, projection = fake.npcs.calls[0]
    assert set(projection) == {'_id', 'id', 'name', 'portrait_url', 'image_url', 'player_summary'}
    assert projection['_id'] == 0


def test_npc_portrait_falls_back_to_image_url(monkeypatch, member):
    _use_db(monkeypatch, FakeDb(npcs=[_npc(portrait_url='', image_url='https://img.example/alt.png')]))
    result = asyncio.run(player_world.list_player_npcs('camp-1', 'player-a'))
    assert result[0]['portrait_url'] == 'https://img.example/alt.png'


def test_known_locations_only_and_only_player_safe_fields(monkeypatch, member):
    fake = _use_db(monkeypatch, FakeDb(locations=[
        _location(),
        _location(id='loc-2', name='The Sunken Crypt', player_discovery_status='unknown'),
        _location(id='loc-3', name='Elsewhere', campaign_id='camp-2'),
    ]))

    result = asyncio.run(player_world.list_player_locations('camp-1', 'player-a'))

    assert result == [{
        'id': 'loc-1', 'name': 'Balderin', 'location_type': 'City',
        'player_summary': 'A busy river port.',
    }]
    assert GM_SECRET not in repr(result)
    query, projection = fake.locations.calls[0]
    assert query == {'campaign_id': 'camp-1', 'player_discovery_status': 'known'}
    assert set(projection) == {'_id', 'id', 'name', 'location_type', 'player_summary'}


def test_results_are_sorted_by_name(monkeypatch, member):
    _use_db(monkeypatch, FakeDb(locations=[
        _location(id='b', name='zephyr cove'), _location(id='a', name='Ashford'),
    ]))
    result = asyncio.run(player_world.list_player_locations('camp-1', 'player-a'))
    assert [item['name'] for item in result] == ['Ashford', 'zephyr cove']


def test_non_members_are_refused_before_any_read(monkeypatch):
    async def deny(campaign_id, username):
        raise HTTPException(status_code=403, detail='You must be a member of this campaign')

    monkeypatch.setattr(player_world, 'verify_campaign_membership', deny)
    fake = _use_db(monkeypatch, FakeDb(npcs=[_npc()], locations=[_location()]))

    for handler in (player_world.list_player_npcs, player_world.list_player_locations):
        with pytest.raises(HTTPException) as raised:
            asyncio.run(handler('camp-1', 'outsider'))
        assert raised.value.status_code == 403
    assert fake.npcs.calls == [] and fake.locations.calls == []


def test_records_default_to_hidden_from_players():
    assert Location(campaign_id='c', name='Somewhere').player_discovery_status == 'unknown'
    assert LocationCreate(name='Somewhere').player_discovery_status == 'unknown'
    assert NPCCreate(name='Someone').player_discovery_status == 'unknown'
    assert NPCCreate(name='Someone').player_summary == ''


def test_gm_can_reveal_and_describe_through_update_models():
    assert LocationUpdate(player_discovery_status='known', player_summary='Seen from the road.').model_dump(exclude_none=True) == {
        'player_discovery_status': 'known', 'player_summary': 'Seen from the road.',
    }
    assert NPCUpdate(player_summary='Sells maps.').player_summary == 'Sells maps.'


def test_invalid_status_and_oversized_summary_are_rejected():
    with pytest.raises(ValidationError):
        LocationUpdate(player_discovery_status='everyone')
    with pytest.raises(ValidationError):
        NPCUpdate(player_summary='x' * 4001)
    with pytest.raises(ValidationError):
        LocationCreate(name='Big', player_summary='x' * 4001)
