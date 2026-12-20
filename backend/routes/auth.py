"""Authentication routes: register, login, password reset, account management."""
from fastapi import APIRouter, HTTPException, Depends, status
from config import (
    db, RESEND_API_KEY, SENDER_EMAIL, APP_URL, logger,
    AI_CONSENT_POLICY_VERSION,
)
from utils.account_profile import public_account_profile
from utils.admin_identity import USERNAME_UNAVAILABLE, username_is_available
from utils.site_settings import require_signups_enabled
from utils.registration_age import require_public_adult_attestation, adult_attestation_record
from utils.auth import (
    get_current_user, hash_password, verify_password, create_token, create_user_token, session_version,
    get_ai_consent_status, validate_new_password, get_session_account, SessionAccount,
)
from models import (
    UserRegister, UserLogin, TokenResponse, ForgotPasswordRequest,
    ResetPasswordRequest, ChangePasswordRequest, UpdateAccountRequest,
    RookAiConsentUpdate,
)
import hashlib
import uuid
import secrets
import re
from pymongo.errors import DuplicateKeyError, PyMongoError
from starlette.concurrency import run_in_threadpool
from datetime import datetime, timezone, timedelta
import resend
from utils.ws_session import end_live_sessions
from utils.campaign_cleanup_scope import (
    CAMPAIGN_SWEEP_EXCLUSIONS,
    PERSONAL_CAMPAIGN_REFERENCES,
    USER_HOMEBREW_CAMPAIGN_REFERENCES,
    USER_PLAYTEST_CAMPAIGN_REFERENCES,
)

EMAIL_DELIVERY_CONFIGURED = bool(RESEND_API_KEY) and RESEND_API_KEY != 'your_resend_api_key_here'

if EMAIL_DELIVERY_CONFIGURED:
    resend.api_key = RESEND_API_KEY
else:
    # Without this warning a misconfigured deployment looks healthy: password
    # recovery still answers "a reset link has been sent", the token is still
    # stored, and nothing anywhere records that no email left the building.
    # The first sign of trouble is a locked-out player, which is exactly the
    # failure this is meant to surface early.
    logger.warning(
        "RESEND_API_KEY is not configured: password reset emails cannot be sent. "
        "Password recovery will accept requests and silently deliver nothing."
    )

router = APIRouter()

SAFE_USERNAME_RE = re.compile(r"^[A-Za-z0-9_-]{3,24}$")


@router.get("/auth/ai-consent")
async def get_rook_ai_consent(username: str = Depends(get_current_user)):
    """Read only the signed-in account's current Rook AI choice."""
    return await get_ai_consent_status(username)


@router.put("/auth/ai-consent")
async def update_rook_ai_consent(
    request: RookAiConsentUpdate,
    username: str = Depends(get_current_user),
):
    """Grant or withdraw optional Rook AI permission for this account."""
    now = datetime.now(timezone.utc).isoformat()
    consent = {
        'granted': request.granted,
        'policy_version': AI_CONSENT_POLICY_VERSION,
        'updated_at': now,
    }
    result = await db.users.update_one(
        {'username': username},
        {'$set': {'rook_ai_consent': consent}},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    return await get_ai_consent_status(username)

# The field used to read the record also controls its removal. Creators,
# display names and old assignment metadata can name someone else. Players,
# custom creatures and invitations belong to a campaign and are swept by
# campaign_id. Staff-managed templates are independent of a personal account.
USER_OWNED_COLLECTIONS = {
    'player_characters': 'user_id',
    'player_journal': 'user_id',
    'journal_entries': 'user_id',
    'player_notes': 'user_id',
    'player_handouts': 'username',
    'session_recaps': 'user_id',
    'reviews': 'username',
    'user_rulesets': 'user_id',
    'user_playtest_packs': 'user_id',
    'user_playtest_content': 'user_id',
    'user_races': 'user_id',
    'user_classes': 'user_id',
    'user_subclasses': 'user_id',
    'user_backgrounds': 'user_id',
    'user_feats': 'user_id',
    'user_spells': 'user_id',
    'user_magic_items': 'user_id',
    'user_npcs': 'user_id',
    'user_monsters': 'user_id',
    'user_custom_rules': 'user_id',
    'homebrew_items': 'user_id',
    'improvement_feedback': 'username',
    'combat_initiative_submissions': 'user_id',
    'roll_events': 'user_id',
    'ai_usage': 'username',
}


def normalize_username_for_auth(username: str) -> str:
    """Trim and validate a stable internal username."""
    normalized = (username or "").strip()
    if not normalized:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Username is required")
    if "@" in normalized or not SAFE_USERNAME_RE.fullmatch(normalized):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Username must be 3-24 characters and use only letters, numbers, underscores, or hyphens",
        )
    return normalized


