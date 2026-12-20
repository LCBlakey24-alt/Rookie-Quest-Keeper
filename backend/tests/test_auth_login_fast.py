import asyncio
import importlib.util
import os
from pathlib import Path
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
for key, value in {
    'MONGO_URL': 'mongodb://localhost:27017',
    'DB_NAME': 'rookiequestkeeper_test',
    'JWT_SECRET_KEY': 'unit-test-secret',
    'APP_URL': 'http://localhost:3000',
    'CORS_ORIGINS': 'http://localhost:3000',
    'GOOGLE_CLIENT_ID': 'test-client.apps.googleusercontent.com',
}.items():
    os.environ.setdefault(key, value)


def route_module(name):
    spec = importlib.util.spec_from_file_location('fast_auth_' + name, ROOT / 'routes' / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


login_routes = route_module('auth_login_fast')


class FakeRoute:
    def __init__(self, path, methods):
        self.path = path
        self.methods = set(methods)


class FakeUsers:
    def __init__(self, user):
        self.user = user
        self.queries = []

    async def find_one(self, query):
        self.queries.append(query)
        return self.user


def run(coro):
    return asyncio.run(coro)


class FastLoginTests(unittest.TestCase):
    def test_remover_only_removes_legacy_login(self):
        login = FakeRoute('/auth/login', {'POST'})
        register = FakeRoute('/auth/register', {'POST'})
        me = FakeRoute('/auth/me', {'GET'})
        router = SimpleNamespace(routes=[login, register, me])

        self.assertEqual(login_routes.remove_legacy_auth_login_route(router), 1)
        self.assertEqual(router.routes, [register, me])

    def test_lookup_uses_one_or_query_for_email_or_username(self):
        query = login_routes.login_lookup_query(SimpleNamespace(
            username=' Player@Example.com ', email=None, password='secret'
        ))
        self.assertEqual(query, {'$or': [
            {'email': 'player@example.com'},
            {'username': 'Player@Example.com'},
            {'username': 'player@example.com'},
        ]})

        username_query = login_routes.login_lookup_query(SimpleNamespace(
            username='Rook', email=None, password='secret'
        ))
        self.assertEqual(username_query, {'$or': [
            {'username': 'Rook'},
            {'email': 'rook'},
        ]})

    def test_successful_login_uses_single_lookup_and_threaded_password_check(self):
        users = FakeUsers({
            'username': 'Rook',
            'email': 'rook@example.com',
            'password_hash': 'hash',
        })
        threaded = AsyncMock(return_value=True)

        with patch.object(login_routes, 'db', SimpleNamespace(users=users)), \
             patch.object(login_routes, 'run_in_threadpool', threaded), \
             patch.object(login_routes, 'create_user_token', return_value='token-1'), \
             patch.object(login_routes, 'is_admin_username', AsyncMock(return_value=True)):
            result = run(login_routes.login_fast(SimpleNamespace(
                username='Rook', email=None, password='secret'
            )))

        self.assertEqual(len(users.queries), 1)
        threaded.assert_awaited_once_with(login_routes.verify_password, 'secret', 'hash')
        self.assertEqual(result.token, 'token-1')
        self.assertEqual(result.username, 'Rook')
        self.assertTrue(result.is_admin)

    def test_missing_user_or_bad_password_returns_401(self):
        users = FakeUsers(None)
        threaded = AsyncMock(return_value=True)
        with patch.object(login_routes, 'db', SimpleNamespace(users=users)), \
             patch.object(login_routes, 'run_in_threadpool', threaded):
            with self.assertRaises(HTTPException) as missing:
                run(login_routes.login_fast(SimpleNamespace(
                    username='Missing', email=None, password='secret'
                )))
        self.assertEqual(missing.exception.status_code, 401)
        threaded.assert_not_awaited()

        users = FakeUsers({'username': 'Rook', 'password_hash': 'hash'})
        threaded = AsyncMock(return_value=False)
        with patch.object(login_routes, 'db', SimpleNamespace(users=users)), \
             patch.object(login_routes, 'run_in_threadpool', threaded):
            with self.assertRaises(HTTPException) as rejected:
                run(login_routes.login_fast(SimpleNamespace(
                    username='Rook', email=None, password='wrong'
                )))
        self.assertEqual(rejected.exception.status_code, 401)

    def test_a_child_account_signs_in_with_the_child_claim(self):
        """Minting from the bare username used to drop the claim, so the
        deny-by-default gate would have treated a child as an adult."""
        from utils.child_access import CHILD_ACCOUNT_TYPE, account_type_from_token
        users = FakeUsers({'username': 'kid', 'password_hash': 'hash', 'account_type': 'child', 'token_version': 2})
        with patch.object(login_routes, 'db', SimpleNamespace(users=users)), \
             patch.object(login_routes, 'run_in_threadpool', AsyncMock(return_value=True)), \
             patch.object(login_routes, 'is_admin_username', AsyncMock(return_value=False)):
            result = run(login_routes.login_fast(SimpleNamespace(username='kid', email=None, password='secret')))
        self.assertEqual(account_type_from_token(result.token), CHILD_ACCOUNT_TYPE)

    def test_an_adult_sign_in_has_no_claim(self):
        from utils.child_access import account_type_from_token
        users = FakeUsers({'username': 'Rook', 'password_hash': 'hash'})
        with patch.object(login_routes, 'db', SimpleNamespace(users=users)), \
             patch.object(login_routes, 'run_in_threadpool', AsyncMock(return_value=True)), \
             patch.object(login_routes, 'is_admin_username', AsyncMock(return_value=False)):
            result = run(login_routes.login_fast(SimpleNamespace(username='Rook', email=None, password='secret')))
        self.assertEqual(account_type_from_token(result.token), 'adult')

    def test_google_only_account_does_not_crash_password_login(self):
        users = FakeUsers({'username': 'Rook', 'google_sub': 'google-1'})
        threaded = AsyncMock(return_value=True)

        with patch.object(login_routes, 'db', SimpleNamespace(users=users)), \
             patch.object(login_routes, 'run_in_threadpool', threaded):
            with self.assertRaises(HTTPException) as rejected:
                run(login_routes.login_fast(SimpleNamespace(
                    username='Rook', email=None, password='anything'
                )))

        self.assertEqual(rejected.exception.status_code, 401)
        threaded.assert_not_awaited()


class GoogleLoginTests(unittest.TestCase):
    def setUp(self):
        self.claims = {
            'sub': 'google-sub-123',
            'email': 'rqk.fixture.google.player@gmail.com',
            'email_verified': True,
        }

    def test_existing_google_identity_returns_normal_rookie_session(self):
        users = SimpleNamespace(
            find_one=AsyncMock(return_value={
                '_id': 'mongo-1',
                'username': 'Rook',
                'email': 'rqk.fixture.google.player@gmail.com',
                'google_sub': 'google-sub-123',
            }),
        )
        threaded = AsyncMock(return_value=self.claims)

        with patch.object(login_routes, 'db', SimpleNamespace(users=users)), \
             patch.object(login_routes, 'run_in_threadpool', threaded), \
             patch.object(login_routes, 'create_user_token', return_value='token-google'), \
             patch.object(login_routes, 'GOOGLE_CLIENT_ID', 'test-client.apps.googleusercontent.com'):
            result = run(login_routes.login_google(
                login_routes.GoogleLoginRequest(credential='credential-1')
            ))

        self.assertEqual(result['token'], 'token-google')
        self.assertEqual(result['username'], 'Rook')
        self.assertFalse(result['requires_username'])
        users.find_one.assert_awaited_once_with({'google_sub': 'google-sub-123'})

    def test_first_google_login_requests_rookie_name(self):
        users = SimpleNamespace(find_one=AsyncMock(side_effect=[None, None]))
        threaded = AsyncMock(return_value=self.claims)

        with patch.object(login_routes, 'db', SimpleNamespace(users=users)), \
             patch.object(login_routes, 'run_in_threadpool', threaded), \
             patch.object(login_routes, 'require_signups_enabled', AsyncMock()), \
             patch.object(login_routes, 'GOOGLE_CLIENT_ID', 'test-client.apps.googleusercontent.com'):
            result = run(login_routes.login_google(
                login_routes.GoogleLoginRequest(credential='credential-1')
            ))

        self.assertTrue(result['requires_username'])
        self.assertEqual(result['email'], 'rqk.fixture.google.player@gmail.com')
        self.assertEqual(result['suggested_username'], 'rqkfixturegoogleplayer')

    def test_first_google_login_creates_rookie_account_after_name_choice(self):
        users = SimpleNamespace(
            find_one=AsyncMock(side_effect=[None, None]),
            insert_one=AsyncMock(),
        )
        threaded = AsyncMock(side_effect=[self.claims, 'generated-password-hash'])
        available = AsyncMock(return_value=True)

        with patch.object(login_routes, 'db', SimpleNamespace(users=users)), \
             patch.object(login_routes, 'username_is_available', available), \
             patch.object(login_routes, 'require_signups_enabled', AsyncMock()), \
             patch.object(login_routes, 'run_in_threadpool', threaded), \
             patch.object(login_routes, 'create_user_token', return_value='token-new'), \
             patch.object(login_routes, 'GOOGLE_CLIENT_ID', 'test-client.apps.googleusercontent.com'):
            result = run(login_routes.login_google(
                login_routes.GoogleLoginRequest(
                    credential='credential-1',
                    username='TableRook',
                    adult_self_attested=True,
                )
            ))

        self.assertEqual(result['token'], 'token-new')
        self.assertEqual(result['username'], 'TableRook')
        inserted = users.insert_one.await_args.args[0]
        self.assertTrue(inserted['session_identity_required'])
        self.assertTrue(inserted['id'])
        self.assertEqual(inserted['google_sub'], 'google-sub-123')
        self.assertEqual(inserted['email'], 'rqk.fixture.google.player@gmail.com')
        self.assertEqual(inserted['password_hash'], 'generated-password-hash')
        available.assert_awaited_once_with('TableRook')

    def test_google_sign_up_rejects_taken_or_reserved_name_in_any_case(self):
        users = SimpleNamespace(
            find_one=AsyncMock(side_effect=[None, None]),
            insert_one=AsyncMock(),
        )
        threaded = AsyncMock(return_value=self.claims)

        with patch.object(login_routes, 'db', SimpleNamespace(users=users)), \
             patch.object(login_routes, 'username_is_available', AsyncMock(return_value=False)), \
             patch.object(login_routes, 'require_signups_enabled', AsyncMock()), \
             patch.object(login_routes, 'run_in_threadpool', threaded), \
             patch.object(login_routes, 'GOOGLE_CLIENT_ID', 'test-client.apps.googleusercontent.com'):
            with self.assertRaises(HTTPException) as taken:
                run(login_routes.login_google(
                    login_routes.GoogleLoginRequest(credential='credential-1', username='lcblakey24', adult_self_attested=True)
                ))

        self.assertEqual(taken.exception.status_code, 409)
        users.insert_one.assert_not_awaited()

    def test_google_sign_in_stays_disabled_without_client_id(self):
        with patch.object(login_routes, 'GOOGLE_CLIENT_ID', ''):
            with self.assertRaises(HTTPException) as disabled:
                run(login_routes.login_google(
                    login_routes.GoogleLoginRequest(credential='credential-1')
                ))
        self.assertEqual(disabled.exception.status_code, 503)


if __name__ == '__main__':
    unittest.main()
