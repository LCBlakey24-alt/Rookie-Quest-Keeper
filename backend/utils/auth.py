"""Authentication and access utilities."""
from contextvars import ContextVar
import re
import jwt
import bcrypt
from datetime import datetime, timezone, timedelta
from typing import Any, AsyncIterator, Dict, NamedTuple, Optional
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials
from config import (
    db, JWT_SECRET, JWT_ALGORITHM, JWT_EXPIRATION_HOURS, security,
    AI_MONTHLY_LIMIT, AI_CONSENT_POLICY_VERSION,
)
from utils.admin_identity import is_admin_username
from utils.rule_visibility import public_rule_systems, unique_rule_id
from utils.character_campaign_link import ACTIVE_LINK_STATUSES
from utils.child_access import ACCOUNT_TYPE_CLAIM, ACCOUNT_TYPE_FIELD, ADULT_ACCOUNT_TYPE


def session_version(user: Optional[dict]) -> int:
    """The user's current session version; bumping it signs out older tokens."""
    try:
        return int((user or {}).get('token_version') or 0)
    except (TypeError, ValueError):
        return 0


def create_token(
    username: str, token_version: int = 0, account_type: Optional[str] = None,
    *, account_id: Optional[str] = None,
) -> str:
    """Mint a session token.

    A child account carries its type as a claim so the access gate can read
    it without a database round trip on every request. The claim is only
    written for child accounts. An absent account-type claim means adult.
    Use the same stable Keeper account id on signup, login and renewal.
    """
    payload = {
        'sub': username,
        'tv': int(token_version or 0),
        'exp': datetime.now(timezone.utc) + timedelta(hours=JWT_EXPIRATION_HOURS),
        'iat': datetime.now(timezone.utc)
    }
    if account_id:
        payload['account_id'] = str(account_id)
    if account_type and account_type != ADULT_ACCOUNT_TYPE:
        payload[ACCOUNT_TYPE_CLAIM] = account_type
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def create_user_token(user: Optional[dict], token_version: Optional[int] = None) -> str:
    """Mint a session token for a stored user record.

    Every sign-in path goes through this, so the account-type claim is
    copied from the record each time. Minting from a bare username (as the
    sign-in routes used to) silently dropped it, and a child account would
    then have been treated as an adult by the access gate.
    """
    user = user or {}
    version = session_version(user) if token_version is None else token_version
    return create_token(user['username'], version, user.get(ACCOUNT_TYPE_FIELD), account_id=user.get('id'))


def verify_token(token: str) -> str:
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        return payload['sub']
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")


def _session_matches_account(payload: Dict[str, Any], user: dict) -> bool:
    """A handle and password version alone do not identify a particular signup."""
    if 'account_id' in payload:
        account_id = payload['account_id']
        return bool(user.get('id')) and isinstance(account_id, str) and account_id == str(user['id'])
    if user.get('session_identity_required'):
        return False

    # Older sessions did not carry the account id. Reject sessions which
    # demonstrably predate the account. JWT timestamps use whole seconds.
    created = user.get('created_at')
    if not created or 'iat' not in payload:
        return True
    if isinstance(created, str):
        try:
            created = datetime.fromisoformat(created.replace('Z', '+00:00'))
        except ValueError:
            return True  # Legacy profile with no usable creation timestamp.
    if not isinstance(created, datetime):
        return True
    if created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    return int(payload['iat']) >= int(created.timestamp())


async def _authenticated_record(token: Optional[str]) -> tuple[dict, dict]:
    """The one session check for every authenticated entry point.

    HTTP requests (via `get_current_user`) and the live campaign WebSocket
    both come through here, so a token revoked by a password change or reset,
    or belonging to a deleted account, is refused the same way everywhere.
    `verify_token` alone only proves the signature and expiry, which is why
    the WebSocket used to accept tokens the HTTP API had already retired.

    Returns the decoded claims and their account projection. Raises 401 with the same messages as before;
    the token itself never appears in an error.
    """
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")
    username = payload.get('sub')
    if not isinstance(username, str) or not username:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")
    user = await db.users.find_one(
        {'username': username},
        {'_id': 1, 'id': 1, 'created_at': 1, 'session_identity_required': 1, 'token_version': 1},
    )
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    # Tokens issued before a password change or reset carry an older
    # version and stop working. Tokens without 'tv' predate this check.
    try:
        valid = int(payload.get('tv') or 0) == session_version(user) and _session_matches_account(payload, user)
    except (TypeError, ValueError, OverflowError):
        valid = False
    if not valid:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired. Please sign in again.")
    return payload, user


