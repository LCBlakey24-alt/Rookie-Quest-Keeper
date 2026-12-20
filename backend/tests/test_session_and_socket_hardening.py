"""Session versions, live-socket tracking and message limits."""
import asyncio
import secrets
import importlib.util
import json
import os
import re
import sys
import types
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import jwt
import pytest
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials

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

from utils import auth as auth_utils  # noqa: E402
from utils.ws_manager import ConnectionManager  # noqa: E402
from utils.ws_messages import (  # noqa: E402
    GM_ONLY_MESSAGE_TYPES,
    MAX_CLIENT_MESSAGE_CHARS,
    parse_client_message,
)

try:
    import resend  # noqa: F401
except ImportError:
    sys.modules['resend'] = types.SimpleNamespace(
        api_key=None, Emails=types.SimpleNamespace(send=lambda params: None)
    )


def _route_module(name):
    spec = importlib.util.spec_from_file_location(f'hardening_{name}', ROOT / 'routes' / f'{name}.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def run(coro):
    return asyncio.run(coro)


def _claims(token):
    return jwt.decode(token, auth_utils.JWT_SECRET, algorithms=[auth_utils.JWT_ALGORITHM])


def _credentials(token):
    return HTTPAuthorizationCredentials(scheme='Bearer', credentials=token)


def _users_db(user):
    return SimpleNamespace(users=SimpleNamespace(find_one=AsyncMock(return_value=user)))


# --- Session versions ---------------------------------------------------------------------

def test_tokens_carry_the_session_version():
    assert _claims(auth_utils.create_token('Rook'))['tv'] == 0
    assert _claims(auth_utils.create_token('Rook', 3))['tv'] == 3
    assert auth_utils.session_version(None) == 0
    assert auth_utils.session_version({'token_version': '2'}) == 2


def test_session_follows_the_account_record_across_credential_changes():
    original = {'username': 'TestReader', 'id': 'original', 'token_version': 2}
    replacement = {**original, 'id': 'replacement'}
    for version in (2, 3):
        session = auth_utils.create_user_token(original, version)
        with patch.object(auth_utils, 'db', _users_db({**original, 'token_version': version})):
            assert run(auth_utils.get_current_user(_credentials(session))) == original['username']
        with patch.object(auth_utils, 'db', _users_db({**replacement, 'token_version': version})):
            with pytest.raises(HTTPException) as expired:
                run(auth_utils.get_current_user(_credentials(session)))
            assert expired.value.status_code == 401


def test_new_accounts_require_bound_sessions_while_existing_sign_ins_keep_working():
    legacy = auth_utils.create_token('TestReader')
    original = {'username': 'TestReader', 'id': 'existing', 'created_at': '2020-01-01T00:00:00+00:00'}
    with patch.object(auth_utils, 'db', _users_db(original)):
        assert run(auth_utils.get_current_user(_credentials(legacy))) == original['username']
    with patch.object(auth_utils, 'db', _users_db({**original, 'session_identity_required': True})):
        with pytest.raises(HTTPException) as expired:
            run(auth_utils.get_current_user(_credentials(legacy)))
        assert expired.value.status_code == 401
        current = auth_utils.create_user_token(original)
        assert run(auth_utils.get_current_user(_credentials(current))) == original['username']


def test_legacy_session_cannot_predate_the_account_it_opens():
    now = auth_utils.datetime.now(auth_utils.timezone.utc)
    legacy = auth_utils.create_token('TestReader')
    account = {'username': 'TestReader', 'created_at': (now + auth_utils.timedelta(seconds=5)).isoformat()}
    with patch.object(auth_utils, 'db', _users_db(account)):
        with pytest.raises(HTTPException) as expired:
            run(auth_utils.get_current_user(_credentials(legacy)))
        assert expired.value.status_code == 401


def test_bound_session_cannot_fall_back_to_a_legacy_account():
    session = auth_utils.create_user_token({'username': 'TestReader', 'id': 'original'})
    with patch.object(auth_utils, 'db', _users_db({'username': 'TestReader'})):
        with pytest.raises(HTTPException) as expired:
            run(auth_utils.get_current_user(_credentials(session)))
        assert expired.value.status_code == 401


def test_token_from_before_a_password_change_is_rejected():
    old_token = auth_utils.create_token('Rook', 0)
    with patch.object(auth_utils, 'db', _users_db({'username': 'Rook', 'token_version': 1})):
        with pytest.raises(HTTPException) as expired:
            run(auth_utils.get_current_user(_credentials(old_token)))
    assert expired.value.status_code == 401


def test_current_and_legacy_tokens_still_work():
    with patch.object(auth_utils, 'db', _users_db({'username': 'Rook', 'token_version': 2})):
        assert run(auth_utils.get_current_user(_credentials(auth_utils.create_token('Rook', 2)))) == 'Rook'

    legacy = jwt.encode({'sub': 'Rook'}, auth_utils.JWT_SECRET, algorithm=auth_utils.JWT_ALGORITHM)
    with patch.object(auth_utils, 'db', _users_db({'username': 'Rook'})):
        assert run(auth_utils.get_current_user(_credentials(legacy))) == 'Rook'


def test_changing_password_signs_out_other_sessions_but_not_this_one():
    auth_routes = _route_module('auth')
    from models import ChangePasswordRequest

    users = SimpleNamespace(
        find_one=AsyncMock(return_value={'username': 'Rook', 'password_hash': 'old', 'token_version': 4}),
        update_one=AsyncMock(return_value=SimpleNamespace(matched_count=1)),
    )
    with patch.object(auth_routes, 'db', SimpleNamespace(users=users)), \
         patch.object(auth_routes, 'verify_password', return_value=True), \
         patch.object(auth_routes, 'hash_password', return_value='new-hash'):
        result = run(auth_routes.change_password(
            ChangePasswordRequest(current_password='old-password', new_password='new-password-1'),
            current_username='Rook',
        ))

    query, update = users.update_one.await_args.args
    assert query == {'username': 'Rook', 'password_hash': 'old', 'token_version': 4}
    assert update == {'$set': {'password_hash': 'new-hash', 'token_version': 5}}
    assert _claims(result['token'])['tv'] == 5
    assert _claims(result['token'])['sub'] == 'Rook'


def test_overlapping_password_changes_cannot_overwrite_each_other_or_reuse_a_session_version():
    auth_routes = _route_module('auth')
    from models import ChangePasswordRequest

    async def exercise():
        user = {'username': 'Rook', 'password_hash': 'old', 'token_version': 4}
        both_read = asyncio.Event()
        reads = 0

        async def find_one(_query):
            nonlocal reads
            snapshot = user.copy()
            reads += 1
            if reads == 2:
                both_read.set()
            await both_read.wait()
            return snapshot

        async def update_one(query, update):
            if any(user.get(key) != value for key, value in query.items()):
                return SimpleNamespace(matched_count=0)
            user.update(update['$set'])
            return SimpleNamespace(matched_count=1)

        users = SimpleNamespace(find_one=find_one, update_one=update_one)
        with patch.object(auth_routes, 'db', SimpleNamespace(users=users)), \
             patch.object(auth_routes, 'verify_password', return_value=True), \
             patch.object(auth_routes, 'hash_password', side_effect=lambda password: password), \
             patch.object(auth_routes, 'end_live_sessions', new_callable=AsyncMock):
            results = await asyncio.gather(*[
                auth_routes.change_password(
                    ChangePasswordRequest(current_password='old-password', new_password=new_password),
                    current_username='Rook',
                ) for new_password in ['new-password-1', 'new-password-2']
            ], return_exceptions=True)

        successful = [result for result in results if isinstance(result, dict)]
        rejected = [result for result in results if isinstance(result, HTTPException)]
        assert len(successful) == len(rejected) == 1
        assert rejected[0].status_code == 401
        assert user['token_version'] == _claims(successful[0]['token'])['tv'] == 5

    run(exercise())


@pytest.mark.parametrize('legacy_version, expected_version', [(None, 1), ('2', 3)])
def test_password_change_supports_legacy_session_versions(legacy_version, expected_version):
    auth_routes = _route_module('auth')
    from models import ChangePasswordRequest

    user = {'username': 'Rook', 'password_hash': 'old'}
    if legacy_version is not None:
        user['token_version'] = legacy_version
    users = SimpleNamespace(
        find_one=AsyncMock(return_value=user),
        update_one=AsyncMock(return_value=SimpleNamespace(matched_count=1)),
    )
    with patch.object(auth_routes, 'db', SimpleNamespace(users=users)), \
         patch.object(auth_routes, 'verify_password', return_value=True), \
         patch.object(auth_routes, 'hash_password', return_value='new-hash'), \
         patch.object(auth_routes, 'end_live_sessions', new_callable=AsyncMock):
        result = run(auth_routes.change_password(
            ChangePasswordRequest(current_password='old-password', new_password='new-password-1'),
            current_username='Rook',
        ))
    query = users.update_one.await_args.args[0]
    assert query['token_version'] == (legacy_version if legacy_version is not None else {'$exists': False})
    assert _claims(result['token'])['tv'] == expected_version


def test_missing_email_provider_reports_outage_for_every_address():
    auth_routes = _route_module('auth')
    from models import ForgotPasswordRequest

    users = SimpleNamespace(find_one=AsyncMock())
    with patch.object(auth_routes, 'EMAIL_DELIVERY_CONFIGURED', False), \
         patch.object(auth_routes, 'db', SimpleNamespace(users=users)):
        with pytest.raises(HTTPException) as missing:
            run(auth_routes.forgot_password(ForgotPasswordRequest(email='player@example.com')))
    assert missing.value.status_code == 503
    users.find_one.assert_not_awaited()


def test_failed_recovery_send_does_not_invalidate_previous_good_link():
    auth_routes = _route_module('auth')
    from models import ForgotPasswordRequest

    users = SimpleNamespace(find_one=AsyncMock(return_value={'email': 'player@example.com', '_id': 'original'}))
    resets = SimpleNamespace(
        insert_one=AsyncMock(),
        delete_one=AsyncMock(),
        delete_many=AsyncMock(),
    )
    with patch.object(auth_routes, 'EMAIL_DELIVERY_CONFIGURED', True), \
         patch.object(auth_routes, 'db', SimpleNamespace(users=users, password_resets=resets)), \
         patch.object(auth_routes.resend.Emails, 'send', side_effect=RuntimeError('provider down')):
        response = run(auth_routes.forgot_password(ForgotPasswordRequest(email='player@example.com')))

    assert response['message'].startswith('If an account exists')
    resets.insert_one.assert_awaited_once()
    resets.delete_one.assert_awaited_once()
    assert resets.delete_one.await_args.args[0] == {'_id': resets.insert_one.await_args.args[0]['_id']}
    resets.delete_many.assert_not_awaited()


def test_accepted_recovery_send_retires_only_older_links():
    auth_routes = _route_module('auth')
    from models import ForgotPasswordRequest

    users = SimpleNamespace(find_one=AsyncMock(return_value={'email': 'player@example.com', '_id': 'original'}))
    resets = SimpleNamespace(
        insert_one=AsyncMock(),
        delete_one=AsyncMock(),
        delete_many=AsyncMock(),
    )
    with patch.object(auth_routes, 'EMAIL_DELIVERY_CONFIGURED', True), \
         patch.object(auth_routes, 'APP_URL', 'https://rookiequestkeeper.com/'), \
         patch.object(auth_routes, 'db', SimpleNamespace(users=users, password_resets=resets)), \
         patch.object(auth_routes.resend.Emails, 'send', return_value={'id': 'provider-message-id'}) as sender:
        response = run(auth_routes.forgot_password(ForgotPasswordRequest(email='Player@Example.com')))

    assert response['message'].startswith('If an account exists')
    inserted = resets.insert_one.await_args.args[0]
    assert inserted['email'] == 'player@example.com'
    assert 'token' not in inserted and inserted['account_id'] == 'original'
    html = sender.call_args.args[0]['html']
    match = re.search(r'https://rookiequestkeeper\.com/reset-password#token=([A-Za-z0-9_-]+)', html)
    assert match is not None
    assert 'reset-password?token=' not in html
    assert match.group(1) not in str(inserted)
    assert auth_routes._reset_id(match.group(1)) == inserted['_id']
    resets.delete_one.assert_not_awaited()
    resets.delete_many.assert_awaited_once_with({
        'email': 'player@example.com', 'account_id': 'original', 'token_version': None, 'email_revision': None,
        'created_at': {'$lt': inserted['created_at']},
    })


def test_overlapping_recovery_sends_leave_the_newest_link_usable():
    auth_routes = _route_module('auth')
    from models import ForgotPasswordRequest

    async def exercise():
        records = []
        both_sending = asyncio.Event()
        first_can_finish = asyncio.Event()
        calls = 0

        async def insert_one(record):
            records.append(record.copy())

        async def delete_many(query):
            cutoff = query['created_at']['$lt']
            records[:] = [record for record in records if record['created_at'] >= cutoff]

        async def send(_sender, _params):
            nonlocal calls
            calls += 1
            if calls == 1:
                await both_sending.wait()
                await first_can_finish.wait()
            else:
                both_sending.set()
            return {'id': 'accepted'}

        resets = SimpleNamespace(insert_one=insert_one, delete_many=delete_many, delete_one=AsyncMock())
        users = SimpleNamespace(find_one=AsyncMock(return_value={'email': 'player@example.com', '_id': 'original'}))
        with patch.object(auth_routes, 'EMAIL_DELIVERY_CONFIGURED', True), \
             patch.object(auth_routes, 'db', SimpleNamespace(users=users, password_resets=resets)), \
             patch.object(auth_routes, 'run_in_threadpool', side_effect=send), \
             patch.object(auth_routes.secrets, 'token_urlsafe', side_effect=['older', 'newer']):
            request = ForgotPasswordRequest(email='player@example.com')
            older = asyncio.create_task(auth_routes.forgot_password(request))
            newer = asyncio.create_task(auth_routes.forgot_password(request))
            await newer
            first_can_finish.set()
            await older

        assert [record['_id'] for record in records] == [auth_routes._reset_id('newer')]

    run(exercise())


def test_unknown_recovery_email_never_sends_email():
    auth_routes = _route_module('auth')
    from models import ForgotPasswordRequest

    users = SimpleNamespace(find_one=AsyncMock(return_value=None))
    resets = SimpleNamespace(insert_one=AsyncMock())
    with patch.object(auth_routes, 'EMAIL_DELIVERY_CONFIGURED', True), \
         patch.object(auth_routes, 'db', SimpleNamespace(users=users, password_resets=resets)), \
         patch.object(auth_routes.resend.Emails, 'send') as sender:
        response = run(auth_routes.forgot_password(ForgotPasswordRequest(email='unknown@example.com')))
    assert response['message'].startswith('If an account exists')
    resets.insert_one.assert_not_awaited()
    sender.assert_not_called()


def _issued_link(**fields):
    return {
        'account_id': 'original', 'email': 'rook@example.com', 'token_version': None, 'email_revision': None,
        'expires_at': '2999-01-01T00:00:00+00:00', **fields,
    }


def test_password_reset_signs_out_every_session():
    auth_routes = _route_module('auth')
    from models import ResetPasswordRequest

    resets = SimpleNamespace(
        find_one_and_delete=AsyncMock(return_value=_issued_link()),
    )
    users = SimpleNamespace(update_one=AsyncMock(return_value=SimpleNamespace(matched_count=1)))
    with patch.object(auth_routes, 'db', SimpleNamespace(users=users, password_resets=resets)), \
         patch.object(auth_routes, 'hash_password', return_value='new-hash'):
        run(auth_routes.reset_password(ResetPasswordRequest(token=secrets.token_urlsafe(32), new_password=secrets.token_urlsafe(24))))

    _query, update = users.update_one.await_args.args
    assert update == [{'$set': {
        'password_hash': {'$literal': 'new-hash'},
        'password_login_enabled': True,
        'token_version': {'$add': [
            {'$convert': {'input': '$token_version', 'to': 'long', 'onError': 0, 'onNull': 0}}, 1,
        ]},
    }}]


@pytest.mark.parametrize('version, expected', [
    ('2', 3), (2, 3), (None, 1), ('invalid', 1), ('missing', 1),
])
def test_password_reset_supports_legacy_session_versions(version, expected):
    auth_routes = _route_module('auth')
    from models import ResetPasswordRequest

    user = {'email': 'rook@example.com', 'token_version': version}
    if version == 'missing':
        del user['token_version']
    resets = SimpleNamespace(find_one_and_delete=AsyncMock(return_value=_issued_link(token_version=user.get('token_version'))))

    async def atomic_update(query, pipeline):
        assert query == {
            '_id': 'original', 'email': user['email'], 'token_version': {'$eq': user.get('token_version')},
            'email_revision': {'$eq': None},
        }
        fields = pipeline[0]['$set']
        # Evaluate the supported aggregation expressions against the value at
        # update time, as MongoDB does for an atomic pipeline update.
        convert, increment = fields['token_version']['$add']
        assert convert['$convert']['input'] == '$token_version'
        try:
            current = int(user.get('token_version'))
        except (ValueError, TypeError):
            current = convert['$convert']['onError']
        user.update({
            'token_version': current + increment,
            'password_hash': fields['password_hash']['$literal'],
            'password_login_enabled': fields['password_login_enabled'],
        })
        return SimpleNamespace(matched_count=1)

    users = SimpleNamespace(update_one=AsyncMock(side_effect=atomic_update), find_one=AsyncMock(return_value=None))
    with patch.object(auth_routes, 'db', SimpleNamespace(users=users, password_resets=resets)), \
         patch.object(auth_routes, 'hash_password', return_value='$2b$example'):
        assert run(auth_routes.reset_password(ResetPasswordRequest(token=secrets.token_urlsafe(32), new_password=secrets.token_urlsafe(24))))['message'] == 'Password reset successful'
    assert user['token_version'] == expected
    assert user['password_hash'] == '$2b$example'
    assert user['password_login_enabled'] is True



def test_password_reset_token_is_consumed_once_even_for_repeated_requests():
    auth_routes = _route_module('auth')
    from models import ResetPasswordRequest

    record = _issued_link()
    resets = SimpleNamespace(find_one_and_delete=AsyncMock(side_effect=[record, None]))
    users = SimpleNamespace(update_one=AsyncMock(return_value=SimpleNamespace(matched_count=1)))
    request = ResetPasswordRequest(token=secrets.token_urlsafe(32), new_password=secrets.token_urlsafe(24))

    with patch.object(auth_routes, 'db', SimpleNamespace(users=users, password_resets=resets)), \
         patch.object(auth_routes, 'hash_password', return_value='new-hash'):
        assert run(auth_routes.reset_password(request))['message'] == 'Password reset successful'
        with pytest.raises(HTTPException) as consumed:
            run(auth_routes.reset_password(request))
    assert consumed.value.status_code == 400
    assert resets.find_one_and_delete.await_count == 2
    resets.find_one_and_delete.assert_awaited_with({'_id': auth_routes._reset_id(request.token)})
    users.update_one.assert_awaited_once()


@pytest.mark.parametrize('key,value', [
    ('_id', 'reassigned'), ('email', 'changed@example.com'), ('token_version', 5), ('email_revision', 'restored'),
])
def test_newer_credentials_or_different_account_cannot_receive_a_reset(key, value):
    auth_routes = _route_module('auth')
    from models import ResetPasswordRequest

    stored = _issued_link(token_version=4, email_revision='at-issue')
    resets = SimpleNamespace(find_one_and_delete=AsyncMock(return_value=stored))
    current = {'_id': 'original', 'email': stored['email'], 'token_version': 4, 'email_revision': 'at-issue', key: value}

    async def guarded_update(criteria, _update):
        matches = all(current[k] == (v['$eq'] if isinstance(v, dict) else v) for k, v in criteria.items())
        return SimpleNamespace(matched_count=int(matches))

    users = SimpleNamespace(update_one=AsyncMock(side_effect=guarded_update))
    request = ResetPasswordRequest(token=secrets.token_urlsafe(32), new_password=secrets.token_urlsafe(24))
    with patch.object(auth_routes, 'db', SimpleNamespace(users=users, password_resets=resets)), \
         patch.object(auth_routes, 'hash_password', return_value='unused'), \
         patch.object(auth_routes, 'end_live_sessions', new_callable=AsyncMock) as end:
        with pytest.raises(HTTPException) as rejected:
            run(auth_routes.reset_password(request))
    assert rejected.value.status_code == 400
    users.update_one.assert_awaited_once()
    end.assert_not_awaited()


@pytest.mark.parametrize('record', [
    {'email': 'rook@example.com', 'expires_at': '2999-01-01T00:00:00+00:00'},
    _issued_link(expires_at='invalid'), _issued_link(expires_at='2999-01-01'), _issued_link(account_id=None),
])
def test_reset_requires_a_bound_account_and_valid_aware_expiry(record):
    auth_routes = _route_module('auth')
    from models import ResetPasswordRequest

    resets = SimpleNamespace(find_one_and_delete=AsyncMock(return_value=record))
    users = SimpleNamespace(update_one=AsyncMock())
    request = ResetPasswordRequest(token=secrets.token_urlsafe(32), new_password=secrets.token_urlsafe(24))
    with patch.object(auth_routes, 'db', SimpleNamespace(users=users, password_resets=resets)):
        with pytest.raises(HTTPException) as rejected:
            run(auth_routes.reset_password(request))
    assert rejected.value.status_code == 400
    users.update_one.assert_not_awaited()


def test_email_update_requires_a_confirmed_match_on_the_authenticated_record():
    auth_routes = _route_module('auth')
    from models import UpdateAccountRequest

    account = auth_utils.SessionAccount('Keeper', 'public-id', None, True, 'record', '3')
    request = UpdateAccountRequest(email='New@example.com')
    users = SimpleNamespace(find_one=AsyncMock(return_value=None),
                            update_one=AsyncMock(return_value=SimpleNamespace(matched_count=0)))
    with patch.object(auth_routes, 'db', SimpleNamespace(users=users)):
        with pytest.raises(HTTPException) as rejected:
            run(auth_routes.update_me(request, account))
        assert rejected.value.status_code == 401
        criteria, pipeline = users.update_one.await_args.args
        assert criteria == {'_id': 'record', 'username': 'Keeper', 'token_version': {'$eq': '3'}}
        sets = pipeline[0]['$set']
        assert sets['email'] == {'$literal': 'new@example.com'}
        condition, unchanged, fresh = sets['email_revision']['$cond']
        assert condition == {'$eq': ['$email', sets['email']]}
        assert unchanged == '$email_revision' and fresh
        users.update_one.return_value = SimpleNamespace(matched_count=1)
        assert run(auth_routes.update_me(request, account))['email'] == 'new@example.com'
        users.update_one.side_effect = auth_routes.DuplicateKeyError('duplicate')
        with pytest.raises(HTTPException) as duplicate:
            run(auth_routes.update_me(request, account))
        assert duplicate.value.status_code == 400


def test_expired_password_reset_token_cannot_change_password():
    auth_routes = _route_module('auth')
    from models import ResetPasswordRequest

    resets = SimpleNamespace(find_one_and_delete=AsyncMock(return_value=_issued_link(expires_at='2000-01-01T00:00:00+00:00')))
    users = SimpleNamespace(update_one=AsyncMock())
    with patch.object(auth_routes, 'db', SimpleNamespace(users=users, password_resets=resets)):
        with pytest.raises(HTTPException) as expired:
            run(auth_routes.reset_password(ResetPasswordRequest(token=secrets.token_urlsafe(32), new_password=secrets.token_urlsafe(24))))
    assert expired.value.status_code == 400
    users.update_one.assert_not_awaited()


def test_token_of_deleted_account_cannot_report_a_successful_reset():
    auth_routes = _route_module('auth')
    from models import ResetPasswordRequest

    resets = SimpleNamespace(find_one_and_delete=AsyncMock(return_value=_issued_link(email='missing@example.com')))
    users = SimpleNamespace(update_one=AsyncMock(return_value=SimpleNamespace(matched_count=0)))
    with patch.object(auth_routes, 'db', SimpleNamespace(users=users, password_resets=resets)), \
         patch.object(auth_routes, 'hash_password', return_value='new-hash'):
        with pytest.raises(HTTPException) as missing:
            run(auth_routes.reset_password(ResetPasswordRequest(token=secrets.token_urlsafe(32), new_password=secrets.token_urlsafe(24))))
    assert missing.value.status_code == 400


def test_rule_system_lookup_treats_the_name_as_text():
    campaigns = SimpleNamespace(find_one=AsyncMock(return_value={'id': 'c1', 'system': 'D&D (5e)+'}))
    systems = SimpleNamespace(find_one=AsyncMock(return_value=None))
    with patch.object(auth_utils, 'db', SimpleNamespace(campaigns=campaigns, rule_systems=systems)):
        run(auth_utils.get_campaign_rule_system('c1'))
    first_query = systems.find_one.await_args_list[0].args[0]
    assert first_query['name']['$regex'] == r'D\&D\ \(5e\)\+'


def test_ai_routes_do_not_echo_exception_text():
    # Provider errors can include request details or partial keys; they are
    # logged server-side and players see a plain retry message instead.
    source = (ROOT / 'routes' / 'ai.py').read_text()
    assert re.search(r'detail=f"[^"]*\{(str\()?e\)?\}', source) is None


# --- Live sockets -------------------------------------------------------------------------

class FakeSocket:
    def __init__(self, name, fail=False):
        self.name = name
        self.fail = fail
        self.sent = []

    async def accept(self):
        return None

    async def send_json(self, message):
        if self.fail:
            raise RuntimeError('closed')
        self.sent.append(message)

    def __repr__(self):
        return f'<FakeSocket {self.name}>'


def test_closing_one_of_the_gms_windows_keeps_them_in_the_campaign():
    manager = ConnectionManager()
    gm_screen, display, player = FakeSocket('gm'), FakeSocket('display'), FakeSocket('player')

    run(manager.connect(player, 'Pip', 'c1'))
    run(manager.connect(gm_screen, 'GM', 'c1'))
    run(manager.connect(display, 'GM', 'c1'))

    joins = [m for m in player.sent if m['type'] == 'user_joined']
    assert [m['user_id'] for m in joins] == ['GM']  # second GM window is not a new arrival

    assert manager.disconnect(display, 'GM', 'c1') is False
    assert manager.get_campaign_users('c1') == {'GM', 'Pip'}

    run(manager.send_to_user('GM', {'type': 'ping'}))
    assert gm_screen.sent[-1] == {'type': 'ping'}

    assert manager.disconnect(gm_screen, 'GM', 'c1') is True
    assert manager.get_campaign_users('c1') == {'Pip'}


def test_dead_sockets_are_dropped_on_broadcast():
    manager = ConnectionManager()
    alive, dead = FakeSocket('alive'), FakeSocket('dead', fail=True)
    run(manager.connect(alive, 'Pip', 'c1'))
    run(manager.connect(dead, 'Quill', 'c1'))
    run(manager.broadcast_to_campaign('c1', {'type': 'dice_roll'}))
    assert manager.get_campaign_users('c1') == {'Pip'}
    assert 'Quill' not in manager.user_sockets


def test_socket_messages_are_size_capped_json_objects():
    assert parse_client_message(json.dumps({'type': 'ping'})) == {'type': 'ping'}
    assert parse_client_message('not json') is None
    assert parse_client_message('[1, 2]') is None
    assert parse_client_message(None) is None
    huge = json.dumps({'type': 'chat_message', 'message': 'x' * MAX_CLIENT_MESSAGE_CHARS})
    assert parse_client_message(huge) is None
    assert GM_ONLY_MESSAGE_TYPES == {'map_update', 'initiative_update'}
