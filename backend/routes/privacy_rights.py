"""Authenticated privacy-rights request intake and admin review.

Submitting a request is not automatic erasure, legal completion, identity
verification or a substitute for other valid request channels.
"""
import uuid
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from config import db
from utils.auth import SessionAccount, get_current_user, get_session_account
from utils.admin_identity import require_admin

router = APIRouter()

RightType = Literal[
    'access', 'correction', 'deletion', 'portability',
    'restriction', 'objection', 'other',
]
ReviewStatus = Literal['received', 'in_review', 'needs_information', 'responded', 'closed']

class PrivacyRightsRequestCreate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    request_type: RightType
    # Store the minimum possible context; never request identity documents
    # or credential information through this unencrypted free-text field.
    details: str = Field(default='', max_length=1000)

class PrivacyRightsRequestUpdate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    status: ReviewStatus
    expected_updated_at: Optional[str] = Field(default=None, max_length=64)
    admin_notes: str = Field(default='', max_length=1200)
    public_note: str = Field(default='', max_length=500)

def visible_request(doc: dict) -> dict:
    """Public response allowlist: no admin notes, staff names or database ids."""
    return {key: doc.get(key) for key in (
        'id', 'request_type', 'details', 'status', 'created_at',
        'updated_at', 'public_note', 'responded_at',
    )}

def admin_request(doc: dict) -> dict:
    """The staff-only review view remains narrow (no unrelated user records)."""
    return {key: doc.get(key) for key in (
        'id', 'username', 'request_type', 'details', 'status',
        'created_at', 'updated_at', 'admin_notes', 'public_note',
        'responded_at', 'updated_by',
    )}

def _timestamp(value):
    try:
        stamp = datetime.fromisoformat(value.replace('Z', '+00:00')) if isinstance(value, str) else value
    except ValueError:
        return None
    if not isinstance(stamp, datetime):
        return None
    return stamp if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)


def _belongs_to_account(doc: dict, account: SessionAccount) -> bool:
    if doc.get('username') != account.username:
        return False
    if 'owner_id' in doc:
        return doc['owner_id'] == account.owner_id

    # Legacy requests did not have owner ids. Only accounts that predate
    # mandatory identity binding can have created them. Ambiguous cases stay
    # in the restricted operator queue pending private verification.
    registered = _timestamp(account.created_at)
    submitted = _timestamp(doc.get('created_at'))
    return bool(not account.requires_identity and registered and submitted and registered < submitted)


@router.post('/privacy/requests', status_code=status.HTTP_202_ACCEPTED)
async def create_privacy_request(
    payload: PrivacyRightsRequestCreate,
    account: SessionAccount = Depends(get_session_account),
):
    """Request receipt requires the real signed-in identity, never a body user id."""
    now = datetime.now(timezone.utc).isoformat()
    doc = {
        'id': str(uuid.uuid4()),
        'username': account.username,
        'owner_id': account.owner_id,
        'request_type': payload.request_type,
        'details': payload.details.strip(),
        'status': 'received',
        'created_at': now,
        'updated_at': now,
        'admin_notes': '',
        'public_note': '',
        'responded_at': None,
        'updated_by': None,
    }
    await db.privacy_rights_requests.insert_one(doc)
    return JSONResponse(
        status_code=status.HTTP_202_ACCEPTED,
        content={
            'message': 'Your request has been received for review. This is not a decision or completed action.',
            'request': visible_request(doc),
        },
        headers={'Cache-Control': 'private, no-store', 'Pragma': 'no-cache'},
    )

@router.get('/privacy/requests')
async def list_my_privacy_requests(account: SessionAccount = Depends(get_session_account)):
    """Never trust a username supplied by the browser or expose other accounts."""
    docs = await db.privacy_rights_requests.find(
        {'username': account.username}, {'_id': 0, 'admin_notes': 0, 'updated_by': 0},
    ).sort('created_at', -1).to_list(100)
    return JSONResponse(
        content=[visible_request(doc) for doc in docs if _belongs_to_account(doc, account)],
        headers={'Cache-Control': 'private, no-store', 'Pragma': 'no-cache'},
    )

@router.get('/admin/privacy/requests/summary')
async def admin_privacy_request_summary(username: str = Depends(get_current_user)):
    """A safe administrative action counter; no requester names are exposed."""
    await require_admin(username)
    pending = await db.privacy_rights_requests.count_documents({
        'status': {'$in': ['received', 'in_review', 'needs_information']},
    })
    return JSONResponse(
        content={'pending_count': pending},
        headers={'Cache-Control': 'private, no-store', 'Pragma': 'no-cache'},
    )

@router.get('/admin/privacy/requests')
async def list_admin_privacy_requests(username: str = Depends(get_current_user)):
    await require_admin(username)
    docs = await db.privacy_rights_requests.find(
        {}, {'_id': 0},
    ).sort('created_at', -1).to_list(200)
    return JSONResponse(
        content=[admin_request(doc) for doc in docs],
        headers={'Cache-Control': 'private, no-store', 'Pragma': 'no-cache'},
    )

@router.patch('/admin/privacy/requests/{request_id}')
async def update_admin_privacy_request(
    request_id: str,
    payload: PrivacyRightsRequestUpdate,
    username: str = Depends(get_current_user),
):
    await require_admin(username)
    collection = db.privacy_rights_requests
    existing = await collection.find_one({'id': request_id}, {'_id': 0})
    if not existing:
        raise HTTPException(status_code=404, detail='Privacy request not found')
    previous = existing.get('updated_at')
    if 'expected_updated_at' in payload.model_fields_set and payload.expected_updated_at != previous:
        raise HTTPException(status_code=409, detail='This request changed. Refresh before saving.')
    now = datetime.now(timezone.utc)
    previous_time = _timestamp(previous)
    if previous_time and now <= previous_time:
        now = previous_time + timedelta(microseconds=1)
    update = {'status': payload.status, 'updated_by': username, 'updated_at': now.isoformat()}
    for field in ('admin_notes', 'public_note'):
        if field in payload.model_fields_set:
            update[field] = getattr(payload, field).strip()
    if payload.status == 'responded' and not existing.get('responded_at'):
        update['responded_at'] = update['updated_at']
    result = await collection.update_one(
        {'id': request_id, 'updated_at': previous}, {'$set': update},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=409, detail='This request changed. Refresh before saving.')
    # Return the exact revision acknowledged by this write.
    doc = {**existing, **update}
    return JSONResponse(
        content=admin_request(doc),
        headers={'Cache-Control': 'private, no-store', 'Pragma': 'no-cache'},
    )