def username_stem_from_email(email: str) -> str:
    """Make a safe, non-secret handle from the email local part."""
    stem = re.sub(r'[^A-Za-z0-9_-]+', '', email.split('@', 1)[0]).lower()[:24]
    return (stem or 'player').ljust(3, '0')


async def cleanup_user_account(account: SessionAccount, collections: list, session) -> dict:
    """Only run inside the account deletion transaction. Never match a creator or display name as an owner."""
    if session is None or not account.record_id:
        raise HTTPException(status_code=503, detail="Account cleanup unavailable.")
    username = account.username
    # Claim this exact sign-in first. A concurrent password change, second
    # deletion or recreated handle must abort before touching personal data.
    user = await db.users.find_one_and_delete(
        {'_id': account.record_id, 'username': username, 'token_version': {'$eq': account.credential_revision}},
        {'email': 1}, session=session,
    )
    if not user:
        raise HTTPException(status_code=401, detail="Session expired. Please sign in again.")
    if await db.users.find_one({'username': username}, {'_id': 1}, session=session):
        raise HTTPException(status_code=409, detail="Account ownership needs review.")

    owned_campaigns = await db.campaigns.find(
        {'dm_user_id': username}, {'_id': 0, 'id': 1}, session=session,
    ).to_list(None)
    campaign_ids = [row.get('id') for row in owned_campaigns]
    if any(not isinstance(cid, str) or not cid.strip() for cid in campaign_ids):
        raise HTTPException(status_code=409, detail="Campaign ownership needs review.")
    if len(set(campaign_ids)) != len(campaign_ids) or (
        campaign_ids and await db.campaigns.find_one(
            {'id': {'$in': campaign_ids}, 'dm_user_id': {'$ne': username}}, {'_id': 1}, session=session,
        )
    ):
        raise HTTPException(status_code=409, detail="Campaign ownership needs review.")

    deleted = {'users': 1}

    async def delete_many(collection_name: str, query: dict):
        result = await db[collection_name].delete_many(query, session=session)
        deleted[collection_name] = deleted.get(collection_name, 0) + result.deleted_count

    for collection, owner_field in USER_OWNED_COLLECTIONS.items():
        await delete_many(collection, {owner_field: username})

    # Reset links and legacy custom rulesets use different forms of the DB id.
    reset_filters = [{'account_id': account.record_id}]
    email = (user.get('email') or '').lower()
    if email:
        reset_filters.append({'email': email, 'account_id': None})
    await delete_many('password_resets', {'$or': reset_filters})

    mongo_user_id = str(account.record_id)
    await delete_many('custom_rulesets', {'owner_id': mongo_user_id})
    await db.custom_rulesets.update_many(
        {'shared_with': mongo_user_id}, {'$pull': {'shared_with': mongo_user_id}}, session=session,
    )

    await delete_many('campaign_members', {
        '$or': [{'user_id': username}, {'user_id': None, 'username': username}],
    })
    now = datetime.now(timezone.utc).isoformat()
    await db.player_characters.update_many(
        {'claim_pending_by': username},
        {'$set': {'claim_pending_by': None, 'claim_pending_at': None, 'updated_at': now}},
        session=session,
    )

    if campaign_ids:
        campaign_query = {'campaign_id': {'$in': campaign_ids}}
        for collection_name in collections:
            if collection_name in CAMPAIGN_SWEEP_EXCLUSIONS or collection_name.startswith('system.'):
                continue
            await delete_many(collection_name, campaign_query)

        await db.player_characters.update_many(
            campaign_query,
            {'$set': {'campaign_id': None, 'campaign_name': None, 'campaign_join_status': 'removed', 'updated_at': now}},
            session=session,
        )
        await db.player_characters.update_many(
            {'prepared_for_campaign_id': {'$in': campaign_ids}},
            {'$set': {'prepared_for_campaign_id': None, 'claim_pending_by': None, 'claim_pending_at': None,
                      'updated_at': now}},
            session=session,
        )
        for name in (*PERSONAL_CAMPAIGN_REFERENCES, *USER_PLAYTEST_CAMPAIGN_REFERENCES):
            await db[name].update_many(
                campaign_query, {'$set': {'campaign_id': None, 'updated_at': now}}, session=session,
            )
        for name in USER_HOMEBREW_CAMPAIGN_REFERENCES:
            await db[name].update_many(
                campaign_query, {'$set': {'campaign_id': None, 'visibility': 'private', 'updated_at': now}},
                session=session,
            )

        await delete_many('campaigns', {'id': {'$in': campaign_ids}, 'dm_user_id': username})
        if deleted['campaigns'] != len(campaign_ids):
            raise HTTPException(status_code=409, detail="Campaign list changed. Review before retrying.")

    return {'username': username, 'campaign_ids': campaign_ids, 'deleted': deleted}


