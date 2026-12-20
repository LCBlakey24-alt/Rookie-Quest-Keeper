"""Review moderation must not depend on whether feedback is positive.

Only in-memory mocks; no production data is read or modified.
"""
import asyncio
import importlib.util
import os
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
for key, value in {
    'MONGO_URL': 'mongodb://localhost:27017',
    'DB_NAME': 'rqk_fair_review_tests',
    'JWT_SECRET_KEY': 'test-only-review-secret',
    'APP_URL': 'http://localhost:3000',
    'CORS_ORIGINS': 'http://localhost:3000',
}.items():
    os.environ.setdefault(key, value)

spec = importlib.util.spec_from_file_location('rqk_fair_review_tests', ROOT / 'routes' / 'admin.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def choice(approved, revision='initial'):
    return module.ReviewDecision(expected_revision=revision, is_approved=approved)


def fake_db(review=None):
    return SimpleNamespace(
        site_settings=SimpleNamespace(find_one=AsyncMock(return_value=None)),
        reviews=SimpleNamespace(
            find_one=AsyncMock(return_value=review),
            insert_one=AsyncMock(),
            update_one=AsyncMock(return_value=SimpleNamespace(matched_count=1)),
            delete_one=AsyncMock(return_value=SimpleNamespace(deleted_count=1)),
        ),
    )


@pytest.mark.parametrize('rating', [1, 2, 3, 4, 5])
def test_new_reviews_of_every_rating_await_admin_review(monkeypatch, rating):
    db = fake_db()
    monkeypatch.setattr(module, 'db', db)

    result = asyncio.run(module.create_review(
        module.ReviewCreate(rating=rating, comment='Helpful feedback from an actual user'),
        username='tester',
    ))

    stored = db.reviews.insert_one.await_args.args[0]
    assert stored['rating'] == rating
    assert stored['username'] == 'tester'
    assert stored['is_approved'] is False
    assert stored['is_featured'] is False
    assert result['is_featured'] is False
    assert 'moderation' in result['message'].lower()


@pytest.mark.parametrize('rating', [1, 3, 5])
def test_edits_of_any_rating_return_to_moderation(monkeypatch, rating):
    db = fake_db(review={'id': 'r1', 'username': 'tester', 'rating': 5, 'is_approved': True, 'is_featured': True})
    monkeypatch.setattr(module, 'db', db)

    result = asyncio.run(module.update_review(
        module.ReviewCreate(rating=rating, comment='Updated honest review'),
        username='tester',
    ))

    query, update = db.reviews.update_one.await_args.args
    assert query == {'username': 'tester', 'id': 'r1', 'revision': None}
    assert update['$set']['revision']
    assert update['$set']['rating'] == rating
    assert update['$set']['is_approved'] is False
    assert update['$set']['is_featured'] is False
    assert result['is_featured'] is False


@pytest.mark.parametrize('rating', [1, 5])
def test_admin_can_approve_either_positive_or_critical_review(monkeypatch, rating):
    db = fake_db(review={'id': 'r1', 'rating': rating, 'is_approved': False, 'is_featured': False})
    monkeypatch.setattr(module, 'db', db)
    monkeypatch.setattr(module, 'verify_admin', AsyncMock())

    result = asyncio.run(module.set_review_approval('r1', choice(True), 'site-admin'))
    query, update = db.reviews.update_one.await_args.args
    assert query == {'id': 'r1', 'revision': None}
    assert update['$set']['revision']
    assert update['$set']['is_approved'] is True
    assert update['$set']['is_featured'] is True
    assert result['is_approved'] is True


class FakeReviewCursor:
    def __init__(self, documents):
        self.documents = documents

    def sort(self, *_args, **_kwargs):
        return self

    def limit(self, *_args, **_kwargs):
        return self

    async def to_list(self, _limit):
        return [dict(doc) for doc in self.documents]


def test_public_featured_reviews_require_proof_of_manual_approval(monkeypatch):
    db = fake_db()
    query_holder = {}
    def find(query, projection):
        query_holder['query'] = query
        return FakeReviewCursor([])
    db.reviews.find = find
    monkeypatch.setattr(module, 'db', db)

    assert asyncio.run(module.get_featured_reviews()) == []
    assert query_holder['query'] == {
        'is_featured': True,
        'is_approved': True,
        'moderated_at': {'$type': 'string', '$ne': ''},
    }


def test_legacy_automatically_positive_review_returns_as_pending_to_admin(monkeypatch):
    db = fake_db()
    def find(*_args, **_kwargs):
        return FakeReviewCursor([
            {'id': 'old-positive', 'rating': 5, 'is_approved': True, 'is_featured': True},
            {'id': 'new-negative', 'rating': 1, 'is_approved': True,
             'is_featured': True, 'moderated_at': '2026-11-14T14:00:00Z'},
        ])
    db.reviews.find = find
    monkeypatch.setattr(module, 'db', db)
    monkeypatch.setattr(module, 'verify_admin', AsyncMock())

    result = asyncio.run(module.get_all_reviews(username='site-admin'))
    assert result[0]['revision'] == 'initial'
    assert result[0]['needs_manual_review'] is True
    assert result[0]['is_approved'] is False
    assert result[0]['is_featured'] is False
    assert result[1]['is_approved'] is True
    assert result[1]['rating'] == 1


def test_legacy_positive_review_can_be_manually_approved_in_one_action(monkeypatch):
    db = fake_db(review={
        'id': 'legacy5', 'rating': 5,
        'is_approved': True, 'is_featured': True,
        # no moderated_at: historical rating-only auto-publish
    })
    monkeypatch.setattr(module, 'db', db)
    monkeypatch.setattr(module, 'verify_admin', AsyncMock())

    result = asyncio.run(module.set_review_approval('legacy5', choice(True), 'site-admin'))
    updated = db.reviews.update_one.await_args.args[1]['$set']
    assert result['is_approved'] is True
    assert updated['is_approved'] is True
    assert updated['moderated_by'] == 'site-admin'
    assert updated['moderated_at']


def test_edit_clears_previous_manual_review_marker(monkeypatch):
    db = fake_db(review={
        'id': 'r2', 'username': 'tester', 'rating': 2,
        'is_approved': True, 'moderated_at': '2026-11-14T13:00:00Z',
    })
    monkeypatch.setattr(module, 'db', db)
    asyncio.run(module.update_review(
        module.ReviewCreate(rating=2, comment='New contents'),
        username='tester',
    ))
    update = db.reviews.update_one.await_args.args[1]
    assert 'moderated_at' in update['$unset']
    assert 'moderated_by' in update['$unset']


@pytest.mark.parametrize('removing', [True, False])
@pytest.mark.parametrize('is_staff,expected,code', [
    (False, 'seen', 403), (True, None, 409), (True, 'outdated', 409),
])
def test_review_actions_require_staff_and_match_the_seen_revision(monkeypatch, removing, is_staff, expected, code):
    db = fake_db()
    db.reviews.update_one.return_value.matched_count = 0
    db.reviews.delete_one.return_value.deleted_count = 0
    verify = AsyncMock(side_effect=None if is_staff else HTTPException(status_code=403))
    monkeypatch.setattr(module, 'db', db)
    monkeypatch.setattr(module, 'verify_admin', verify)
    with pytest.raises(HTTPException) as caught:
        if removing:
            asyncio.run(module.delete_review('r1', expected, 'fixture'))
        else:
            decision = choice(True, expected) if expected else None
            asyncio.run(module.set_review_approval('r1', decision, 'fixture'))
    assert caught.value.status_code == code
    verify.assert_awaited_once_with('fixture')
    if not is_staff or not expected:
        db.reviews.update_one.assert_not_awaited()
        db.reviews.delete_one.assert_not_awaited()
    else:
        write = db.reviews.delete_one if removing else db.reviews.update_one
        assert write.await_args.args[0] == {'id': 'r1', 'revision': 'outdated'}


def test_hide_is_an_explicit_decision_and_confirmed_delete_returns_the_same_id(monkeypatch):
    db = fake_db()
    monkeypatch.setattr(module, 'db', db)
    monkeypatch.setattr(module, 'verify_admin', AsyncMock())
    reply = asyncio.run(module.set_review_approval('r2', choice(False, 'read'), 'staff'))
    query, change = db.reviews.update_one.await_args.args
    assert query == {'id': 'r2', 'revision': 'read'}
    assert reply['id'] == 'r2' and reply['is_approved'] is False
    saved = change['$set']
    assert not saved['is_featured'] and not saved['is_approved']
    assert saved['revision'] and saved['revision'] != 'read'
    deleted = asyncio.run(module.delete_review('r2', saved['revision'], 'staff'))
    assert deleted['deleted'] is True and deleted['id'] == 'r2'


def test_author_edit_does_not_report_a_lost_write_as_resubmission(monkeypatch):
    db = fake_db(review={'id': 'r1', 'revision': 'read'})
    db.reviews.update_one.return_value.matched_count = 0
    monkeypatch.setattr(module, 'db', db)
    with pytest.raises(HTTPException) as caught:
        asyncio.run(module.update_review(module.ReviewCreate(rating=4, comment='Revised'), username='owner'))
    assert caught.value.status_code == 409
    assert db.reviews.update_one.await_args.args[0]['revision'] == 'read'
