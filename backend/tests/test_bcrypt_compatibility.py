"""The bcrypt 5 upgrade must not lock out existing players or consume reset links."""
import asyncio
import os
import secrets
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import bcrypt
import pytest
from fastapi import HTTPException

os.environ.setdefault('MONGO_URL', 'mongodb://localhost:27017')
os.environ.setdefault('DB_NAME', 'keeper_test')
os.environ.setdefault('JWT_SECRET_KEY', secrets.token_urlsafe(32))
os.environ.setdefault('APP_URL', 'http://localhost:3000')
os.environ.setdefault('CORS_ORIGINS', 'http://localhost:3000')

from models import ResetPasswordRequest
from routes import auth
from utils.auth import hash_password, verify_password


def test_legacy_multibyte_sign_in_preserves_the_old_byte_boundary():
    # The last byte bcrypt 4 retained can fall inside a UTF-8 character.
    original = secrets.token_hex(35) + 'a' + '🌙'
    legacy = bcrypt.hashpw(original.encode()[:72], bcrypt.gensalt(4)).decode()
    assert verify_password(original, legacy)
    assert not verify_password('!' + original, legacy)


def test_new_passwords_allow_exactly_72_bytes_and_reject_overflow():
    password = secrets.token_hex(35) + 'é'
    assert verify_password(password, hash_password(password))
    with pytest.raises(HTTPException) as exc:
        hash_password(password + 'a')
    assert exc.value.status_code == 400
    assert '72' in exc.value.detail
    assert password not in exc.value.detail


def test_invalid_new_password_does_not_spend_a_reset_token():
    resets = SimpleNamespace(find_one_and_delete=AsyncMock(return_value=None))
    request = ResetPasswordRequest(token=secrets.token_urlsafe(), new_password=secrets.token_hex(36) + 'a')
    with patch.object(auth, 'db', SimpleNamespace(password_resets=resets)), pytest.raises(HTTPException) as exc:
        asyncio.run(auth.reset_password(request))
    assert exc.value.status_code == 400
    resets.find_one_and_delete.assert_not_awaited()


def test_invalid_hash_fails_closed():
    assert not verify_password(secrets.token_urlsafe(), 'invalid')
