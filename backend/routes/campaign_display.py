"""Campaign player-display state routes for GM-controlled second screens."""
from datetime import datetime, timezone
from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException, status

from config import db
from utils.auth import get_current_user, verify_campaign_membership, verify_campaign_ownership
from utils.display_receipts import SCENE_FIELDS, latest_receipt, no_store_display, receipt_for
from utils.ws_manager import ws_manager
from utils.player_display_payload import DISPLAY_MODES, public_display_state, sanitize_player_display_payload

router = APIRouter(dependencies=[Depends(no_store_display)])

ALLOWED_DISPLAY_MODES = DISPLAY_MODES


async def ensure_campaign_display_indexes(database=None):
    """One campaign owns exactly one display-state document, even under
    simultaneous first writes from multiple GM tabs.

    This unique key is required for the atomic conditional upsert below:
    without it, concurrent upserts can create separate campaign documents.
    """
    from pymongo import ASCENDING
    target = database if database is not None else db
    await target.campaign_display_states.create_index(
        [('campaign_id', ASCENDING)], unique=True, background=True,
    )


def default_display_state(campaign_id: str) -> Dict[str, Any]:
    now = datetime.now(timezone.utc)
    sequence = int(now.timestamp() * 1000)
    return {
        'campaign_id': campaign_id,
        'sync_id': f'{campaign_id}-{sequence}',
        'sequence': sequence,
        'mode': 'blank',
        'payload': {},
        'updated_at': now.isoformat(),
        'updated_by': '',
        'delivery_ack': {},
    }


def sanitize_display_state(campaign_id: str, data: Dict[str, Any], username: str) -> Dict[str, Any]:
    mode = str(data.get('mode') or 'blank').strip() or 'blank'
    if mode not in ALLOWED_DISPLAY_MODES:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail='Unsupported player display mode')

    payload = sanitize_player_display_payload(mode, data.get('payload'))
    now = datetime.now(timezone.utc)
    server_sequence = int(now.timestamp() * 1000)
    sync_id = str(data.get('sync_id') or data.get('id') or f'{campaign_id}-{server_sequence}').strip()
    source_tab = str(data.get('source_tab') or '').strip()
    try:
        sequence = int(data.get('sequence') or data.get('seq') or server_sequence)
    except (TypeError, ValueError):
        sequence = server_sequence
    if sequence <= 0:
        sequence = server_sequence

    state = {
        'campaign_id': campaign_id,
        'sync_id': sync_id,
        'sequence': sequence,
        'mode': mode,
        'payload': payload,
        'updated_at': now.isoformat(),
        'updated_by': username,
        'delivery_ack': {},
    }
    if source_tab:
        state['source_tab'] = source_tab
    return state


@router.get('/campaigns/{campaign_id}/display-state')
async def get_campaign_display_state(campaign_id: str, username: str = Depends(get_current_user)):
    """Return the latest player-display state for campaign members."""
    campaign = await verify_campaign_membership(campaign_id, username)
    state = await db.campaign_display_states.find_one({'campaign_id': campaign_id}, {'_id': 0})
    state = state or default_display_state(campaign_id)
    public = public_display_state(state)
    # Older GM clients still check the signed-in receipt on this endpoint.
    if isinstance(campaign, dict) and campaign.get('dm_user_id') == username:
        public['delivery_ack'] = latest_receipt(state)
    return public


@router.get('/campaigns/{campaign_id}/display-status')
async def get_campaign_display_status(campaign_id: str, username: str = Depends(get_current_user)):
    """GM-only status without copying a battle map on each poll."""
    await verify_campaign_ownership(campaign_id, username)
    state = await db.campaign_display_states.find_one(
        {'campaign_id': campaign_id}, {**SCENE_FIELDS, 'delivery_ack': 1},
    ) or {}
    link = await db.tv_display_links.find_one(
        {'campaign_id': campaign_id}, {'_id': 0, 'delivery_ack': 1},
    ) if state else None
    return {
        'campaign_id': campaign_id,
        'sync_id': state.get('sync_id'),
        'sequence': state.get('sequence'),
        'updated_at': state.get('updated_at'),
        'checked_at': datetime.now(timezone.utc).isoformat(),
        'delivery_ack': latest_receipt(state, link),
    }