class SessionAccount(NamedTuple):
    username: str
    owner_id: str
    created_at: Any
    requires_identity: bool
    record_id: Any = None
    credential_revision: Any = None


async def authenticate_session_token(token: Optional[str]) -> Dict[str, Any]:
    """Validate both HTTP and live session credentials against the current record."""
    claims, _ = await _authenticated_record(token)
    return claims


async def get_session_account(credentials: HTTPAuthorizationCredentials = Depends(security)) -> SessionAccount:
    """Return the identity checked with the token, without a second lookup by handle."""
    claims, user = await _authenticated_record(getattr(credentials, 'credentials', None))
    owner_id = user.get('id') or user.get('_id')
    if not owner_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Account unavailable")
    return SessionAccount(
        claims['sub'], str(owner_id), user.get('created_at'), bool(user.get('session_identity_required')),
        user.get('_id'), user.get('token_version'),
    )


async def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(security)) -> str:
    payload = await authenticate_session_token(getattr(credentials, 'credentials', None))
    return payload['sub']


BCRYPT_MAX_BYTES = 72


def validate_new_password(password: str) -> None:
    if len(password.encode('utf-8')) > BCRYPT_MAX_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail='Choose a shorter password. The limit is 72 bytes and some characters use more than one byte.',
        )


def hash_password(password: str) -> str:
    validate_new_password(password)
    return bcrypt.hashpw(password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8')


def verify_password(password: str, hashed: str) -> bool:
    # bcrypt 4 stored only the first 72 bytes, even inside a multibyte
    # character. Preserve that behaviour for verification only. bcrypt 5
    # raises on longer input, which would lock existing players out.
    if not isinstance(hashed, str) or not hashed:
        return False
    try:
        return bcrypt.checkpw(password.encode('utf-8')[:BCRYPT_MAX_BYTES], hashed.encode('utf-8'))
    except ValueError:
        return False


async def verify_campaign_ownership(campaign_id: str, username: str) -> None:
    campaign = await db.campaigns.find_one({'id': campaign_id, 'dm_user_id': username}, {'_id': 1})
    if not campaign:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Campaign not found or access denied")


async def verify_campaign_membership(campaign_id: str, username: str) -> dict:
    campaign = await db.campaigns.find_one({'id': campaign_id}, {'_id': 0})
    if not campaign:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Campaign not found")
    if campaign.get('dm_user_id') == username:
        return campaign

    members = getattr(db, 'campaign_members', None)
    member = await members.find_one(
        {'campaign_id': campaign_id, 'user_id': username},
        {'_id': 0, 'status': 1}
    ) if members is not None else None

    if member is not None:
        member_status = member.get('status')
        if isinstance(member_status, str):
            member_status = member_status.strip().lower()
        if member_status in ACTIVE_LINK_STATUSES:
            return campaign
        if member_status == 'pending':
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Campaign membership is pending GM approval"
            )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not an active member of this campaign"
        )

    # Legacy fallback: older campaigns may have linked characters but no
    # campaign_members record. Once a membership record exists, its status is
    # authoritative and inactive states must not fall through to this check.
    player_character = await db.player_characters.find_one({
        'user_id': username, 'campaign_id': campaign_id,
        'campaign_join_status': {'$in': ACTIVE_LINK_STATUSES},
    }, {'_id': 1})
    if player_character:
        return campaign
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You must be a member of this campaign")


async def is_admin(username: str) -> bool:
    # Admin names match without case, but only the original account holding the
    # name counts, so a later look-alike sign-up never inherits admin rights.
    return await is_admin_username(username)


