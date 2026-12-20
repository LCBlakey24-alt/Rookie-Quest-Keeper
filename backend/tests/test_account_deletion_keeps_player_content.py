"""Deleting a GM account must not delete other players' campaign-linked content.

cleanup_user_account swept every collection by the GM's campaign ids, with a
shorter exclusion list than campaign deletion uses, so a player's homebrew or
playtest content shared with the GM's campaign was deleted along with it.
"""
import asyncio
import importlib.util
import os
import sys
import types
from pathlib import Path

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
try:
    import resend  # noqa: F401
except ImportError:
    sys.modules['resend'] = types.SimpleNamespace(api_key=None, Emails=types.SimpleNamespace(send=lambda params: None))

from copy import deepcopy
import pytest
from unittest.mock import AsyncMock, patch  # noqa: E402


def _matches(doc, query):
    for key, cond in query.items():
        if key == '$or':
            if not any(_matches(doc, sub) for sub in cond):
                return False
            continue
        value = doc.get(key)
        if isinstance(cond, dict) and '$in' in cond:
            if value not in cond['$in']:
                return False
        elif isinstance(cond, dict) and '$ne' in cond:
            if value == cond['$ne']:
                return False
        elif isinstance(cond, dict) and '$eq' in cond:
            if value != cond['$eq']:
                return False
        elif value != cond:
            return False
    return True


class _Result:
    def __init__(self, deleted=0, modified=0):
        self.deleted_count = deleted
        self.modified_count = modified


class _Cursor:
    def __init__(self, docs):
        self.docs = docs

    async def to_list(self, _limit=None):
        return [dict(doc) for doc in self.docs]


class _Collection:
    def __init__(self):
        self.docs = []

    async def find_one_and_delete(self, query, _projection=None, *, session):
        for i, doc in enumerate(self.docs):
            if _matches(doc, query):
                return self.docs.pop(i)

    async def find_one(self, query, _projection=None, *, session=None):
        return next((dict(d) for d in self.docs if _matches(d, query)), None)

    def find(self, query, _projection=None, *, session=None):
        return _Cursor([d for d in self.docs if _matches(d, query)])

    async def delete_many(self, query, *, session=None):
        before = len(self.docs)
        self.docs = [d for d in self.docs if not _matches(d, query)]
        return _Result(deleted=before - len(self.docs))

    async def delete_one(self, query):
        return await self.delete_many(query)

    async def update_many(self, query, update, *, session=None):
        count = 0
        for doc in self.docs:
            if _matches(doc, query):
                doc.update(update.get('$set', {}))
                count += 1
        return _Result(modified=count)


class _Db:
    def __init__(self):
        self.collections = {}
        self.client = types.SimpleNamespace(start_session=AsyncMock(return_value=_Transaction(self)))

    def __getitem__(self, name):
        return self.collections.setdefault(name, _Collection())

    def __getattr__(self, name):
        if name.startswith('_') or name == 'collections':
            raise AttributeError(name)
        return self[name]

    async def list_collection_names(self):
        return list(self.collections)


class _Transaction:
    def __init__(self, database):
        self.database = database

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False

    async def with_transaction(self, callback):
        # Restore the fixture when the callback aborts.
        before = {key: deepcopy(rows.docs) for key, rows in self.database.collections.items()}
        try:
            return await callback(self)
        except Exception:
            for key, rows in self.database.collections.items():
                rows.docs = before.get(key, [])
            raise


def _delete(auth, username, record='m1', revision=None):
    return asyncio.run(auth.delete_me(auth.SessionAccount(username, record, None, False, record, revision)))


