"""Privacy requests: owner isolation, staff-only review and safe response fields.

This test never contacts the production database.
"""
import asyncio
import json
import importlib.util
import os
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

pytestmark = pytest.mark.isolated

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
for k, v in {
    'MONGO_URL': 'mongodb://localhost:27017',
    'DB_NAME': 'rqk_privacy_rights_unit_tests',
    'JWT_SECRET_KEY': 'unit-test-secret-only',
    'APP_URL': 'http://localhost:3000',
    'CORS_ORIGINS': 'http://localhost:3000',
}.items():
    os.environ.setdefault(k, v)

spec = importlib.util.spec_from_file_location(
    'rqk_privacy_rights_unit_tests', ROOT / 'routes' / 'privacy_rights.py',
)
routes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(routes)

class Cursor:
    def __init__(self, docs):
        self.docs = docs
    def sort(self, *_args):
        return self
    async def to_list(self, limit):
        return self.docs[:limit]

class PrivacyCollection:
    def __init__(self):
        self.docs = []
        self.read_queries = []
    async def insert_one(self, doc):
        self.docs.append(dict(doc))
    async def count_documents(self, query):
        permitted = set(query.get('status', {}).get('$in', []))
        return sum(1 for doc in self.docs if doc.get('status') in permitted)
    def find(self, query, projection=None):
        self.read_queries.append(query)
        docs = [dict(d) for d in self.docs if all(d.get(k) == v for k, v in query.items())]
        return Cursor(docs)
    async def update_one(self, query, update):
        found = next((d for d in self.docs if all(d.get(key) == value for key, value in query.items())), None)
        if not found:
            return SimpleNamespace(matched_count=0)
        found.update(update['$set'])
        return SimpleNamespace(matched_count=1)
    async def find_one(self, query, projection=None):
        return next((dict(d) for d in self.docs if d.get('id') == query.get('id')), None)

def setup(monkeypatch, *, is_admin=False):
    collection = PrivacyCollection()
    monkeypatch.setattr(routes, 'db', SimpleNamespace(privacy_rights_requests=collection))
    if is_admin:
        monkeypatch.setattr(routes, 'require_admin', AsyncMock())
    else:
        async def forbidden(_username):
            raise HTTPException(status_code=403, detail='Admin access required')
        monkeypatch.setattr(routes, 'require_admin', forbidden)
    return collection

def run(coro):
    result = asyncio.run(coro)
    if hasattr(result, 'body'):
        assert result.headers.get('cache-control') == 'private, no-store'
        return json.loads(result.body)
    return result

def account(username, identity=None, *, created='2020-01-01T00:00:00+00:00', new=False):
    return routes.SessionAccount(username, identity or 'user-' + username, created, new)


def request(**kwargs):
    return routes.PrivacyRightsRequestCreate(
        request_type=kwargs.get('request_type', 'access'), details=kwargs.get('details', '')
    )

def test_member_can_open_request_and_only_view_their_own_records(monkeypatch):
    collection = setup(monkeypatch)
    response = run(routes.create_privacy_request(request(details='Please provide a copy.'), account=account('owner')))
    assert response['request']['status'] == 'received'
    assert response['request']['request_type'] == 'access'
    assert 'not a decision or completed action' in response['message']
    assert collection.docs[0]['username'] == 'owner'
    run(routes.create_privacy_request(request(request_type='deletion'), account=account('another')))

    owner_items = run(routes.list_my_privacy_requests(account=account('owner')))
    other_items = run(routes.list_my_privacy_requests(account=account('another')))
    assert len(owner_items) == len(other_items) == 1
    assert owner_items[0]['request_type'] == 'access'
    assert other_items[0]['request_type'] == 'deletion'
    assert 'username' not in str(owner_items)
    assert 'admin_notes' not in str(owner_items)
    assert [query['username'] for query in collection.read_queries] == ['owner', 'another']
    assert collection.docs[0]['owner_id'] == 'user-owner'

def test_non_admin_cannot_list_or_update_privacy_requests(monkeypatch):
    collection = setup(monkeypatch)
    run(routes.create_privacy_request(request(), account=account('owner')))
    with pytest.raises(HTTPException) as denied:
        run(routes.list_admin_privacy_requests(username='someone'))
    assert denied.value.status_code == 403
    with pytest.raises(HTTPException) as denied:
        run(routes.update_admin_privacy_request(
            'any-id', routes.PrivacyRightsRequestUpdate(status='responded'), username='someone',
        ))
    assert denied.value.status_code == 403
    assert collection.read_queries == []
    assert collection.docs[0]['status'] == 'received'

def test_admin_can_review_but_internal_notes_never_reach_requester(monkeypatch):
    collection = setup(monkeypatch, is_admin=True)
    posted = run(routes.create_privacy_request(request(request_type='correction'), account=account('owner')))
    request_id = posted['request']['id']

    result = run(routes.update_admin_privacy_request(
        request_id,
        routes.PrivacyRightsRequestUpdate(
            status='needs_information',
            admin_notes='Internal review notes only',
            public_note='Please check your recovery email for a separate reply.',
        ),
        username='administrator',
    ))
    assert result['admin_notes'] == 'Internal review notes only'
    assert result['updated_by'] == 'administrator'
    owner = run(routes.list_my_privacy_requests(account=account('owner')))[0]
    assert owner['status'] == 'needs_information'
    assert owner['public_note'].startswith('Please check')
    assert 'Internal review' not in str(owner)
    assert 'administrator' not in str(owner)
    assert owner['responded_at'] is None

    run(routes.update_admin_privacy_request(
        request_id, routes.PrivacyRightsRequestUpdate(status='responded'), username='administrator',
    ))
    responded_at = run(routes.list_my_privacy_requests(account=account('owner')))[0]['responded_at']
    assert responded_at
    run(routes.update_admin_privacy_request(
        request_id, routes.PrivacyRightsRequestUpdate(status='closed'), username='administrator',
    ))
    assert run(routes.list_my_privacy_requests(account=account('owner')))[0]['responded_at'] == responded_at
    admin = run(routes.list_admin_privacy_requests(username='administrator'))
    assert admin[0]['username'] == 'owner'

