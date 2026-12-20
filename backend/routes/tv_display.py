"""A TV link for the player display, so any browser can show it.

Anyone with an active code can read the public display and confirm receipt
of its current version. No code grants campaign edits. Replacing or disabling
a code also removes its last receipt.
"""
from __future__ import annotations

import secrets
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from pymongo.errors import DuplicateKeyError

from config import db
from utils.auth import get_current_user, verify_campaign_ownership
from utils.display_receipts import SCENE_FIELDS, no_store_display, receipt_for
from utils.player_display_payload import public_display_state
from utils.player_views import public_party_characters

router = APIRouter(dependencies=[Depends(no_store_display)])

# No 0/O or 1/I/L: the code is typed on a TV remote.
TV_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
TV_CODE_LENGTH = 8


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def normalise_tv_code(value) -> str:
    if not isinstance(value, str) or len(value) > 32:
        return ''
    clean = value.replace('-', '').replace(' ', '').upper()
    return clean if all(ch in TV_CODE_ALPHABET for ch in clean) else ''


async def _new_code() -> str:
    for _ in range(20):
        code = ''.join(secrets.choice(TV_CODE_ALPHABET) for _ in range(TV_CODE_LENGTH))
        if not await db.tv_display_links.find_one({'code': code}, {'_id': 1}):
            return code
    raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail='Could not make a TV code')


def _changed():
    return HTTPException(status_code=409, detail='The TV link changed. Check the current code before trying again.')


async def _replace_link(campaign_id: str, username: str, change: dict | None) -> dict:
    current = await db.tv_display_links.find_one({'campaign_id': campaign_id})
    # Older clients omit the body. A new client explicitly sends null to make
    # a first link, or the exact code it is asking to replace.
    if change is not None and ('expected_code' not in change or change['expected_code'] != (current or {}).get('code')):
        raise _changed()
    link = {'code': await _new_code(), 'campaign_id': campaign_id, 'created_by': username, 'created_at': _now()}
    if current is None:
        # The built-in _id constraint also covers two simultaneous first
        # requests. Existing ObjectId-based links keep their original _id.
        try:
            await db.tv_display_links.insert_one({'_id': f'tv:{campaign_id}', **link})
        except DuplicateKeyError:
            raise _changed() from None
    else:
        result = await db.tv_display_links.replace_one(
            {'_id': current['_id'], 'campaign_id': campaign_id, 'code': current['code']}, link,
        )
        if not result.matched_count:
            raise _changed()
    return link


def _link_view(link):
    return {'code': link['code'], 'created_at': link.get('created_at')} if link else {'code': None}


@router.get('/campaigns/{campaign_id}/tv-link')
async def get_tv_link(campaign_id: str, username: str = Depends(get_current_user)):
    await verify_campaign_ownership(campaign_id, username)
    link = await db.tv_display_links.find_one({'campaign_id': campaign_id}, {'_id': 0})
    return _link_view(link)


@router.post('/campaigns/{campaign_id}/tv-link')
async def reset_tv_link(campaign_id: str, username: str = Depends(get_current_user), change: dict | None = None):
    """Make a new TV code. Any old code stops working."""
    await verify_campaign_ownership(campaign_id, username)
    return _link_view(await _replace_link(campaign_id, username, change))


@router.delete('/campaigns/{campaign_id}/tv-link')
async def disable_tv_link(campaign_id: str, username: str = Depends(get_current_user), change: dict | None = None):
    await verify_campaign_ownership(campaign_id, username)
    query = {'campaign_id': campaign_id}
    if change is not None:
        expected = change.get('expected_code')
        if not isinstance(expected, str) or not expected:
            raise _changed()
        query['code'] = expected
    result = await db.tv_display_links.delete_many(query)
    if change is not None and not result.deleted_count:
        raise _changed()
    return {'code': None}


async def _active_tv_link(code):
    clean = normalise_tv_code(code)
    link = await db.tv_display_links.find_one({'code': clean}, {'_id': 0}) if len(clean) == TV_CODE_LENGTH else None
    if not link:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail='That TV code is not active')
    campaign_id = link['campaign_id']
    campaign = await db.campaigns.find_one({'id': campaign_id}, {'_id': 0, 'name': 1})
    if campaign is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail='That TV code is not active')
    return link, campaign


@router.get('/tv/{code}/display-state')
async def tv_display_state(code: str):
    """The player display for whoever holds the TV code. No sign-in."""
    link, campaign = await _active_tv_link(code)
    campaign_id = link['campaign_id']
    stored = await db.campaign_display_states.find_one({'campaign_id': campaign_id}, {'_id': 0})
    state = public_display_state(stored) if stored else {'campaign_id': campaign_id, 'mode': 'blank', 'payload': {}}
    return {
        'campaign_name': campaign.get('name') or 'Campaign',
        'state': state,
        'party': await public_party_characters(db, campaign_id, limit=50),
    }


@router.post('/tv/display-state')
async def read_tv_display(request: dict):
    """Keep new TV codes out of HTTP paths and access logs."""
    return await tv_display_state(request.get('code'))


@router.post('/tv/display-state/ack')
async def acknowledge_tv_display(request: dict):
    """Record receipt on this link only. Code holders cannot edit a scene."""
    link, _ = await _active_tv_link(request.get('code'))
    campaign_id = link['campaign_id']
    current = await db.campaign_display_states.find_one({'campaign_id': campaign_id}, SCENE_FIELDS)
    receipt = receipt_for(current, request, require_version=True)
    if receipt.get('acknowledged') is False:
        return receipt

    # A reset or another screen may win this race. A delayed request must
    # never restore a link, follow it to another campaign or undo a newer ACK.
    result = await db.tv_display_links.update_one(
        {'campaign_id': campaign_id, 'code': link['code'], 'delivery_ack': link.get('delivery_ack')},
        {'$set': {'delivery_ack': receipt}},
    )
    if not result.matched_count:
        return {'acknowledged': False, 'stale': True, 'sync_id': receipt['sync_id']}
    return {'acknowledged': True, **receipt}
