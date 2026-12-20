"""Handouts routes: GM creates and shares notes, clues, items, and visual handouts with players."""
from fastapi import APIRouter, HTTPException, Depends
from config import db
from utils.auth import get_current_user, verify_campaign_membership, verify_campaign_ownership
from utils.character_campaign_link import ACTIVE_LINK_STATUSES
from typing import List, Dict, Any
import uuid
from datetime import datetime, timezone

router = APIRouter()


async def _get_handout_recipients(campaign_id: str) -> List[Dict[str, str]]:
    """Approved campaign accounts and legacy character links, once per user."""
    recipients: Dict[str, Dict[str, str]] = {}
    # A truncated membership list can make an inactive sheet look like a
    # legacy link. Account IDs take precedence over changeable display names.
    members = await db.campaign_members.find(
        {'campaign_id': campaign_id},
        {'_id': 0, 'user_id': 1, 'username': 1, 'status': 1, 'character_id': 1},
    ).to_list(None)
    blocked_users = set()
    blocked_characters = set()
    for member in members:
        username = member.get('user_id')
        if member.get('status') not in ACTIVE_LINK_STATUSES:
            blocked_users.add(username or member.get('username'))
            if member.get('character_id'):
                blocked_characters.add(member['character_id'])
            continue
        if isinstance(username, str) and username.strip():
            recipients[username] = {
                'username': username,
                'display_name': member.get('username') or username,
                'source': 'campaign_member',
            }

    characters = await db.player_characters.find(
        {'campaign_id': campaign_id, 'campaign_join_status': {'$in': ACTIVE_LINK_STATUSES}},
        {'_id': 0, 'id': 1, 'user_id': 1, 'name': 1}
    ).to_list(None)
    for character in characters:
        username = character.get('user_id')
        if not isinstance(username, str) or not username.strip() or character.get('id') in blocked_characters:
            continue
        recipient = recipients.setdefault(username, {
            'username': username, 'display_name': username, 'source': 'linked_character',
        })
        recipient['character_name'] = character.get('name', '')
    for username in blocked_users:
        recipients.pop(username, None)
    return sorted(recipients.values(), key=lambda item: (item.get('display_name') or item['username']).lower())


def _sharing_option(data):
    value = data.get('allow_player_sharing', True)
    if not isinstance(value, bool):
        raise HTTPException(status_code=422, detail="Choose whether players may share this handout")
    return value


def _selected_recipients(data, allowed, *, all_if_empty=False):
    """An explicit empty GM list is Reveal All. Never widen a bad selection."""
    requested = data.get('recipients')
    if not isinstance(requested, list) or any(
        not isinstance(name, str) or not name.strip() for name in requested
    ):
        raise HTTPException(status_code=422, detail="Choose recipients again")
    if not requested and all_if_empty:
        requested = sorted(allowed)
    if not requested:
        raise HTTPException(status_code=400, detail="Choose at least one eligible player")
    if any(name not in allowed for name in requested):
        raise HTTPException(status_code=409, detail="The party changed. Refresh and choose recipients again.")
    return list(dict.fromkeys(requested))


async def _shareable_copy(handout_id, username):
    """An old delivery alone does not grant current membership or forwarding rights."""
    delivery = await db.player_handouts.find_one({'handout_id': handout_id, 'username': username})
    if not delivery:
        raise HTTPException(status_code=404, detail="Handout not found")
    locked = "The GM has disabled player sharing for this handout"
    if delivery.get('allow_player_sharing', True) is not True:
        raise HTTPException(status_code=403, detail=locked)
    campaign_id = delivery.get('campaign_id')
    if not campaign_id:
        raise HTTPException(status_code=404, detail="Handout not found")
    await verify_campaign_membership(campaign_id, username)
    original = await db.handouts.find_one(
        {'id': handout_id, 'campaign_id': campaign_id}, {'_id': 0, 'allow_player_sharing': 1},
    )
    if not original:
        raise HTTPException(status_code=404, detail="Handout not found")
    if original.get('allow_player_sharing', True) is not True:
        raise HTTPException(status_code=403, detail=locked)
    return delivery


