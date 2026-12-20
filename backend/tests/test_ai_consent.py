"""Server-side, account-scoped Rook AI consent regressions."""

import os
import sys
import importlib.util
import unittest
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace


BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "rookie_quest_keeper_test")
os.environ.setdefault("JWT_SECRET_KEY", "ai-consent-test-secret")
os.environ.setdefault("APP_URL", "http://localhost:3000")
os.environ.setdefault("CORS_ORIGINS", "http://localhost:3000")

from fastapi import HTTPException, Response  # noqa: E402
from pydantic import ValidationError  # noqa: E402

from models import RookAiConsentUpdate, TemplateMatchRequest  # noqa: E402
from utils import auth as auth_utils  # noqa: E402

# CI installs the focused backend dependencies rather than every optional
# provider SDK. Load this route module directly, with a harmless email-client
# stand-in when Resend is absent, so the test cannot import the entire router
# package or contact an external service.
try:  # noqa: E402
    import resend  # noqa: F401
except ImportError:  # pragma: no cover - depends on local developer packages
    import types
    sys.modules['resend'] = types.SimpleNamespace(
        api_key=None,
        Emails=types.SimpleNamespace(send=lambda _params: None),
    )

_AUTH_SPEC = importlib.util.spec_from_file_location(
    'ai_consent_auth_routes',
    BACKEND_DIR / 'routes' / 'auth.py',
)
auth_routes = importlib.util.module_from_spec(_AUTH_SPEC)
_AUTH_SPEC.loader.exec_module(auth_routes)

_TEMPLATE_SPEC = importlib.util.spec_from_file_location(
    'ai_consent_character_templates',
    BACKEND_DIR / 'routes' / 'character_templates.py',
)
character_templates = importlib.util.module_from_spec(_TEMPLATE_SPEC)
_TEMPLATE_SPEC.loader.exec_module(character_templates)


class _Users:
    def __init__(self, documents):
        self.documents = {item['username']: deepcopy(item) for item in documents}
        self.find_calls = []
        self.update_calls = []

    def _match(self, query):
        document = self.documents.get(query.get('username'))
        if document is not None and all(
            document.get(key) == (value['$eq'] if isinstance(value, dict) else value)
            for key, value in query.items()
        ):
            return document

    async def find_one(self, query, projection=None):
        self.find_calls.append(deepcopy(query))
        return deepcopy(self._match(query))

    async def find_one_and_update(self, query, update, *, projection, return_document):
        self.update_calls.append((deepcopy(query), deepcopy(update)))
        document = self._match(query)
        if document is not None:
            previous = deepcopy(document)
            document.update(deepcopy(update['$set']))
            return deepcopy(document) if return_document else previous


class _Usage:
    def __init__(self, count=0):
        self.count = count
        self.calls = []

    async def count_documents(self, query):
        self.calls.append(deepcopy(query))
        return self.count


class RookAiConsentTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.users = _Users([
            {'username': 'alice', '_id': 'record-a', 'token_version': 2},
            {'username': 'bob', '_id': 'record-b'},
            {'username': 'keeper-admin', '_id': 'record-admin'},
        ])
        self.account = auth_utils.SessionAccount('alice', 'account-a', None, True, 'record-a', 2)
        self.response = Response()
        self.scope = auth_utils.get_rook_user(self.account)
        await anext(self.scope)
        self.usage = _Usage()
        self.fake_db = SimpleNamespace(users=self.users, ai_usage=self.usage)

        self.originals = {
            'utils_db': auth_utils.db,
            'routes_db': auth_routes.db,
            'utils_policy': auth_utils.AI_CONSENT_POLICY_VERSION,
            'routes_policy': auth_routes.AI_CONSENT_POLICY_VERSION,
            'limit': auth_utils.AI_MONTHLY_LIMIT,
            'is_admin': auth_utils.is_admin,
        }
        auth_utils.db = self.fake_db
        auth_routes.db = self.fake_db
        auth_utils.AI_CONSENT_POLICY_VERSION = 'rook-ai-test-v1'
        auth_routes.AI_CONSENT_POLICY_VERSION = 'rook-ai-test-v1'
        auth_utils.AI_MONTHLY_LIMIT = 0

    async def asyncTearDown(self):
        await self.scope.aclose()
        auth_utils.db = self.originals['utils_db']
        auth_routes.db = self.originals['routes_db']
        auth_utils.AI_CONSENT_POLICY_VERSION = self.originals['utils_policy']
        auth_routes.AI_CONSENT_POLICY_VERSION = self.originals['routes_policy']
        auth_utils.AI_MONTHLY_LIMIT = self.originals['limit']
        auth_utils.is_admin = self.originals['is_admin']

    async def test_enforcement_refuses_before_quota_or_provider_path(self):
        with self.assertRaises(HTTPException) as caught:
            await auth_utils.check_ai_access('alice')

        self.assertEqual(caught.exception.status_code, 403)
        self.assertEqual(caught.exception.detail['code'], 'rook_ai_consent_required')
        self.assertEqual(self.usage.calls, [])

    async def test_admin_status_never_bypasses_privacy_consent(self):
        async def _is_admin(_username):
            return True

        auth_utils.is_admin = _is_admin
        auth_utils.AI_MONTHLY_LIMIT = 10
        admin = auth_utils.SessionAccount('keeper-admin', 'id-admin', None, True, 'record-admin')
        async for username in auth_utils.get_rook_user(admin):
            with self.assertRaises(HTTPException) as caught:
                await auth_utils.check_ai_access(username)

        self.assertEqual(caught.exception.detail['code'], 'rook_ai_consent_required')
        self.assertEqual(self.usage.calls, [])

    async def test_current_version_grant_allows_access(self):
        self.users.documents['alice']['rook_ai_consent'] = {
            'granted': True,
            'policy_version': 'rook-ai-test-v1',
            'updated_at': '2026-11-14T12:00:00+00:00',
        }

        self.assertTrue(await auth_utils.check_ai_access('alice'))
        status = await auth_utils.get_ai_consent_status(self.account)
        self.assertTrue(status['granted'])
        self.assertTrue(status['required'])

    async def test_old_policy_grant_does_not_carry_forward(self):
        self.users.documents['alice']['rook_ai_consent'] = {
            'granted': True,
            'policy_version': 'rook-ai-old-v0',
            'updated_at': '2026-01-01T00:00:00+00:00',
        }

        status = await auth_utils.get_ai_consent_status(self.account)

        self.assertFalse(status['granted'])
        self.assertIsNone(status['updated_at'])
        with self.assertRaises(HTTPException):
            await auth_utils.check_ai_access('alice')

    async def test_missing_choice_is_always_denied_even_without_a_quota(self):
        status = await auth_utils.get_ai_consent_status(self.account)
        self.assertTrue(status['required'])
        self.assertFalse(status['granted'])
        with self.assertRaises(HTTPException) as denied:
            await auth_utils.check_ai_access('alice')
        self.assertEqual(denied.exception.status_code, 403)

    async def test_malformed_records_cannot_count_as_a_real_grant(self):
        version = auth_utils.AI_CONSENT_POLICY_VERSION
        for raw in ('false', 1, True, ['bad'], {'policy_version': version},
                    *({'policy_version': version, 'granted': value}
                      for value in ('false', 'true', 1, -1, [], {}, [True], None))):
            with self.subTest(record=raw):
                self.users.documents['alice']['rook_ai_consent'] = raw
                status = await auth_utils.get_ai_consent_status(self.account)
                self.assertFalse(status['granted'])
                with self.assertRaises(HTTPException) as denied:
                    await auth_utils.check_ai_access('alice')
                self.assertEqual(denied.exception.status_code, 403)

    async def test_revocation_and_account_isolation_apply_to_the_next_attempt(self):
        await auth_routes.update_rook_ai_consent(RookAiConsentUpdate(granted=True), self.response, self.account)
        self.assertTrue(await auth_utils.check_ai_access('alice'))
        bob = auth_utils.SessionAccount('bob', 'id-bob', None, True, 'record-b')
        async for username in auth_utils.get_rook_user(bob):
            with self.assertRaises(HTTPException) as denied:
                await auth_utils.check_ai_access(username)
            self.assertEqual(denied.exception.status_code, 403)
        await auth_routes.update_rook_ai_consent(RookAiConsentUpdate(granted=False), self.response, self.account)
        with self.assertRaises(HTTPException):
            await auth_utils.check_ai_access('alice')

    async def test_update_can_only_change_the_authenticated_account(self):
        result = await auth_routes.update_rook_ai_consent(
            RookAiConsentUpdate(granted=True), self.response, self.account,
        )

        self.assertTrue(result['granted'])
        self.assertEqual(self.users.update_calls[0][0], {
            '_id': 'record-a', 'username': 'alice', 'token_version': {'$eq': 2},
        })
        self.assertEqual(self.response.headers['cache-control'], 'no-store')
        self.assertEqual(self.users.find_calls, [])
        self.assertEqual(set(result), {'granted', 'required', 'policy_version', 'updated_at'})
        response = Response()
        self.assertEqual(await auth_routes.get_rook_ai_consent(response, self.account), result)
        self.assertEqual(response.headers['cache-control'], 'no-store')
        self.assertIn('rook_ai_consent', self.users.documents['alice'])
        self.assertNotIn('rook_ai_consent', self.users.documents['bob'])

        revoked = await auth_routes.update_rook_ai_consent(
            RookAiConsentUpdate(granted=False), self.response, self.account,
        )
        self.assertFalse(revoked['granted'])

    async def test_missing_account_is_not_created_by_consent_update(self):
        with self.assertRaises(HTTPException) as caught:
            await auth_routes.update_rook_ai_consent(
                RookAiConsentUpdate(granted=True),
                self.response, self.account._replace(username='missing-user'),
            )

        self.assertEqual(caught.exception.status_code, 401)

    async def test_stale_sign_in_cannot_read_grant_or_withdraw_a_choice(self):
        for account in (
            self.account._replace(record_id='former-owner'),
            self.account._replace(credential_revision=1),
            self.account._replace(record_id=None),
        ):
            with self.subTest(account=account):
                original = deepcopy(self.users.documents)
                with self.assertRaises(HTTPException) as read:
                    await auth_routes.get_rook_ai_consent(self.response, account)
                self.assertEqual(read.exception.status_code, 401)
                for granted in (True, False):
                    with self.assertRaises(HTTPException) as write:
                        await auth_routes.update_rook_ai_consent(
                            RookAiConsentUpdate(granted=granted), self.response, account,
                        )
                    self.assertEqual(write.exception.status_code, 401)
                self.assertEqual(self.users.documents, original)

    async def test_legacy_account_can_still_choose_until_its_session_changes(self):
        self.users.documents['alice'].pop('token_version')
        account = self.account._replace(credential_revision=None)
        result = await auth_routes.update_rook_ai_consent(
            RookAiConsentUpdate(granted=False), self.response, account,
        )
        self.assertFalse(result['granted'])
        self.users.documents['alice']['token_version'] = 1
        with self.assertRaises(HTTPException) as expired:
            await auth_routes.get_rook_ai_consent(self.response, account)
        self.assertEqual(expired.exception.status_code, 401)

    def test_consent_payload_requires_a_real_boolean(self):
        with self.assertRaises(ValidationError):
            RookAiConsentUpdate(granted='true')

    async def test_declining_ai_keeps_local_character_template_matching_available(self):
        async def _templates(_ruleset_id):
            return [{
                'id': 'local-fighter',
                'name': 'Local Fighter',
                'pitch': 'A reliable front-line hero.',
                'character_class': 'Fighter',
                'race': 'Human',
                'playstyle_tags': ['frontline', 'tank'],
            }]

        async def _consent_denied(_username, _feature='ai'):
            raise HTTPException(
                status_code=403,
                detail={'code': 'rook_ai_consent_required'},
            )

        character_templates._get_templates = _templates
        character_templates.get_llm_api_key = lambda _provider: 'configured-test-key'
        character_templates.check_ai_access = _consent_denied

        result = await character_templates.ai_match_template(
            TemplateMatchRequest(description='frontline tank'),
            username='alice',
        )

        self.assertEqual(result['best_match']['id'], 'local-fighter')
        self.assertIn('Playstyle tags', result['rationale'])


if __name__ == '__main__':
    unittest.main()
