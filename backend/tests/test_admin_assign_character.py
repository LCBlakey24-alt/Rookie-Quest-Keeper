"""Owner-checked premade copies and roster links for the admin handoff route."""

import asyncio
import importlib.util
import os
import sys
import types
from copy import deepcopy
from unittest.mock import AsyncMock
from pathlib import Path
from types import SimpleNamespace

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "rookie_quest_keeper_test")
os.environ.setdefault("JWT_SECRET_KEY", os.urandom(32).hex())
os.environ.setdefault("APP_URL", "http://localhost:3000")
os.environ.setdefault("CORS_ORIGINS", "http://localhost:3000")

# CI installs only the core backend packages, and routes/auth.py imports the
# email client at module level, which routes/admin.py pulls in transitively.
# Give it a stand-in when it is not installed, matching what
# test_admin_identity.py and test_access_checks.py already do here.
try:
    import resend  # noqa: F401
except ImportError:
    sys.modules['resend'] = types.SimpleNamespace(
        api_key=None, Emails=types.SimpleNamespace(send=lambda params: None)
    )

from fastapi import HTTPException  # noqa: E402


def _load_admin_route():
    """Load routes/admin.py on its own.

    `import routes.admin` runs routes/__init__.py, which imports every
    router in the app -- including character_import, which needs the
    openai package. CI installs only the core backend packages, so that
    pulls in a dependency this test has no use for. test_admin_identity.py
    loads route files this way for the same reason.
    """
    spec = importlib.util.spec_from_file_location(
        'admin_route_under_test', BACKEND_DIR / 'routes' / 'admin.py'
    )
    module = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(module)
    return module


admin = _load_admin_route()


class _Collection:
    def __init__(self, rows=None):
        self.rows = list(rows or [])
        self.inserted = []
        self.updates = []

    async def find_one(self, query, projection=None, *, session=None):
        for row in self.rows:
            if all(row.get(k) == v for k, v in query.items()):
                return dict(row)
        return None

    async def insert_one(self, doc, *, session=None):
        self.inserted.append(doc)
        self.rows.append(doc)
        return SimpleNamespace(acknowledged=True, inserted_id='x')

    async def update_one(self, query, update, *, session):
        self.updates.append(query)
        for row in self.rows:
            if all(row.get(k) == v for k, v in query.items()):
                row.update(update['$set'])
                return SimpleNamespace(matched_count=1)
        return SimpleNamespace(matched_count=0)


class _Session:
    def __init__(self, db):
        self.db = db

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        pass

    async def with_transaction(self, callback):
        sheets, members = self.db.player_characters, self.db.campaign_members
        snapshot = deepcopy((sheets.rows, members.rows))
        try:
            return await callback(self)
        except Exception:
            sheets.rows, members.rows = snapshot
            raise


def _db(users=None, characters=None, campaigns=None, members=None):
    db = SimpleNamespace(
        users=_Collection(users),
        player_characters=_Collection(characters),
        campaigns=_Collection(campaigns),
        campaign_members=_Collection(members),
    )
    db.client = SimpleNamespace(start_session=AsyncMock(return_value=_Session(db)))
    return db


@pytest.fixture(autouse=True)
def _admin_allowed(monkeypatch):
    async def allow(_username):
        return None
    monkeypatch.setattr(admin, 'verify_admin', allow)


def _run(db, target, body, caller='FixtureGM'):
    original = admin.db
    admin.db = db
    try:
        return asyncio.run(admin.admin_assign_character_to_user(target, body, caller))
    finally:
        admin.db = original


SOURCE = {'id': 'src-1', 'name': 'Rina Ironside', 'user_id': 'FixtureGM',
          'character_class': 'Fighter', 'level': 5, 'armor_class': 19, 'max_hit_points': 54}


HANDOFF = {'character_id': 'src-1', 'campaign_id': 'demo'}


