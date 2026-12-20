"""Delivery receipts belong to a single stored version of a player scene."""
from datetime import datetime, timezone

from fastapi import HTTPException, Response

from utils.player_display_payload import DISPLAY_MODES

# Frequent status checks and acknowledgements never need the scene, portraits,
# map data or character lists.
SCENE_FIELDS = {'_id': 0, 'sync_id': 1, 'updated_at': 1, 'mode': 1, 'sequence': 1}
TARGETS = ('standing-tv', 'virtual-table')


def no_store_display(response: Response):
    """Links and live delivery status must never be replayed from an HTTP cache."""
    response.headers['Cache-Control'] = 'private, no-store'


def _public_mode(state):
    mode = state.get('mode')
    return mode if isinstance(mode, str) and mode in DISPLAY_MODES else 'blank'


def receipt_for(state, request, *, require_version=False):
    """Return a server-authored receipt or an explicit rejection."""
    sync_id = request.get('sync_id')
    if not isinstance(sync_id, str) or not sync_id.strip():
        raise HTTPException(status_code=400, detail='Display acknowledgement requires sync_id')
    if not state:
        return {'acknowledged': False, 'reason': 'no_display_state', 'sync_id': sync_id}
    # Older signed-in clients only sent a sync_id. A group check can have
    # several versions under that ID, so it always needs the exact timestamp.
    version = state.get('updated_at')
    needs_version = require_version or state.get('mode') == 'group-check' or 'updated_at' in request
    if state.get('sync_id') != sync_id or (needs_version and (not version or version != request.get('updated_at'))):
        return {'acknowledged': False, 'stale': True, 'sync_id': sync_id, 'current_sync_id': state.get('sync_id')}
    target = request.get('display_target')
    return {
        'sync_id': sync_id,
        'updated_at': version,
        'acknowledged_at': datetime.now(timezone.utc).isoformat(),
        'display_target': target if target in TARGETS else '',
        'mode': _public_mode(state),
    }


def latest_receipt(state, link=None):
    """Only confirm the latest version, without returning old account metadata."""
    matches = []
    for record in (state, link):
        receipt = (record or {}).get('delivery_ack')
        if not isinstance(receipt, dict) or not isinstance(receipt.get('acknowledged_at'), str):
            continue
        if not state.get('sync_id') or state['sync_id'] != receipt.get('sync_id'):
            continue
        if not state.get('updated_at') or state['updated_at'] != receipt.get('updated_at'):
            continue
        target = receipt.get('display_target')
        matches.append({
            'sync_id': state['sync_id'],
            'updated_at': state['updated_at'],
            'acknowledged_at': receipt['acknowledged_at'],
            'display_target': target if target in TARGETS else '',
            'mode': _public_mode(state),
        })
    return max(matches, key=lambda item: item['acknowledged_at'], default={})