@router.post("/auth/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(user_data: UserRegister):
    await require_signups_enabled()
    # This must be enforced by the server; a hidden checkbox is not a safeguard.
    require_public_adult_attestation(user_data.adult_self_attested)
    normalized_email = str(user_data.email).lower()
    requested_username = normalize_username_for_auth(user_data.username) if user_data.username else None

    if await db.users.find_one({'email': normalized_email}):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Email already registered")

    stem = requested_username or username_stem_from_email(normalized_email)
    # bcrypt takes ~100ms by design; keep it off the event loop.
    password_hash = await run_in_threadpool(hash_password, user_data.password)
    user_doc = {
        'id': str(uuid.uuid4()),
        'session_identity_required': True,
        'email': normalized_email,
        'password_hash': password_hash,
        'password_login_enabled': True,
        'created_at': datetime.now(timezone.utc).isoformat(),
        **adult_attestation_record(),
    }
    # Username remains the JWT subject and ownership key. The unique indexes
    # also protect against concurrent registrations choosing the same handle.
    for suffix in range(0, 10000):
        suffix_text = str(suffix + 1) if suffix else ''
        normalized_username = stem[:24 - len(suffix_text)] + suffix_text
        if not await username_is_available(normalized_username):
            if requested_username:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=USERNAME_UNAVAILABLE)
            continue
        try:
            await db.users.insert_one({**user_doc, 'username': normalized_username})
            break
        except DuplicateKeyError:
            if await db.users.find_one({'email': normalized_email}):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Email already registered")
            if requested_username:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=USERNAME_UNAVAILABLE)
    else:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Could not create an account handle")

    token = create_token(normalized_username, account_id=user_doc['id'])
    return TokenResponse(token=token, username=normalized_username, email=normalized_email)


@router.post("/auth/login", response_model=TokenResponse)
async def login(user_data: UserLogin):
    identifier = (user_data.username or user_data.email or '').strip()
    if not identifier:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")

    lookup_candidates = []
    if '@' in identifier:
        lower_identifier = identifier.lower()
        lookup_candidates.append({'email': lower_identifier})
        lookup_candidates.append({'username': identifier})
        if lower_identifier != identifier:
            lookup_candidates.append({'username': lower_identifier})
    else:
        lookup_candidates.append({'username': identifier})
        lookup_candidates.append({'email': identifier.lower()})

    user = None
    for lookup in lookup_candidates:
        user = await db.users.find_one(lookup)
        if user:
            break

    password_matches = bool(user) and await run_in_threadpool(
        verify_password, user_data.password, user['password_hash']
    )
    if not password_matches:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")
    
    token = create_user_token(user)
    return TokenResponse(token=token, username=user['username'], email=user.get('email'))


# ==================== PASSWORD RESET ====================

def _email_domain(address: str) -> str:
    """The domain of an address, for logs. Never log the full address."""
    _, _, domain = (address or "").partition("@")
    return domain.lower() or "unknown"


def _reset_id(secret: str) -> str:
    """Look up a high-entropy, single-use secret using Mongo's existing unique index."""
    return 'recovery:' + hashlib.sha256(secret.encode('utf-8')).hexdigest()


