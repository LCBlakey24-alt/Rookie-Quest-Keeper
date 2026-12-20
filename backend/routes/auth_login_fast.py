"""Focused authentication routes for fast password and Google sign-in.

The legacy auth router retains registration, recovery and account management.
This module owns POST /auth/login and POST /auth/google so sign-in uses indexed
Mongo queries and keeps CPU/network-heavy verification outside the async loop.
"""
import os
import re
import secrets
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, StrictBool
from pymongo.errors import DuplicateKeyError
from starlette.concurrency import run_in_threadpool

from config import db
from models import UserLogin, TokenResponse
from utils.auth import create_user_token, hash_password, verify_password
from utils.admin_identity import USERNAME_UNAVAILABLE, is_admin_username, username_is_available
from utils.site_settings import require_signups_enabled
from utils.registration_age import require_public_adult_attestation, adult_attestation_record

router = APIRouter()
AUTH_LOGIN_ROUTE_KEY = ('POST', '/auth/login')
GOOGLE_CLIENT_ID = os.environ.get('GOOGLE_CLIENT_ID', '').strip()
SAFE_USERNAME_RE = re.compile(r'^[A-Za-z0-9_-]{3,24}$')


class GoogleLoginRequest(BaseModel):
    credential: str
    username: str | None = None
    # Only used when a NEW account is created; existing logins never ask again.
    adult_self_attested: StrictBool = False


def remove_legacy_auth_login_route(legacy_router) -> int:
    kept = []
    removed = 0
    for route in list(getattr(legacy_router, 'routes', [])):
        path = getattr(route, 'path', '')
        methods = getattr(route, 'methods', set()) or set()
        if any((method, path) == AUTH_LOGIN_ROUTE_KEY for method in methods):
            removed += 1
            continue
        kept.append(route)
    legacy_router.routes[:] = kept
    return removed


def login_lookup_query(user_data: UserLogin) -> dict:
    identifier = (user_data.username or user_data.email or '').strip()
    if not identifier:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail='Invalid credentials')

    candidates = []
    if '@' in identifier:
        lower_identifier = identifier.lower()
        candidates.extend([
            {'email': lower_identifier},
            {'username': identifier},
        ])
        if lower_identifier != identifier:
            candidates.append({'username': lower_identifier})
    else:
        candidates.extend([
            {'username': identifier},
            {'email': identifier.lower()},
        ])

    # Preserve the legacy fallbacks while issuing one indexed $or query.
    unique = []
    seen = set()
    for candidate in candidates:
        marker = tuple(candidate.items())
        if marker not in seen:
            seen.add(marker)
            unique.append(candidate)
    return {'$or': unique}


def normalize_google_username(username: str) -> str:
    normalized = (username or '').strip()
    if not SAFE_USERNAME_RE.fullmatch(normalized):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail='Username must be 3-24 characters and use only letters, numbers, underscores, or hyphens',
        )
    return normalized


def suggest_google_username(email: str) -> str:
    local = (email or '').split('@', 1)[0]
    cleaned = re.sub(r'[^A-Za-z0-9_-]', '', local)[:24]
    if len(cleaned) >= 3:
        return cleaned
    return 'Rookie'


def verify_google_credential(credential: str) -> dict:
    if not GOOGLE_CLIENT_ID:
        raise RuntimeError('Google sign-in is not configured')

    # Google auth pulls in a relatively large dependency tree. Import it only
    # for the minority of requests that actually use Google sign-in so ordinary
    # password logins and cold starts stay lighter.
    from google.auth import exceptions
    from google.auth.transport import requests as google_requests
    from google.oauth2 import id_token as google_id_token

    try:
        return google_id_token.verify_oauth2_token(
            credential,
            google_requests.Request(),
            GOOGLE_CLIENT_ID,
        )
    except exceptions.TransportError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail='Google sign-in is temporarily unavailable. Please try again later.',
        ) from None
    except exceptions.GoogleAuthError:
        raise ValueError('Invalid Google sign-in') from None


def is_google_authoritative_email(claims: dict) -> bool:
    """Call only after verifying the Google token, email and issuer."""
    domain = claims.get('hd')
    return claims['email'].strip().lower().endswith('@gmail.com') or (
        isinstance(domain, str) and bool(domain.strip())
    )


def google_account_changed() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail='Your sign-in details have changed. Start Google sign-in again.',
    )


async def admin_flag(username: str) -> bool:
    return await is_admin_username(username)


async def token_payload(user: dict) -> dict:
    return {
        'token': create_user_token(user),
        'username': user['username'],
        'email': user.get('email'),
        'is_admin': await admin_flag(user['username']),
        'requires_username': False,
    }