def test_the_player_gets_their_own_copy():
    db = _db(users=[{'username': 'FixturePlayer'}], characters=[SOURCE])

    result = _run(db, 'FixturePlayer', {'character_id': 'src-1'})

    copy = result['character']
    assert copy['user_id'] == 'FixturePlayer'
    assert copy['name'] == 'Rina Ironside'
    assert copy['armor_class'] == 19
    assert copy['level'] == 5
    # A new sheet, not the same one moved.
    assert copy['id'] != 'src-1'
    assert copy['assigned_from_character_id'] == 'src-1'


def test_the_original_is_left_alone():
    """A copy, so the same premade can be given to several people."""
    db = _db(users=[{'username': 'FixturePlayer'}], characters=[SOURCE])

    _run(db, 'FixturePlayer', {'character_id': 'src-1'})

    assert SOURCE['user_id'] == 'FixtureGM'
    assert db.player_characters.updates == []


def test_assigning_into_a_campaign_writes_both_links():
    """Writing only the character's campaign_id is what hid characters
    from Live Play. Both halves are written here."""
    db = _db(users=[{'username': 'FixturePlayer'}], characters=[SOURCE],
             campaigns=[{'id': 'demo', 'dm_user_id': 'FixtureGM'}])

    result = _run(db, 'FixturePlayer', {'character_id': 'src-1', 'campaign_id': 'demo'})

    assert result['character']['campaign_id'] == 'demo'
    member, = db.campaign_members.rows
    assert member['campaign_id'] == 'demo' and member['user_id'] == 'FixturePlayer'
    assert member['character_id'] == result['character']['id']
    assert member['status'] == 'active' and member['role'] == 'player'
    assert db.player_characters.rows[-1] == result['character']
    with pytest.raises(HTTPException) as caught:
        _run(db, 'FixturePlayer', HANDOFF)
    assert caught.value.status_code == 409
    assert len(db.player_characters.rows) == 2


def test_assigning_without_a_campaign_touches_no_membership():
    db = _db(users=[{'username': 'FixturePlayer'}], characters=[SOURCE])

    result = _run(db, 'FixturePlayer', {'character_id': 'src-1'})

    assert result['campaign_id'] is None
    assert not db.campaign_members.updates and not db.campaign_members.inserted
    db.client.start_session.assert_not_awaited()


def test_an_unknown_account_is_refused():
    db = _db(users=[], characters=[SOURCE])

    with pytest.raises(HTTPException) as caught:
        _run(db, 'nobody', {'character_id': 'src-1'})
    assert caught.value.status_code == 404
    assert not db.player_characters.inserted and not db.campaign_members.rows


def test_an_unknown_character_is_refused():
    db = _db(users=[{'username': 'FixturePlayer'}], characters=[])

    with pytest.raises(HTTPException) as caught:
        _run(db, 'FixturePlayer', {'character_id': 'missing'})
    assert caught.value.status_code == 404
    assert not db.player_characters.inserted and not db.campaign_members.rows


def test_an_unknown_campaign_is_refused():
    db = _db(users=[{'username': 'FixturePlayer'}], characters=[SOURCE], campaigns=[])

    with pytest.raises(HTTPException) as caught:
        _run(db, 'FixturePlayer', {'character_id': 'src-1', 'campaign_id': 'ghost'})
    assert caught.value.status_code == 404
    assert not db.player_characters.inserted and not db.campaign_members.rows


def test_a_missing_character_id_is_refused():
    db = _db(users=[{'username': 'FixturePlayer'}], characters=[SOURCE])

    with pytest.raises(HTTPException) as caught:
        _run(db, 'FixturePlayer', {})
    assert caught.value.status_code == 400


def test_only_an_admin_may_assign(monkeypatch):
    """The gate is the first thing the handler does."""
    async def deny(_username):
        raise HTTPException(status_code=403, detail='Admin only')
    monkeypatch.setattr(admin, 'verify_admin', deny)

    db = _db(users=[{'username': 'FixturePlayer'}], characters=[SOURCE])
    with pytest.raises(HTTPException) as caught:
        _run(db, 'FixturePlayer', {'character_id': 'src-1'}, caller='someone-else')
    assert caught.value.status_code == 403
    # Nothing was written before the refusal.
    assert db.player_characters.inserted == []