@router.post("/auth/forgot-password")
async def forgot_password(request: ForgotPasswordRequest):
    """Request a recovery link without exposing whether the address belongs to an account.

    Store a fresh token before handing the message to Resend, but do not
    invalidate earlier delivered links until the new send is accepted.
    """
    generic_response = {"message": "If an account exists with this email, a reset link will be sent"}

    # This outage affects *all* addresses, so reporting it is not enumeration.
    # Never imply delivery when the service has no usable sending credentials.
    if not EMAIL_DELIVERY_CONFIGURED:
        logger.error("Password recovery unavailable: RESEND_API_KEY is not configured")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Password recovery is temporarily unavailable. Please try again later.",
        )

    email = str(request.email).strip().lower()
    user = await db.users.find_one({'email': email})
    if not user:
        return generic_response

    reset_token = secrets.token_urlsafe(32)
    created_at = datetime.now(timezone.utc)
    expires_at = created_at + timedelta(hours=1)

    # Never store the bearer value. Bind the request to the exact account,
    # password generation and address revision observed before delivery.
    record_id = _reset_id(reset_token)
    await db.password_resets.insert_one({
        '_id': record_id,
        'account_id': user['_id'],
        'email': email,
        'token_version': user.get('token_version'),
        'email_revision': user.get('email_revision'),
        'expires_at': expires_at.isoformat(),
        'created_at': created_at.isoformat(),
    })
    reset_link = f"{APP_URL.rstrip('/')}/reset-password#token={reset_token}"

    try:
        # The pinned Resend Python SDK's send method is synchronous; run it
        # off the FastAPI event loop so a slow provider does not block requests.
        provider_result = await run_in_threadpool(resend.Emails.send, {
            "from": SENDER_EMAIL,
            "to": [email],
            "subject": "Reset Your Rookie Quest Keeper Password",
            "html": f"""
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
                <h1 style="color: #0B1B2B;">Rookie Quest Keeper</h1>
                <h2>Password Reset Request</h2>
                <p>You requested to reset your password. Click below to choose a new password:</p>
                <a href="{reset_link}" style="display: inline-block; background: #0B1B2B; color: #EADFC8; padding: 12px 24px; border-radius: 8px 8px 0 0; text-decoration: none; font-weight: bold; margin: 20px 0 0;">Reset Password</a>
                <div aria-hidden="true" style="height: 3px; width: 155px; background: #FF8A1F; background: linear-gradient(90deg, #FF8A1F 0%, #FF8A1F 28%, #F4551F 50%, #E03A2F 72%, #E03A2F 100%); margin-bottom: 20px;"></div>
                <p>Or paste this link into your browser:</p>
                <p style="word-break: break-all; color: #666;">{reset_link}</p>
                <p><strong>This link expires in 1 hour.</strong></p>
                <p>If you didn't request this, you can ignore this email.</p>
            </div>
            """,
        })
        # The Python Resend SDK reports successful submission with an email ID.
        # Treat an empty/invalid response as a failed handoff, not success.
        if not isinstance(provider_result, dict) or not provider_result.get('id'):
            raise RuntimeError("Resend did not confirm an email ID")
    except Exception as exc:
        # Avoid invalidating a previously delivered, still-valid reset link.
        await db.password_resets.delete_one({'_id': record_id})
        # Never log the full address, token or reset URL.
        logger.error(
            "Password recovery email handoff failed (%s address, error type: %s)",
            _email_domain(email), type(exc).__name__,
        )
        # Keep the same public response for unknown addresses and failed
        # sends: provider errors must not become an account-enumeration oracle.
        return generic_response

    # Only retire requests that existed before this one. Two sends can overlap:
    # deleting every other token would let each successful send delete the
    # other's token, leaving neither email usable. Other owners and newer
    # address or credential revisions are independent.
    await db.password_resets.delete_many({
        'account_id': user['_id'],
        'email': email,
        'token_version': user.get('token_version'),
        'email_revision': user.get('email_revision'),
        'created_at': {'$lt': created_at.isoformat()},
    })
    logger.info("Password recovery email accepted by provider for a %s address", _email_domain(email))
    return generic_response


@router.post("/auth/reset-password")
async def reset_password(request: ResetPasswordRequest):
    """Reset password using token"""
    # A password outside bcrypt's byte limit must leave the recovery link usable.
    validate_new_password(request.new_password)
    # Old email-only records cannot prove ownership. Never fall back to them.
    invalid = HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Request a new password reset link")
    if not request.token or len(request.token) > 128:
        raise invalid
    reset_record = await db.password_resets.find_one_and_delete({'_id': _reset_id(request.token)})
    if not reset_record or not reset_record.get('account_id') or not reset_record.get('email'):
        raise invalid
    if 'token_version' not in reset_record or 'email_revision' not in reset_record:
        raise invalid
    try:
        expires_at = datetime.fromisoformat(reset_record.get('expires_at') or '')
        if expires_at.tzinfo is None or datetime.now(timezone.utc) >= expires_at:
            raise invalid
    except (TypeError, ValueError):
        raise invalid from None

    password_hash = await run_in_threadpool(hash_password, request.new_password)
    # Bumping token_version signs out every existing session for this account.
    # Older accounts may store it as a string (or omit it). Convert and bump
    # in one atomic update so concurrent password changes cannot reuse a
    # session version, and an otherwise valid reset link is not lost to $inc
    # failing on a legacy value.
    result = await db.users.update_one(
        {
            '_id': reset_record['account_id'],
            'email': reset_record['email'],
            'token_version': {'$eq': reset_record['token_version']},
            'email_revision': {'$eq': reset_record['email_revision']},
        },
        [{
            '$set': {
                # Password hashes start with '$'; keep MongoDB from treating
                # the hash as an aggregation field reference.
                'password_hash': {'$literal': password_hash},
                'password_login_enabled': True,
                'token_version': {'$add': [
                    {'$convert': {'input': '$token_version', 'to': 'long', 'onError': 0, 'onNull': 0}},
                    1,
                ]},
            }
        }]
    )
    
    if result.matched_count != 1:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Reset link is no longer valid")
    # Every token was just retired; end the live sockets that used them.
    # Best effort: the reset has already succeeded, and the periodic socket
    # recheck ends these sessions anyway if this lookup cannot run.
    try:
        reset_user = await db.users.find_one({'_id': reset_record['account_id']}, {'_id': 0, 'username': 1})
        await end_live_sessions((reset_user or {}).get('username'))
    except Exception:
        pass
    return {"message": "Password reset successful"}