def ai_consent_owner(account: SessionAccount) -> Dict[str, Any]:
    """A sign-in cannot follow a reused handle or a password reset."""
    if not account.record_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Account unavailable")
    return {
        '_id': account.record_id,
        'username': account.username,
        'token_version': {'$eq': account.credential_revision},
    }


# The chat wrapper and direct file scanner must be able to check the same
# verified account after the route has finished preparing its input. Keep the
# identity local to this request. Never accept it from a prompt or provider.
_rook_account: ContextVar[Optional[SessionAccount]] = ContextVar('rook_account', default=None)


async def get_rook_user(account: SessionAccount = Depends(get_session_account)) -> AsyncIterator[str]:
    scope = _rook_account.set(account)
    try:
        yield account.username
    finally:
        _rook_account.reset(scope)


async def get_ai_consent_status(account: SessionAccount) -> Dict[str, Any]:
    user = await db.users.find_one(
        ai_consent_owner(account),
        {'_id': 0, 'rook_ai_consent': 1},
    )
    return ai_consent_status(user)


def ai_consent_status(user: Optional[dict]) -> Dict[str, Any]:
    """Expose only the choice for the current policy."""
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired. Please sign in again.")

    stored = user.get('rook_ai_consent')
    if not isinstance(stored, dict):
        stored = {}
    is_current = stored.get('policy_version') == AI_CONSENT_POLICY_VERSION
    return {
        'granted': stored.get('granted') is True and is_current,
        'required': True,
        'policy_version': AI_CONSENT_POLICY_VERSION,
        'updated_at': stored.get('updated_at') if is_current else None,
    }


async def require_ai_consent(username: Optional[str] = None) -> None:
    """Check both at admission and immediately before a provider call."""
    account = _rook_account.get()
    if account is None or (username is not None and username != account.username):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Account unavailable")
    consent = await get_ai_consent_status(account)
    if consent['granted']:
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail={
            'code': 'rook_ai_consent_required',
            'message': 'Rook AI permission is required before campaign data can be sent to the AI provider.',
            'policy_version': AI_CONSENT_POLICY_VERSION,
        },
    )


async def check_ai_access(username: str, feature: str = 'ai') -> bool:
    """Require AI consent, then return whether the user is under their cap.

    Consent is never bypassed for admins. Admins only bypass the monthly cap.
    If AI_MONTHLY_LIMIT is 0 the cap is disabled. The counter is stored in the
    `ai_usage` collection, one document per successful provider request.
    """
    await require_ai_consent(username)
    if AI_MONTHLY_LIMIT == 0:
        return True
    if await is_admin(username):
        return True
    current_month = datetime.now(timezone.utc).strftime("%Y-%m")
    count = await db.ai_usage.count_documents({"username": username, "month": current_month})
    return count < AI_MONTHLY_LIMIT


async def record_ai_usage(username: str):
    """Insert one usage record for the current month."""
    now = datetime.now(timezone.utc)
    await db.ai_usage.insert_one({
        "username": username,
        "month": now.strftime("%Y-%m"),
        "timestamp": now.isoformat(),
    })


async def get_campaign_rule_system(campaign: dict, username: str) -> Optional[Dict[str, Any]]:
    """Resolve a checked campaign's rules without reading a different GM's uploads."""
    label = campaign.get('system', 'Fantasy d20')
    if not isinstance(label, str) or not label.strip():
        return None

    # A player knowing the campaign's system label is not permission to read
    # the GM's uploads. Match whole labels, even when two systems share a prefix.
    scopes = [public_rule_systems()]
    if username and campaign.get('dm_user_id') == username:
        scopes.insert(0, {'owner_id': username})

    label = label.strip()
    for scope in scopes:
        for field, value in (('name', label), ('short_code', label.replace(' ', '_'))):
            system = await db.rule_systems.find_one(
                {**scope, field: {'$regex': '^' + re.escape(value) + '$', '$options': 'i'}},
                {'_id': 0, 'id': 1},
            )
            if system and isinstance(system.get('id'), str) and system['id'].strip():
                return system if await unique_rule_id(db.rule_systems, system['id']) else None
    return None