@router.put('/campaigns/{campaign_id}/display-state')
async def update_campaign_display_state(campaign_id: str, display_state: Dict[str, Any], username: str = Depends(get_current_user)):
    """Persist and broadcast a GM-authored player-display state update."""
    await verify_campaign_ownership(campaign_id, username)
    # A delayed legacy/PWA retry without its original revision must not be
    # promoted to the server's *current* time: that would make an old
    # battle-end/scene change newer than a live battle. Every writer in the
    # maintained app uses createDisplayState(), which supplies a sequence.
    raw_sequence = display_state.get('sequence', display_state.get('seq'))
    try:
        sequence = int(raw_sequence)
    except (TypeError, ValueError, OverflowError):
        sequence = 0
    if sequence <= 0 or sequence > 9007199254740991:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail='Player-display updates require a valid sequence',
        )
    state = sanitize_display_state(campaign_id, display_state, username)
    # Do the revision comparison *inside* MongoDB's atomic document update.
    # A GET followed by an unconditional $set is not enough: an older
    # in-flight request can otherwise arrive after the new battle state and
    # replace it (or an older reveal can erase an initiative prompt).
    #
    # The upsert branch keeps the existing campaign_id key and _id; $literal
    # prevents user-authored public strings beginning with "$" from being
    # interpreted as aggregation expressions.
    is_newer = {'$lt': [{'$ifNull': ['$sequence', 0]}, state['sequence']]}
    result = await db.campaign_display_states.update_one(
        {'campaign_id': campaign_id},
        [{'$replaceRoot': {'newRoot': {'$cond': [
            is_newer,
            {'$mergeObjects': ['$$ROOT', {'$literal': state}]},
            '$$ROOT',
        ]}}}],
        upsert=True,
    )
    current = await db.campaign_display_states.find_one(
        {'campaign_id': campaign_id}, {'_id': 0},
    )
    if not current or current.get('sync_id') != state['sync_id']:
        # Return a conflict, never a false acknowledgement. The caller may
        # refresh the newer display state, but must not broadcast this stale
        # payload to connected players.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail='A newer player-display update has already been saved',
        )
    # Replaying the same sync ID is idempotent. Never broadcast an incoming
    # payload that the conditional write deliberately did not apply.
    if result.modified_count == 0 and result.upserted_id is None:
        return public_display_state(current)
    await ws_manager.broadcast_to_campaign(campaign_id, {
        'type': 'player_display_update',
        'user_id': '',
        'data': public_display_state(state),
        'timestamp': state['updated_at'],
    })
    return state


@router.post('/campaigns/{campaign_id}/display-state/ack')
async def acknowledge_campaign_display_state(campaign_id: str, acknowledgement: Dict[str, Any], username: str = Depends(get_current_user)):
    """Record that a player display has rendered a specific synced state."""
    await verify_campaign_membership(campaign_id, username)

    current = await db.campaign_display_states.find_one({'campaign_id': campaign_id}, SCENE_FIELDS)
    receipt = receipt_for(current, acknowledgement)
    if receipt.get('acknowledged') is False:
        return receipt
    result = await db.campaign_display_states.update_one(
        {'campaign_id': campaign_id, 'sync_id': receipt['sync_id'], 'updated_at': receipt['updated_at']},
        {'$set': {'delivery_ack': receipt}},
    )
    if not result.matched_count:
        return {'acknowledged': False, 'stale': True, 'sync_id': receipt['sync_id']}
    return {'acknowledged': True, **receipt}