def test_request_is_not_completed_just_by_submitting_it(monkeypatch):
    setup(monkeypatch)
    result = run(routes.create_privacy_request(request(request_type='deletion'), account=account('owner')))
    assert result['request']['status'] == 'received'
    assert 'erased' not in str(result).lower()

def test_invalid_types_notes_and_client_attempts_to_set_owner_are_rejected():
    for kwargs in [
        {'request_type': 'unknown'},
        {'request_type': 'access', 'username': 'another'},
        {'request_type': 'access', 'owner_id': 'another'},
        {'request_type': 'access', 'details': 'a' * 1001},
    ]:
        with pytest.raises(ValidationError):
            routes.PrivacyRightsRequestCreate(**kwargs)
    with pytest.raises(ValidationError):
        routes.PrivacyRightsRequestUpdate(status='all_done')
    with pytest.raises(ValidationError):
        routes.PrivacyRightsRequestUpdate(status='responded', admin_notes='x' * 1201)

def test_admin_update_nonexistent_request_returns_404(monkeypatch):
    setup(monkeypatch, is_admin=True)
    with pytest.raises(HTTPException) as missing:
        run(routes.update_admin_privacy_request(
            'does-not-exist', routes.PrivacyRightsRequestUpdate(status='in_review'),
            username='administrator',
        ))
    assert missing.value.status_code == 404


def test_admin_workload_summary_is_protected_and_counts_only_unresolved(monkeypatch):
    collection = setup(monkeypatch, is_admin=True)
    run(routes.create_privacy_request(request(), account=account('one')))
    posted = run(routes.create_privacy_request(request(request_type='correction'), account=account('two')))
    run(routes.update_admin_privacy_request(
        posted['request']['id'],
        routes.PrivacyRightsRequestUpdate(status='responded'),
        username='administrator',
    ))
    assert run(routes.admin_privacy_request_summary(username='administrator')) == {'pending_count': 1}

    async def reject(_username):
        raise HTTPException(status_code=403, detail='Admin access required')
    monkeypatch.setattr(routes, 'require_admin', reject)
    with pytest.raises(HTTPException) as exc:
        run(routes.admin_privacy_request_summary(username='not-admin'))
    assert exc.value.status_code == 403


def test_different_records_with_the_same_handle_never_share_case_details(monkeypatch):
    store = setup(monkeypatch, is_admin=True)
    first = account('shared', 'first')
    second = account('shared', 'second')
    receipt = run(routes.create_privacy_request(request(details='Fixture only'), account=first))
    assert 'owner_id' not in receipt['request']
    assert run(routes.list_my_privacy_requests(account=second)) == []
    assert run(routes.list_my_privacy_requests(account=first)) == [receipt['request']]
    admin = run(routes.list_admin_privacy_requests(username='administrator'))
    assert len(admin) == 1 and 'owner_id' not in admin[0]
    assert len(store.docs) == 1


def test_legacy_cases_need_reliable_chronology_and_an_original_account(monkeypatch):
    store = setup(monkeypatch)
    owner = account('shared')
    store.docs.extend([
        {'id': 'old', 'username': 'shared', 'created_at': '2010-01-01T00:00:00+00:00'},
        {'id': 'valid', 'username': 'shared', 'created_at': '2025-12-01T01:00:00+00:00'},
        {'id': 'invalid', 'username': 'shared', 'created_at': 'bad'},
        {'id': 'missing', 'username': 'shared'},
        {'id': 'foreign', 'username': 'shared', 'created_at': '2025-12-01T01:00:00+00:00', 'owner_id': 'elsewhere'},
    ])
    assert [row['id'] for row in run(routes.list_my_privacy_requests(account=owner))] == ['valid']
    assert run(routes.list_my_privacy_requests(account=account('shared', created=None))) == []
    assert run(routes.list_my_privacy_requests(account=account('shared', new=True))) == []
    assert len(store.docs) == 5


def test_stale_operator_updates_preserve_notes_and_the_first_response(monkeypatch):
    setup(monkeypatch, is_admin=True)
    submitted = run(routes.create_privacy_request(request(), account=account('shared')))['request']
    def save(version, **kwargs):
        patch = routes.PrivacyRightsRequestUpdate(expected_updated_at=version, **kwargs)
        return run(routes.update_admin_privacy_request(submitted['id'], patch, username='staff'))

    first = save(submitted['updated_at'], status='responded', admin_notes='One', public_note='Reviewed')
    with pytest.raises(HTTPException) as error:
        save(submitted['updated_at'], status='closed', admin_notes='Stale')
    assert error.value.status_code == 409
    again = save(first['updated_at'], status='responded')
    assert again['updated_at'] != first['updated_at']
    assert again['responded_at'] == first['responded_at']
    assert again['admin_notes'] == 'One'
    assert again['public_note'] == 'Reviewed'
    closed = save(again['updated_at'], status='closed', public_note='')
    assert closed['public_note'] == ''
    assert closed['admin_notes'] == 'One'
    assert 'admin_notes' not in run(routes.list_my_privacy_requests(account=account('shared')))[0]