@router.post('/auth/login', response_model=TokenResponse)
async def login_fast(user_data: UserLogin):
    user = await db.users.find_one(login_lookup_query(user_data))
    password_hash = (user or {}).get('password_hash')
    if not user or not password_hash:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail='Invalid credentials')

    password_ok = await run_in_threadpool(verify_password, user_data.password, password_hash)
    if not password_ok:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail='Invalid credentials')

    token = create_user_token(user)
    return TokenResponse(
        token=token,
        username=user['username'],
        email=user.get('email'),
        is_admin=await admin_flag(user['username']),
    )


@router.post('/auth/google')
async def login_google(request: GoogleLoginRequest):
    if not GOOGLE_CLIENT_ID:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail='Google sign-in is not configured yet',
        )

    credential = (request.credential or '').strip()
    if not credential:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail='Google credential is required')

    try:
        claims = await run_in_threadpool(verify_google_credential, credential)
    except (ValueError, RuntimeError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail='Google sign-in could not be verified') from None

    subject = claims.get('sub') if isinstance(claims, dict) else None
    email = claims.get('email') if isinstance(claims, dict) else None
    if (not isinstance(subject, str) or not subject.strip()
            or not isinstance(email, str) or not re.fullmatch(r'[^@\s]+@[^@\s]+', email.strip())
            or claims.get('email_verified') is not True):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail='Google sign-in could not be verified')
    google_sub = subject.strip()
    google_email = email.strip().lower()

    # The stable Google subject is the primary external identity. Email is only
    # used to link an existing Rookie account when Google is authoritative for it.
    existing_google_user = await db.users.find_one({'google_sub': google_sub})
    if existing_google_user:
        return await token_payload(existing_google_user)

    authoritative_email = is_google_authoritative_email(claims)
    existing_email_user = await db.users.find_one({'email': google_email})
    if existing_email_user:
        linked_sub = str(existing_email_user.get('google_sub') or '').strip()
        if linked_sub and linked_sub != google_sub:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail='This Rookie Quest account is already linked to another Google account',
            )

        if not authoritative_email:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail='This email already belongs to a Rookie Quest account. Sign in with your password first.',
            )

        # Do not complete a link using a stale email lookup. A concurrent
        # profile change, password reset or link must win over this request.
        try:
            result = await db.users.update_one(
                {
                    '_id': existing_email_user['_id'],
                    'email': google_email,
                    'email_revision': {'$eq': existing_email_user.get('email_revision')},
                    'token_version': {'$eq': existing_email_user.get('token_version')},
                    'google_sub': {'$eq': existing_email_user.get('google_sub')},
                },
                {'$set': {
                    'google_sub': google_sub,
                    'google_email': google_email,
                    'google_linked_at': datetime.now(timezone.utc).isoformat(),
                }},
            )
        except DuplicateKeyError:
            raise google_account_changed() from None
        if result.acknowledged is not True or result.matched_count != 1:
            raise google_account_changed()
        return await token_payload(existing_email_user)

    # Everything below creates a new account, which the admin switch can pause.
    await require_signups_enabled()

    if not request.username:
        return {
            'requires_username': True,
            'email': google_email if authoritative_email else None,
            'suggested_username': suggest_google_username(google_email),
        }

    require_public_adult_attestation(request.adult_self_attested)
    username = normalize_google_username(request.username)
    # Same rule as password sign-up: reserved and existing names are blocked in
    # any letter case.
    if not await username_is_available(username):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=USERNAME_UNAVAILABLE)

    # Keep a random, unknown password hash so existing account-management code
    # remains safe for a Google-only account. A trusted recovery email can still
    # establish a password later through the normal reset flow.
    generated_password = secrets.token_urlsafe(32)
    password_hash = await run_in_threadpool(hash_password, generated_password)

    user_doc = {
        'id': str(uuid.uuid4()),
        'session_identity_required': True,
        'username': username,
        'password_hash': password_hash,
        'google_sub': google_sub,
        'google_email': google_email,
        'auth_provider': 'google',
        'password_login_enabled': False,
        'created_at': datetime.now(timezone.utc).isoformat(),
        **adult_attestation_record(),
    }
    if authoritative_email:
        user_doc['email'] = google_email

    try:
        result = await db.users.insert_one(user_doc)
    except DuplicateKeyError:
        raise google_account_changed() from None
    if result.acknowledged is not True:
        raise google_account_changed()
    return await token_payload(user_doc)
