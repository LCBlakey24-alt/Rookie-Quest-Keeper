"""The TV link shows the player display, read-only, to whoever holds a live code."""
import asyncio
import os
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

os.environ.setdefault('MONGO_URL', 'mongodb://localhost:27017')
os.environ.setdefault('DB_NAME', 'test')
os.environ.setdefault('JWT_SECRET_KEY', 'test')
os.environ.setdefault('APP_URL', 'http://localhost:3000')
os.environ.setdefault('CORS_ORIGINS', 'http://localhost:3000')
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import importlib.util  # noqa: E402


def _load_route(name):
    # Load the one route file, not the routes package (which pulls in every
    # router and their optional dependencies).
    path = Path(__file__).resolve().parents[1] / 'routes' / f'{name}.py'
    spec = importlib.util.spec_from_file_location(f'focused_{name}_test_module', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


tv = _load_route('tv_display')
import copy  # noqa: E402


class Cursor:
    def __init__(self, docs):
        self.docs = docs

    async def to_list(self, _limit):
        return self.docs


class Collection:
    def __init__(self, docs=None):
        self.docs = [copy.deepcopy(d) for d in (docs or [])]

    def _match(self, doc, query):
        for key, value in query.items():
            if isinstance(value, dict) and '$in' in value:
                if doc.get(key) not in value['$in']:
                    return False
            elif isinstance(value, dict) and '$nin' in value:
                if doc.get(key) in value['$nin']:
                    return False
            elif doc.get(key) != value:
                return False
        return True

    async def find_one(self, query, projection=None):
        return next((copy.deepcopy(d) for d in self.docs if self._match(d, query)), None)

    def find(self, query, projection=None):
        fields = [k for k, v in (projection or {}).items() if v and k != '_id']
        found = [d for d in self.docs if self._match(d, query)]
        return Cursor([{k: d[k] for k in fields if k in d} if fields else copy.deepcopy(d) for d in found])

    async def insert_one(self, doc):
        from pymongo.errors import DuplicateKeyError
        if '_id' in doc and any(d.get('_id') == doc['_id'] for d in self.docs):
            raise DuplicateKeyError('Duplicate test link')
        self.docs.append(copy.deepcopy(doc))

    async def update_one(self, query, update):
        for doc in self.docs:
            if self._match(doc, query):
                doc.update(copy.deepcopy(update['$set']))
                return SimpleNamespace(matched_count=1)
        return SimpleNamespace(matched_count=0)

    async def replace_one(self, query, replacement):
        for index, doc in enumerate(self.docs):
            if self._match(doc, query):
                self.docs[index] = {'_id': doc['_id'], **copy.deepcopy(replacement)}
                return SimpleNamespace(matched_count=1)
        return SimpleNamespace(matched_count=0)

    async def delete_many(self, query):
        before = len(self.docs)
        self.docs = [d for d in self.docs if not self._match(d, query)]
        return SimpleNamespace(deleted_count=before - len(self.docs))


@pytest.fixture
def db(monkeypatch):
    fake = SimpleNamespace(
        tv_display_links=Collection(),
        campaign_members=Collection(),
        campaigns=Collection([{'id': 'camp', 'name': 'Synthetic One', 'dm_user_id': 'gm'}]),
        campaign_display_states=Collection([{
            'campaign_id': 'camp', 'mode': 'title', 'sequence': 4, 'updated_at': '2026-11-18T20:00:00+00:00',
            'updated_by': 'gm', 'delivery_ack': {'tab-1': 'gm'},
            'payload': {'title': 'The Gilded Anchor', 'gm_notes': 'secret'},
        }]),
        player_characters=Collection([
            {'id': 'p1', 'campaign_id': 'camp', 'name': 'Synthetic Ranger', 'character_class': 'Ranger', 'level': 3, 'user_id': 'player-a', 'notes': 'private'},
            {'id': 'p2', 'campaign_id': 'camp', 'name': 'Waiting Stranger', 'campaign_join_status': 'pending', 'user_id': 'stranger'},
            {'id': 'p3', 'campaign_id': 'camp', 'name': 'Removed Rogue', 'campaign_join_status': 'removed', 'user_id': 'gone'},
        ]),
    )
    async def owner(campaign_id, username):
        if username != 'gm':
            raise HTTPException(status_code=403, detail='Not your campaign')
    monkeypatch.setattr(tv, 'db', fake)
    monkeypatch.setattr(tv, 'verify_campaign_ownership', owner)
    return fake


def run(coro):
    return asyncio.run(coro)


def test_no_link_until_the_gm_makes_one(db):
    assert run(tv.get_tv_link('camp', username='gm')) == {'code': None}
    with pytest.raises(HTTPException) as missing:
        run(tv.tv_display_state('ABCDEFGH'))
    assert missing.value.status_code == 404


def test_code_shows_the_public_display_and_party_but_nothing_private(db):
    code = run(tv.reset_tv_link('camp', username='gm'))['code']
    assert len(code) == 8 and set(code) <= set(tv.TV_CODE_ALPHABET)
    view = run(tv.tv_display_state(code.lower()))
    assert view['campaign_name'] == 'Synthetic One'
    assert view['state']['mode'] == 'title'
    assert view['state']['payload'].get('title') == 'The Gilded Anchor'
    assert 'gm_notes' not in view['state']['payload']
    assert 'updated_by' not in view['state'] and 'delivery_ack' not in view['state']
    assert view['party'] == [{'id': 'p1', 'name': 'Synthetic Ranger', 'character_class': 'Ranger', 'level': 3}]


def test_existing_tv_link_drops_legacy_account_aliases_without_rewriting_the_scene(db):
    code = run(tv.reset_tv_link('camp', username='gm'))['code']
    scene = db.campaign_display_states.docs[0]
    scene['mode'] = 'group-check'
    scene['payload'] = {
        'id': 'check', 'group_check_id': 'check',
        'party': [{'id': 'p1', 'name': 'Lantern', 'playerName': 'private-fixture@example.invalid',
                   'player_id': 'private-fixture', 'display_name': 'private-fixture'}],
        'results': [{'id': 'roll', 'character_id': 'p1', 'total': 17, 'player_name': 'private-fixture',
                     'actor': 'private-fixture', 'actor_name': 'private-fixture'}],
    }
    view = run(tv.tv_display_state(code))
    assert 'private-fixture' not in str(view)
    assert view['state']['payload']['party'] == [{'id': 'p1', 'name': 'Lantern'}]
    assert view['state']['payload']['results'] == [{'id': 'roll', 'character_id': 'p1', 'total': 17}]
    assert view['state']['payload']['group_check_id'] == 'check'
    assert scene['payload']['party'][0]['player_id'] == 'private-fixture'


def test_tv_honours_removal_even_when_the_character_flag_is_stale(db):
    code = run(tv.reset_tv_link('camp', username='gm'))['code']
    db.campaign_members.docs.append({'campaign_id': 'camp', 'user_id': 'player-a', 'status': 'removed'})
    assert run(tv.tv_display_state(code))['party'] == []


def test_tv_does_not_serve_leftover_state_after_the_campaign_is_gone(db):
    code = run(tv.reset_tv_link('camp', username='gm'))['code']
    db.campaigns.docs.clear()
    with pytest.raises(HTTPException) as error:
        run(tv.tv_display_state(code))
    assert error.value.status_code == 404


def test_failed_rotation_leaves_the_existing_link_live(db, monkeypatch):
    first = run(tv.reset_tv_link('camp', username='gm'))['code']

    async def unavailable(*args, **kwargs):
        raise RuntimeError('Store unavailable')

    monkeypatch.setattr(tv, '_new_code', unavailable)
    with pytest.raises(RuntimeError):
        run(tv.reset_tv_link('camp', username='gm'))
    assert run(tv.tv_display_state(first))['campaign_name'] == 'Synthetic One'


def test_stale_tab_cannot_reset_or_disable_a_newer_code(db):
    first = run(tv.reset_tv_link('camp', username='gm', change={'expected_code': None}))['code']
    second = run(tv.reset_tv_link('camp', username='gm', change={'expected_code': first}))['code']
    for action, previous in ((tv.reset_tv_link, None), (tv.reset_tv_link, first), (tv.disable_tv_link, first)):
        with pytest.raises(HTTPException) as error:
            run(action('camp', username='gm', change={'expected_code': previous}))
        assert error.value.status_code == 409
        assert run(tv.get_tv_link('camp', username='gm'))['code'] == second
    run(tv.disable_tv_link('camp', username='gm', change={'expected_code': second}))
    assert run(tv.get_tv_link('camp', username='gm')) == {'code': None}


def test_in_place_rotation_replaces_legacy_link_and_removes_any_old_receipt(db):
    db.tv_display_links.docs.append({'_id': 'old', 'code': 'ABCDEFGH', 'campaign_id': 'camp',
                                      'last_receipt': {'sync_id': 'old'}})
    result = run(tv.reset_tv_link('camp', username='gm', change={'expected_code': 'ABCDEFGH'}))
    assert result['code'] != 'ABCDEFGH'
    assert len(db.tv_display_links.docs) == 1
    assert db.tv_display_links.docs[0]['_id'] == 'old'
    assert 'last_receipt' not in db.tv_display_links.docs[0]


def test_resetting_or_turning_off_stops_the_old_code(db):
    first = run(tv.reset_tv_link('camp', username='gm'))['code']
    second = run(tv.reset_tv_link('camp', username='gm'))['code']
    assert first != second
    with pytest.raises(HTTPException):
        run(tv.tv_display_state(first))
    assert run(tv.tv_display_state(second))['campaign_name'] == 'Synthetic One'
    run(tv.disable_tv_link('camp', username='gm'))
    with pytest.raises(HTTPException):
        run(tv.tv_display_state(second))


def test_only_the_gm_can_make_or_read_the_code(db):
    for action in (tv.get_tv_link, tv.reset_tv_link, tv.disable_tv_link):
        with pytest.raises(HTTPException) as denied:
            run(action('camp', username='player-a'))
        assert denied.value.status_code == 403


def test_tv_link_lookups_are_rate_limited_by_address():
    from utils.rate_limit import ANONYMOUS_PREFIXES, match_rule
    assert match_rule('GET', '/api/tv/ABCD2345/display-state')[1:] == (120, 60)
    assert '/api/tv/' in ANONYMOUS_PREFIXES


display = _load_route('campaign_display')


@pytest.fixture
def screen(db, monkeypatch):
    monkeypatch.setattr(display, 'db', db)
    monkeypatch.setattr(display, 'verify_campaign_ownership', tv.verify_campaign_ownership)

    async def member(campaign_id, username):
        return db.campaigns.docs[0]

    monkeypatch.setattr(display, 'verify_campaign_membership', member)
    state = db.campaign_display_states.docs[0]
    state.update(sync_id='screen-a', source_tab='gm-tab', mode='group-check')
    code = run(tv.reset_tv_link('camp', username='gm'))['code']
    return {'code': code, 'sync_id': state['sync_id'], 'updated_at': state['updated_at'],
            'display_target': 'virtual-table', 'mode': 'wrong', 'username': 'ignore-me'}


def test_tv_and_status_routes_do_not_allow_stale_http_cache(screen):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    app = FastAPI()
    app.include_router(tv.router)
    app.include_router(display.router)
    app.dependency_overrides[tv.get_current_user] = lambda: 'gm'
    with TestClient(app) as client:
        for response in (client.get('/campaigns/camp/tv-link'), client.get('/campaigns/camp/display-status'),
                         client.post('/tv/display-state', json=screen), client.post('/tv/display-state/ack', json=screen)):
            assert response.status_code == 200
            assert 'no-store' in response.headers['cache-control']


def test_tv_read_in_body_matches_legacy_link_and_shares_lookup_limit(screen):
    from utils.rate_limit import match_rule
    assert run(tv.read_tv_display(screen)) == run(tv.tv_display_state(screen['code']))
    assert match_rule('POST', '/api/tv/display-state') == match_rule('POST', '/api/tv/display-state/ack') == (
        '/api/tv/', 120, 60,
    )
    for code in (None, [], screen['code'] + 'A', {'$ne': ''}, 'too-short'):
        with pytest.raises(HTTPException) as exc:
            run(tv.read_tv_display({'code': code}))
        assert exc.value.status_code == 404


def test_display_get_does_not_expose_operator_or_screen_details(db, screen):
    db.campaign_display_states.docs[0]['delivery_ack'] = {
        'username': 'private', 'sync_id': screen['sync_id'], 'acknowledged_at': screen['updated_at'],
    }
    member = run(display.get_campaign_display_state('camp', username='member'))
    assert member == run(tv.tv_display_state(screen['code']))['state']
    assert set(member) == {'sync_id', 'mode', 'payload', 'campaign_id', 'updated_at', 'sequence'}
    with pytest.raises(HTTPException):
        run(display.get_campaign_display_status('camp', username='member'))


def test_tv_confirmation_only_describes_current_version_and_dies_with_the_link(db, screen):
    original = copy.deepcopy(db.campaign_display_states.docs[0])
    ack = run(tv.acknowledge_tv_display(screen))
    assert ack['acknowledged'] and ack['mode'] == 'group-check'
    assert db.campaign_display_states.docs[0] == original
    saved = db.tv_display_links.docs[0]['delivery_ack']
    assert set(saved) == {'sync_id', 'updated_at', 'acknowledged_at', 'display_target', 'mode'}
    status = run(display.get_campaign_display_status('camp', username='gm'))
    assert status['delivery_ack'] == saved and saved['display_target'] == 'virtual-table'
    assert set(status) == {'campaign_id', 'sync_id', 'updated_at', 'sequence', 'delivery_ack', 'checked_at'}
    run(tv.reset_tv_link('camp', username='gm'))
    assert run(display.get_campaign_display_status('camp', username='gm'))['delivery_ack'] == {}
    with pytest.raises(HTTPException) as exc:
        run(tv.acknowledge_tv_display(screen))
    assert exc.value.status_code == 404


def test_same_group_check_id_cannot_confirm_new_rolls_or_leak_identity(db, screen):
    assert run(tv.acknowledge_tv_display(screen))['acknowledged']
    signed = run(display.acknowledge_campaign_display_state('camp', screen, username='member'))
    assert signed['acknowledged'] and 'username' not in signed
    assert run(display.get_campaign_display_status('camp', username='gm'))['delivery_ack']['acknowledged_at'] == signed['acknowledged_at']
    db.campaign_display_states.docs[0]['updated_at'] = '2026-11-18T20:00:01+00:00'
    for stale in (screen, {'sync_id': screen['sync_id'], 'code': screen['code']}):
        assert not run(tv.acknowledge_tv_display(stale))['acknowledged']
        assert not run(display.acknowledge_campaign_display_state('camp', stale, username='member'))['acknowledged']
    assert run(display.get_campaign_display_status('camp', username='gm'))['delivery_ack'] == {}


def test_tv_receipt_cannot_reattach_after_replacement_or_save_arbitrary_fields(db, screen, monkeypatch):
    async def replaced(query, update):
        assert query['code'] == screen['code'] and query['campaign_id'] == 'camp'
        assert update['$set']['delivery_ack']['display_target'] == ''
        return SimpleNamespace(matched_count=0)

    monkeypatch.setattr(db.tv_display_links, 'update_one', replaced)
    assert not run(tv.acknowledge_tv_display({**screen, 'display_target': 'private'}))['acknowledged']


def test_signed_receipt_checks_version_in_the_atomic_write(db, screen, monkeypatch):
    async def newer(query, update):
        assert query == {'campaign_id': 'camp', 'updated_at': screen['updated_at'], 'sync_id': screen['sync_id']}
        return SimpleNamespace(matched_count=0)

    monkeypatch.setattr(db.campaign_display_states, 'update_one', newer)
    assert not run(display.acknowledge_campaign_display_state('camp', screen, username='member'))['acknowledged']


def test_unknown_legacy_display_mode_stays_private_in_receipts(db, screen):
    db.campaign_display_states.docs[0]['mode'] = 'private-draft'
    assert run(tv.acknowledge_tv_display(screen))['mode'] == 'blank'


def test_missing_scene_is_never_reported_as_received(db, screen):
    db.campaign_display_states.docs.clear()
    assert not run(tv.acknowledge_tv_display(screen))['acknowledged']
    status = run(display.get_campaign_display_status('camp', username='gm'))
    assert status['campaign_id'] == 'camp' and not status.get('sync_id') and status['delivery_ack'] == {}