@router.post("/auth/change-password")
async def change_password(request: ChangePasswordRequest, current_username: str = Depends(get_current_user)):
    """Change password for authenticated user"""
    user = await db.users.find_one({'username': current_username})
    password_ok = bool(user) and await run_in_threadpool(
        verify_password, request.current_password, user['password_hash']
    )
    if not password_ok:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Current password is incorrect")

    new_hash = await run_in_threadpool(hash_password, request.new_password)
    # Sign out every other session (stolen or forgotten devices) by bumping the
    # session version, and hand this device a fresh token so it stays signed in.
    new_version = session_version(user) + 1
    # Only update the exact credentials and session version we verified. A
    # concurrent reset or change must not be overwritten by this stale read,
    # nor may two changes mint tokens with the same new version. Preserve
    # compatibility with legacy missing or string-valued versions.
    version_match = user['token_version'] if 'token_version' in user else {'$exists': False}
    result = await db.users.update_one(
        {'username': current_username, 'password_hash': user['password_hash'], 'token_version': version_match},
        {'$set': {'password_hash': new_hash, 'token_version': new_version}}
    )
    if result.matched_count != 1:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired. Please sign in again.")
    # Older tokens are retired, including the one this device's socket was
    # opened with; it reconnects with the fresh token returned below.
    await end_live_sessions(current_username)

    return {
        "message": "Password changed successfully",
        "token": create_user_token(user, new_version),
    }


@router.get("/auth/me")
async def get_me(current_username: str = Depends(get_current_user)):
    """Get current user info"""
    user = await db.users.find_one({'username': current_username}, {'password_hash': 0, '_id': 0})
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return public_account_profile(user)


@router.patch("/auth/me")
async def update_me(request: UpdateAccountRequest, account: SessionAccount = Depends(get_session_account)):
    """A real recovery-address change invalidates all earlier links atomically."""
    if request.email is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No valid updates provided")
    if not account.record_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Account unavailable")

    email = str(request.email).lower().strip()
    if await db.users.find_one({'email': email, 'username': {'$ne': account.username}}, {'_id': 1}):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Email already registered")
    try:
        result = await db.users.update_one(
            {'_id': account.record_id, 'username': account.username, 'token_version': {'$eq': account.credential_revision}},
            [{'$set': {
                'email': {'$literal': email},
                'email_revision': {'$cond': [
                    {'$eq': ['$email', {'$literal': email}]}, '$email_revision', uuid.uuid4().hex,
                ]},
            }}],
        )
    except DuplicateKeyError:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Email already registered") from None
    if result.matched_count != 1:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired. Please sign in again.")
    return {"message": "Account updated successfully", "email": email}


@router.delete("/auth/me")
async def delete_me(account: SessionAccount = Depends(get_session_account)):
    """Commit one self-service deletion or preserve the account for a safe retry."""
    if not account.record_id:
        raise HTTPException(status_code=401, detail="Account unavailable")
    try:
        # MongoDB cannot list collections inside a transaction. Restrict
        # discovery to names and pass the same set to each transaction retry.
        collections = await db.list_collection_names()

        async def remove(session):
            return await cleanup_user_account(account, collections, session)

        async with await db.client.start_session() as session:
            result = await session.with_transaction(remove)
    except PyMongoError:
        # A failed commit acknowledgement can be ambiguous. Never fall back
        # to a sequence of independent writes, including on standalone DBs.
        raise HTTPException(status_code=503, detail="Deletion unconfirmed. Check your account before retrying.") from None

    await end_live_sessions(account.username)
    return {"message": "Account deleted", **result}