def _auth_module():
    spec = importlib.util.spec_from_file_location('account_deletion_auth', ROOT / 'routes' / 'auth.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_gm_account_deletion_keeps_players_campaign_linked_content():
    auth = _auth_module()
    db = _Db()
    db['users'].docs = [{'_id': 'm1', 'username': 'gm', 'email': 'gm@example.invalid'}, {'_id': 'm2', 'username': 'pat'}]
    db['campaigns'].docs = [{'id': 'camp-1', 'dm_user_id': 'gm'}]
    db['quests'].docs = [{'id': 'q1', 'campaign_id': 'camp-1'}]
    db['user_races'].docs = [
        {'id': 'player-race', 'user_id': 'pat', 'campaign_id': 'camp-1', 'visibility': 'campaign'},
        {'id': 'gm-race', 'user_id': 'gm', 'campaign_id': 'camp-1', 'visibility': 'campaign'},
    ]
    db['user_playtest_packs'].docs = [{'id': 'player-pack', 'user_id': 'pat', 'campaign_id': 'camp-1'}]
    db['player_journal'].docs = [{'id': 'player-journal', 'user_id': 'pat', 'campaign_id': 'camp-1'}]

    with patch.object(auth, 'db', db):
        _delete(auth, 'gm')

    races = {doc['id']: doc for doc in db['user_races'].docs}
    assert 'gm-race' not in races  # the GM's own content goes with the account
    assert races['player-race']['campaign_id'] is None  # the player's stays, unlinked
    assert races['player-race']['visibility'] == 'private'
    assert [doc['id'] for doc in db['user_playtest_packs'].docs] == ['player-pack']
    assert db['user_playtest_packs'].docs[0]['campaign_id'] is None
    assert [doc['id'] for doc in db['player_journal'].docs] == ['player-journal']
    assert db['quests'].docs == []  # campaign-owned records are still removed
    assert db['campaigns'].docs == []
    assert [doc['username'] for doc in db['users'].docs] == ['pat']


def test_deleting_a_player_removes_their_private_character_journals_only():
    """Review finding 16: character journals live in journal_entries, which
    account deletion did not list, so a deleted player's journals remained."""
    auth = _auth_module()
    db = _Db()
    db['users'].docs = [{'_id': 'm1', 'username': 'pat'}, {'_id': 'm2', 'username': 'sam'}]
    db['journal_entries'].docs = [
        {'id': 'pat-entry', 'user_id': 'pat', 'character_id': 'c-pat', 'campaign_id': 'camp-x'},
        {'id': 'sam-entry', 'user_id': 'sam', 'character_id': 'c-sam', 'campaign_id': 'camp-x'},
    ]
    with patch.object(auth, 'db', db):
        _delete(auth, 'pat')
    assert [doc['id'] for doc in db['journal_entries'].docs] == ['sam-entry']


def test_deleting_a_gm_keeps_players_character_journals_and_unlinks_them():
    auth = _auth_module()
    db = _Db()
    db['users'].docs = [{'_id': 'm1', 'username': 'gm'}, {'_id': 'm2', 'username': 'pat'}]
    db['campaigns'].docs = [{'id': 'camp-1', 'dm_user_id': 'gm'}]
    db['journal_entries'].docs = [{'id': 'pat-entry', 'user_id': 'pat', 'character_id': 'c-pat', 'campaign_id': 'camp-1'}]
    with patch.object(auth, 'db', db):
        _delete(auth, 'gm')
    assert [doc['id'] for doc in db['journal_entries'].docs] == ['pat-entry']
    assert db['journal_entries'].docs[0]['campaign_id'] is None


def test_deleting_a_campaign_keeps_players_character_journals_and_unlinks_them():
    from routes import campaigns
    db = _Db()
    db['quests'].docs = [{'id': 'q1', 'campaign_id': 'camp-1'}]
    db['game_classes'].docs = [{'campaign_id': 'camp-1', 'system_id': 'private-import'}]
    db['journal_entries'].docs = [{'id': 'pat-entry', 'user_id': 'pat', 'character_id': 'c-pat', 'campaign_id': 'camp-1'}]
    with patch.object(campaigns, 'db', db):
        asyncio.run(campaigns.cleanup_campaign_data('camp-1'))
    assert db['quests'].docs == []
    assert db['game_classes'].docs == [{'campaign_id': 'camp-1', 'system_id': 'private-import'}]
    assert [doc['id'] for doc in db['journal_entries'].docs] == ['pat-entry']
    assert db['journal_entries'].docs[0]['campaign_id'] is None


def test_account_cleanup_only_removes_its_bound_recovery_links_and_legacy_email_records():
    auth = _auth_module()
    db = _Db()
    db['users'].docs = [{'_id': 'm1', 'username': 'pat', 'email': 'pat@example.invalid'}]
    db['password_resets'].docs = [
        {'account_id': 'm1', 'email': 'old@example.invalid'},
        {'account_id': 'm1', 'email': 'pat@example.invalid'},
        {'email': 'pat@example.invalid'},
        {'account_id': 'm2', 'email': 'pat@example.invalid'},
        {'email': 'another@example.invalid'},
    ]
    with patch.object(auth, 'db', db):
        _delete(auth, 'pat')
    assert db['password_resets'].docs == [
        {'account_id': 'm2', 'email': 'pat@example.invalid'},
        {'email': 'another@example.invalid'},
    ]


def test_cleanup_uses_record_owner_not_old_assignment_or_import_fields():
    auth = _auth_module()
    db = _Db()
    db.users.docs = [{'_id': 'm1', 'username': 'pat'}, {'_id': 'm2', 'username': 'sam'}]
    db.campaigns.docs = [
        {'id': 'one', 'dm_user_id': 'pat'},
        {'id': 'two', 'dm_user_id': 'sam', 'created_by': 'pat', 'user_id': 'pat'},
    ]
    db.quests.docs = [{'campaign_id': 'one'}, {'campaign_id': 'two'}]
    db.campaign_members.docs = [
        {'campaign_id': 'two', 'user_id': 'sam', 'username': 'pat'},
        {'campaign_id': 'two', 'user_id': 'pat'},
    ]
    db.players.docs = [{'campaign_id': 'two', 'username': 'pat'}, {'campaign_id': 'one'}]
    db.player_characters.docs = [
        {'id': 'first', 'user_id': 'sam', 'created_by': 'pat', 'campaign_id': 'one'},
        {'id': 'second', 'user_id': 'sam', 'dm_user_id': 'pat', 'campaign_id': 'two'},
        {'id': 'reserved', 'user_id': 'sam', 'prepared_for_campaign_id': 'two', 'claim_pending_by': 'pat'},
        {'id': 'mine', 'user_id': 'pat'},
    ]
    db.player_notes.docs = [{'user_id': 'sam', 'created_by': 'pat', 'campaign_id': 'one'}]
    db.user_feats.docs = [{'user_id': 'sam', 'owner_id': 'pat', 'campaign_id': 'one'}]
    db.reviews.docs = [{'username': 'sam', 'user_id': 'pat'}, {'username': 'pat'}]
    db.player_handouts.docs = [{'username': 'pat'}, {'username': 'sam', 'created_by': 'pat'}]
    db.privacy_rights_requests.docs = [{'username': 'pat', 'owner_id': 'm1'}]
    db.game_items.docs = [{'campaign_id': 'one', 'system_id': 'other-rules'}]
    with patch.object(auth, 'db', db):
        receipt = _delete(auth, 'pat')
    assert receipt['deleted']['users'] == 1
    assert db.quests.docs == [{'campaign_id': 'two'}]
    assert db.players.docs == [{'campaign_id': 'two', 'username': 'pat'}]
    assert [row['id'] for row in db.campaigns.docs] == ['two']
    assert [row['user_id'] for row in db.campaign_members.docs] == ['sam']
    sheets = {row['id']: row for row in db.player_characters.docs}
    assert set(sheets) == {'first', 'second', 'reserved'}
    assert sheets['first']['campaign_id'] is None
    assert sheets['second']['campaign_id'] == 'two'
    assert sheets['reserved']['prepared_for_campaign_id'] == 'two'
    assert sheets['reserved']['claim_pending_by'] is None
    assert db.player_notes.docs[0]['campaign_id'] is None
    assert db.user_feats.docs[0]['visibility'] == 'private'
    assert db.reviews.docs == [{'username': 'sam', 'user_id': 'pat'}]
    assert db.player_handouts.docs == [{'username': 'sam', 'created_by': 'pat'}]
    assert db.privacy_rights_requests.docs == [{'username': 'pat', 'owner_id': 'm1'}]
    assert db.game_items.docs == [{'campaign_id': 'one', 'system_id': 'other-rules'}]


@pytest.mark.parametrize('record,revision', [('old', 3), ('m1', 2), (None, 3)])
def test_reissued_handle_and_retired_session_cannot_start_cleanup(record, revision):
    auth = _auth_module()
    db = _Db()
    db.users.docs = [{'_id': 'm1', 'username': 'pat', 'token_version': 3}]
    db.player_characters.docs = [{'user_id': 'pat'}]
    with patch.object(auth, 'db', db), pytest.raises(auth.HTTPException) as caught:
        _delete(auth, 'pat', record, revision)
    assert caught.value.status_code == 401
    assert len(db.users.docs) == len(db.player_characters.docs) == 1


def test_mixed_campaign_id_cannot_commit_cleanup():
    auth = _auth_module()
    db = _Db()
    db.users.docs = [{'_id': 'm1', 'username': 'pat'}]
    db.campaigns.docs = [{'id': 'duplicate', 'dm_user_id': 'pat'}, {'id': 'duplicate', 'dm_user_id': 'sam'}]
    db.quests.docs = [{'campaign_id': 'duplicate'}]
    with patch.object(auth, 'db', db), pytest.raises(auth.HTTPException) as caught:
        _delete(auth, 'pat')
    assert caught.value.status_code == 409
    assert len(db.users.docs) == len(db.quests.docs) == 1


def test_no_partial_cleanup_when_write_fails_or_transactions_are_unavailable():
    auth = _auth_module()
    db = _Db()
    db.users.docs = [{'_id': 'm1', 'username': 'pat'}]
    db.player_characters.docs = [{'user_id': 'pat'}]
    db.reviews.delete_many = AsyncMock(side_effect=auth.PyMongoError('synthetic interruption'))
    with patch.object(auth, 'db', db), patch.object(auth, 'end_live_sessions', AsyncMock()) as revoke:
        with pytest.raises(auth.HTTPException) as caught:
            _delete(auth, 'pat')
        assert caught.value.status_code == 503
        assert len(db.users.docs) == len(db.player_characters.docs) == 1
        with patch.object(db.client, 'start_session', AsyncMock(side_effect=auth.PyMongoError())):
            with pytest.raises(auth.HTTPException) as unavailable:
                _delete(auth, 'pat')
            assert unavailable.value.status_code == 503
        revoke.assert_not_awaited()
        assert len(db.users.docs) == len(db.player_characters.docs) == 1