@router.post("/campaigns/{campaign_id}/handouts")
async def create_handout(
    campaign_id: str,
    data: Dict[str, Any],
    current_user: str = Depends(get_current_user)
):
    """GM creates a handout (title, type, content text, and optional uploaded image)."""
    await verify_campaign_ownership(campaign_id, current_user)
    if not data.get('title', '').strip():
        raise HTTPException(status_code=400, detail="title is required")
    handout = {
        'id': str(uuid.uuid4()),
        'campaign_id': campaign_id,
        'title': data['title'].strip(),
        'content': data.get('content', '').strip(),
        'category': str(data.get('category') or 'clue').strip().lower()[:40],
        'image_url': data.get('image_url', '') or (data.get('attachment_url', '') if str(data.get('attachment_type', '')).startswith('image/') else ''),
        'attachment_url': data.get('attachment_url', data.get('image_url', '')),
        'attachment_type': data.get('attachment_type', 'image/upload' if data.get('image_url') else ''),
        'attachment_name': data.get('attachment_name', ''),
        'allow_player_sharing': _sharing_option(data),
        'shared_with': [],   # list of usernames; empty = not yet shared
        'created_by': current_user,
        'created_at': datetime.now(timezone.utc).isoformat(),
        'updated_at': datetime.now(timezone.utc).isoformat(),
    }
    await db.handouts.insert_one(handout)
    handout.pop('_id', None)
    return handout


@router.get("/campaigns/{campaign_id}/handouts")
async def list_handouts(campaign_id: str, current_user: str = Depends(get_current_user)):
    """GM views all handouts for a campaign."""
    await verify_campaign_ownership(campaign_id, current_user)
    items = await db.handouts.find({'campaign_id': campaign_id}, {'_id': 0}).sort('created_at', -1).to_list(200)
    handout_ids = [item.get('id') for item in items if item.get('id')]
    if not handout_ids:
        return items

    deliveries = await db.player_handouts.find(
        {'campaign_id': campaign_id, 'handout_id': {'$in': handout_ids}},
        {'_id': 0, 'handout_id': 1, 'username': 1, 'read': 1, 'sent_at': 1, 'read_at': 1}
    ).to_list(1000)
    by_handout: Dict[str, List[Dict[str, Any]]] = {}
    for delivery in deliveries:
        by_handout.setdefault(delivery.get('handout_id'), []).append(delivery)

    for item in items:
        delivery_status = sorted(
            by_handout.get(item.get('id'), []),
            key=lambda row: row.get('username', '').lower()
        )
        read_count = sum(1 for row in delivery_status if row.get('read'))
        item['delivery_status'] = delivery_status
        item['delivery_count'] = len(delivery_status)
        item['read_count'] = read_count
        item['unread_count'] = len(delivery_status) - read_count
    return items


@router.get("/campaigns/{campaign_id}/handout-recipients")
async def list_handout_recipients(campaign_id: str, current_user: str = Depends(get_current_user)):
    """GM lists players who can receive handouts."""
    await verify_campaign_ownership(campaign_id, current_user)
    recipients = await _get_handout_recipients(campaign_id)
    return {"recipients": recipients, "count": len(recipients)}