def _table(*, source=SOURCE, gm='FixtureGM', members=None):
    return _db(users=[{'username': 'FixturePlayer'}], characters=[source],
               campaigns=[{'id': 'demo', 'dm_user_id': gm, 'name': 'Table'}], members=members)


@pytest.mark.parametrize('changes,gm,expected', [
    ({'user_id': 'OtherGM'}, 'FixtureGM', 404),
    ({}, 'OtherGM', 404),
    ({'campaign_id': 'other'}, 'FixtureGM', 409),
    ({'prepared_for_campaign_id': 'other'}, 'FixtureGM', 409),
    ({'claim_pending_by': 'WaitingPlayer'}, 'FixtureGM', 409),
])
def test_only_owned_unlinked_sheets_and_owned_campaigns(changes, gm, expected):
    db = _table(source={**SOURCE, **changes}, gm=gm)
    with pytest.raises(HTTPException) as caught:
        _run(db, 'FixturePlayer', HANDOFF)
    assert caught.value.status_code == expected
    assert not db.player_characters.inserted and not db.campaign_members.rows


def test_copy_keeps_play_fields_without_stale_ownership_or_private_metadata():
    metadata = dict.fromkeys(['username', 'owner_id', 'created_by', 'dm_user_id', 'gm_notes',
                              'private_notes', 'dm_notes', 'prepared_by_gm'], 'former')
    db = _table(source={**SOURCE, **metadata, 'custom_spells': ['Light'], 'campaign_name': 'Former'})
    sheet = _run(db, 'FixturePlayer', {**HANDOFF, 'campaign_id': ''})['character']
    assert not metadata.keys() & sheet.keys()
    assert 'campaign_name' not in sheet and sheet['custom_spells'] == ['Light']


MEMBER = {'_id': 'existing', 'campaign_id': 'demo', 'user_id': 'FixturePlayer', 'status': 'active'}


@pytest.mark.parametrize('state', [
    {'status': 'removed'}, {'status': 'pending'}, {'status': 'retired'}, {'role': 'gm'},
    {'character_id': 'occupied'}, {'released_character_id': 'waiting'},
])
def test_no_reinstating_or_replacing_a_membership(state):
    db = _table(members=[{**MEMBER, **state}])
    with pytest.raises(HTTPException) as caught:
        _run(db, 'FixturePlayer', HANDOFF)
    assert caught.value.status_code == 409
    assert not db.player_characters.inserted
    assert db.campaign_members.rows == [{**MEMBER, **state}]


def test_only_empty_active_roster_entry_can_receive_a_character():
    db = _table(members=[{**MEMBER, 'joined_at': 'earlier'}])
    sheet = _run(db, 'FixturePlayer', HANDOFF)['character']
    member, = db.campaign_members.rows
    assert member['joined_at'] == 'earlier' and member['character_id'] == sheet['id']
    assert sheet['campaign_name'] == 'Table' and sheet['campaign_join_status'] == 'active'


def test_existing_sheet_without_roster_link_still_blocks_a_duplicate():
    db = _table()
    db.player_characters.rows.append({'campaign_id': 'demo', 'user_id': 'FixturePlayer'})
    with pytest.raises(HTTPException) as caught:
        _run(db, 'FixturePlayer', HANDOFF)
    assert caught.value.status_code == 409
    assert not db.player_characters.inserted and not db.campaign_members.rows


@pytest.mark.parametrize('change', [{'character_id': {}}, {'campaign_id': []}])
def test_invalid_selectors_never_create_unlinked_copies(change):
    db = _table()
    with pytest.raises(HTTPException) as caught:
        _run(db, 'FixturePlayer', {**HANDOFF, **change})
    assert caught.value.status_code == 400 and not db.player_characters.inserted


def test_roster_write_failure_aborts_the_linked_assignment():
    db = _table()
    db.campaign_members.insert_one = AsyncMock(side_effect=admin.PyMongoError('fixture error'))
    with pytest.raises(HTTPException) as caught:
        _run(db, 'FixturePlayer', HANDOFF)
    assert caught.value.status_code == 503 and 'fixture error' not in caught.value.detail
    assert db.player_characters.rows == [SOURCE] and not db.campaign_members.rows
    db.campaign_members.insert_one.assert_awaited_once()