@router.put("/campaigns/{campaign_id}/handouts/{handout_id}")
async def update_handout(
    campaign_id: str,
    handout_id: str,
    data: Dict[str, Any],
    current_user: str = Depends(get_current_user)
):
    """GM updates a handout and refreshes already-delivered player copies."""
    await verify_campaign_ownership(campaign_id, current_user)
    if not data.get('title', '').strip():
        raise HTTPException(status_code=400, detail="title is required")

    now = datetime.now(timezone.utc).isoformat()
    patch = {
        'title': data['title'].strip(),
        'content': data.get('content', '').strip(),
        'category': str(data.get('category') or 'clue').strip().lower()[:40],
        'image_url': data.get('image_url', '') or (data.get('attachment_url', '') if str(data.get('attachment_type', '')).startswith('image/') else ''),
        'attachment_url': data.get('attachment_url', data.get('image_url', '')),
        'attachment_type': data.get('attachment_type', 'image/upload' if data.get('image_url') else ''),
        'attachment_name': data.get('attachment_name', ''),
        'updated_at': now,
    }
    # An older editor that omits this option must never unlock a private entry.
    if 'allow_player_sharing' in data:
        patch['allow_player_sharing'] = _sharing_option(data)
    result = await db.handouts.update_one(
        {'id': handout_id, 'campaign_id': campaign_id},
        {'$set': patch}
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Handout not found")

    # Keep former recipients' personal copies intact. Only active recipients
    # who already hold the entry may receive this edit.
    eligible = await _get_handout_recipients(campaign_id)
    await db.player_handouts.update_many(
        {'handout_id': handout_id, 'campaign_id': campaign_id,
         'username': {'$in': [person['username'] for person in eligible]}},
        {'$set': {**patch, 'read': False}, '$unset': {'read_at': ''}}
    )

    updated = await db.handouts.find_one({'id': handout_id, 'campaign_id': campaign_id}, {'_id': 0})
    return updated


@router.delete("/campaigns/{campaign_id}/handouts/{handout_id}")
async def delete_handout(campaign_id: str, handout_id: str, current_user: str = Depends(get_current_user)):
    """GM deletes a handout."""
    await verify_campaign_ownership(campaign_id, current_user)
    result = await db.handouts.delete_one({'id': handout_id, 'campaign_id': campaign_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Handout not found")
    deliveries = await db.player_handouts.delete_many({'handout_id': handout_id, 'campaign_id': campaign_id})
    return {"message": "Handout deleted", "deleted_deliveries": deliveries.deleted_count}


@router.post("/campaigns/{campaign_id}/handouts/{handout_id}/share")
async def share_handout(
    campaign_id: str,
    handout_id: str,
    data: Dict[str, Any],
    current_user: str = Depends(get_current_user)
):
    """GM shares a handout with specific players (or whole campaign)."""
    await verify_campaign_ownership(campaign_id, current_user)
    handout = await db.handouts.find_one({'id': handout_id, 'campaign_id': campaign_id})
    if not handout:
        raise HTTPException(status_code=404, detail="Handout not found")

    allowed = await _get_handout_recipients(campaign_id)
    recipients = _selected_recipients(data, {person['username'] for person in allowed}, all_if_empty=True)

    # Create or refresh delivery records
    now = datetime.now(timezone.utc).isoformat()
    for username in recipients:
        delivery_patch = {
            'handout_id': handout_id,
            'campaign_id': campaign_id,
            'username': username,
            'title': handout['title'],
            'content': handout.get('content', ''),
            'category': handout.get('category', 'clue'),
            'image_url': handout.get('image_url', ''),
            'attachment_url': handout.get('attachment_url', handout.get('image_url', '')),
            'attachment_type': handout.get('attachment_type', 'image/upload' if handout.get('image_url') else ''),
            'attachment_name': handout.get('attachment_name', ''),
            'allow_player_sharing': handout.get('allow_player_sharing', True) is True,
            'read': False,
            'sent_at': now,
        }
        await db.player_handouts.update_one(
            {'handout_id': handout_id, 'campaign_id': campaign_id, 'username': username},
            {
                '$set': delivery_patch,
                '$setOnInsert': {'id': str(uuid.uuid4()), 'saved': False},
                '$unset': {'read_at': ''},
            },
            upsert=True,
        )

    await db.handouts.update_one(
        {'id': handout_id, 'campaign_id': campaign_id},
        {'$addToSet': {'shared_with': {'$each': recipients}}, '$set': {'updated_at': now}},
    )
    return {
        "message": f"Shared with {len(recipients)} player(s)",
        "shared_count": len(recipients),
        "shared_with": recipients,
    }


@router.get("/player/handouts")
async def get_player_handouts(current_user: str = Depends(get_current_user)):
    """Player views handouts received from GMs."""
    items = await db.player_handouts.find(
        {'username': current_user},
        {'_id': 0}
    ).sort('sent_at', -1).to_list(100)
    return items


@router.get("/player/handouts/{handout_id}/share-options")
async def get_player_handout_share_options(handout_id: str, current_user: str = Depends(get_current_user)):
    """Player lists other campaign players they can share a received handout with."""
    handout = await _shareable_copy(handout_id, current_user)
    recipients = await _get_handout_recipients(handout.get('campaign_id', ''))
    visible = [item for item in recipients if item.get('username') != current_user]
    return {"recipients": visible, "count": len(visible)}


@router.patch("/player/handouts/{handout_id}/saved")
async def set_player_handout_saved(
    handout_id: str,
    data: Dict[str, Any],
    current_user: str = Depends(get_current_user)
):
    """Player saves or unsaves a received handout for their clue/item log."""
    saved = bool(data.get('saved'))
    result = await db.player_handouts.update_one(
        {'handout_id': handout_id, 'username': current_user},
        {'$set': {'saved': saved, 'saved_at': datetime.now(timezone.utc).isoformat() if saved else None}}
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Handout not found")
    return {"message": "Saved" if saved else "Unsaved", "saved": saved}


@router.post("/player/handouts/{handout_id}/share")
async def share_player_handout(
    handout_id: str,
    data: Dict[str, Any],
    current_user: str = Depends(get_current_user)
):
    """Player shares a received handout with selected eligible players in the same campaign."""
    handout = await _shareable_copy(handout_id, current_user)
    campaign_id = handout['campaign_id']
    allowed = await _get_handout_recipients(campaign_id)
    recipients = _selected_recipients(data, {
        item['username'] for item in allowed if item['username'] != current_user
    })

    now = datetime.now(timezone.utc).isoformat()
    created = 0
    for username in recipients:
        # Refreshing another player's saved or read copy is reserved for the GM.
        delivery = {
            'id': str(uuid.uuid4()),
            'handout_id': handout_id,
            'campaign_id': handout.get('campaign_id'),
            'username': username,
            'title': handout.get('title', 'Handout'),
            'content': handout.get('content', ''),
            'category': handout.get('category', 'clue'),
            'image_url': handout.get('image_url', ''),
            'attachment_url': handout.get('attachment_url', handout.get('image_url', '')),
            'attachment_type': handout.get('attachment_type', 'image/upload' if handout.get('image_url') else ''),
            'attachment_name': handout.get('attachment_name', ''),
            'allow_player_sharing': handout.get('allow_player_sharing', True) is True,
            'read': False,
            'saved': False,
            'sent_at': now,
            'shared_by': current_user,
        }
        result = await db.player_handouts.update_one(
            {'handout_id': handout_id, 'campaign_id': campaign_id, 'username': username},
            {'$setOnInsert': delivery}, upsert=True,
        )
        if result.upserted_id is not None:
            created += 1

    await db.player_handouts.update_one(
        {'handout_id': handout_id, 'campaign_id': campaign_id, 'username': current_user},
        {'$addToSet': {'shared_with': {'$each': recipients}}, '$set': {'last_shared_at': now}}
    )
    return {"message": f"Shared with {created} player(s)", "shared_count": created, "shared_with": recipients}


@router.patch("/player/handouts/{handout_id}/read")
async def mark_handout_read(handout_id: str, current_user: str = Depends(get_current_user)):
    """Player marks a handout as read."""
    result = await db.player_handouts.update_one(
        {'handout_id': handout_id, 'username': current_user},
        {'$set': {'read': True, 'read_at': datetime.now(timezone.utc).isoformat()}}
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Handout not found")
    return {"message": "Marked as read"}
