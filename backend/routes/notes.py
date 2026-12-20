"""Notes routes: in-game notes, session recap, player notes, timeline."""
from fastapi import APIRouter, HTTPException, Depends, status
from config import db, logger
from utils.auth import (
    get_current_user, verify_campaign_ownership, verify_campaign_membership,
    check_ai_access, record_ai_usage
)
from utils.character_campaign_link import ACTIVE_LINK_STATUSES
from utils.helpers import get_campaign_context
from models import (
    InGameNote, InGameNoteCreate, SessionRecap, PlayerNote,
    PlayerNoteCreate, PlayerNoteUpdate, TimelineEvent, TimelineEventCreate, GMNoteSync
)
from typing import Any, Dict, Optional, List
import uuid
from datetime import datetime, timezone
from utils.llm_provider import LlmChat, UserMessage, get_llm_api_key
from utils.session_note_sync import apply_session_note_world_sync, propose_session_note_world_sync
from utils.resilient_records import serialise_records

router = APIRouter()

def _source_boundary() -> str:
    """The campaign source boundary, imported late.

    routes.ai is imported inside the call rather than at module import
    time, which is the pattern rook_chat.py already uses here to avoid a
    circular import between the route modules.
    """
    from routes.ai import ai_source_boundary_fragment
    return ai_source_boundary_fragment()


async def _approved_campaign_characters(campaign_id: str, character_ids: Optional[List[str]] = None):
    """Only active sheets may receive new notes or recaps, including legacy links."""
    query = {'campaign_id': campaign_id, 'campaign_join_status': {'$in': ACTIVE_LINK_STATUSES}}
    if character_ids is not None:
        query['id'] = {'$in': character_ids}
    characters = await db.player_characters.find(
        query, {'_id': 0, 'id': 1, 'user_id': 1},
    ).to_list(None)

    # A refusal may have been saved before the sheet's join status changed.
    # Never truncate this check and treat later refusals as pre-roster links.
    members = await db.campaign_members.find(
        {'campaign_id': campaign_id},
        {'_id': 0, 'user_id': 1, 'character_id': 1, 'status': 1},
    ).to_list(None)
    inactive = [m for m in members if m.get('status') not in ACTIVE_LINK_STATUSES]
    users = {m['user_id'] for m in inactive if m.get('user_id')}
    ids = {m['character_id'] for m in inactive if m.get('character_id')}
    return [
        character for character in characters
        if character.get('user_id') and character.get('id')
        and character['user_id'] not in users and character['id'] not in ids
    ]


async def _timeline_access(username: str, campaign_id: Optional[str] = None):
    """Map each accessible campaign to the reader's own active character IDs."""
    query = {'user_id': username}
    if campaign_id is not None:
        query['campaign_id'] = campaign_id
    memberships = await db.campaign_members.find(
        query, {'_id': 0, 'campaign_id': 1, 'status': 1},
    ).to_list(None)
    inactive = {m.get('campaign_id') for m in memberships if m.get('status') not in ACTIVE_LINK_STATUSES}
    access = {
        m['campaign_id']: set() for m in memberships
        if m.get('campaign_id') and m['campaign_id'] not in inactive
    }
    characters = await db.player_characters.find(
        {**query, 'campaign_join_status': {'$in': ACTIVE_LINK_STATUSES}},
        {'_id': 0, 'id': 1, 'campaign_id': 1},
    ).to_list(None)
    for character in characters:
        cid = character.get('campaign_id')
        if cid and cid not in inactive:
            owned = access.setdefault(cid, set())
            if character.get('id'):
                owned.add(character['id'])
    return access


@router.post("/campaigns/{campaign_id}/ingame-notes", response_model=InGameNote, status_code=status.HTTP_201_CREATED)
async def create_ingame_note(campaign_id: str, note_data: InGameNoteCreate, username: str = Depends(get_current_user)):
    await verify_campaign_ownership(campaign_id, username)
    
    note_dict = note_data.model_dump()
    if not note_dict.get('session_date'):
        note_dict['session_date'] = datetime.now(timezone.utc).isoformat()
    
    note_obj = InGameNote(campaign_id=campaign_id, **note_dict)
    doc = note_obj.model_dump()
    await db.ingame_notes.insert_one(doc)
    return note_obj

# Validated per record rather than as a list; see utils/resilient_records.
# response_model=List[...] made one drifted record a 500 for the whole
# collection, which is how a campaign's NPCs went missing (#740).
@router.get("/campaigns/{campaign_id}/ingame-notes")
async def get_ingame_notes(campaign_id: str, username: str = Depends(get_current_user)):
    await verify_campaign_ownership(campaign_id, username)
    
    notes = await db.ingame_notes.find({'campaign_id': campaign_id}, {'_id': 0}).sort('created_at', -1).to_list(1000)
    return serialise_records(InGameNote, notes, required={'campaign_id': campaign_id, 'content': ''})


@router.post("/campaigns/{campaign_id}/ingame-notes/{note_id}/sync")
async def sync_ingame_note_world_state(
    campaign_id: str,
    note_id: str,
    request: Optional[Dict[str, Any]] = None,
    username: str = Depends(get_current_user),
):
    """Say what a note suggests. Change nothing unless the GM approved it.

    This used to apply straight away, and the Live Play note box called it the
    moment a note was saved. Typing "Rina died" into the session log therefore
    set a real player character's hit points to zero, marked them dead and
    rewrote their notes -- and a note about an NPC travelling created a
    campaign location -- with no review step anywhere. Rook and deterministic
    detection suggest; the GM decides.

    A plain POST now previews. Applying needs apply=true AND an explicit list
    of proposal ids taken from a preview, so an approval always names exactly
    what it approves. There is deliberately no "apply everything" option.
    """
    await verify_campaign_ownership(campaign_id, username)

    note = await db.ingame_notes.find_one({'id': note_id, 'campaign_id': campaign_id}, {'_id': 0})
    if not note:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note not found")

    payload = request or {}
    if not payload.get('apply'):
        preview = await propose_session_note_world_sync(db, campaign_id, note)
        return {
            'note_id': preview['note_id'],
            'proposals': preview['proposals'],
            'applied_updates': [],
            'touched_collections': [],
            'preview': True,
        }

    approved_ids = payload.get('approved_ids')
    if not isinstance(approved_ids, list) or not approved_ids:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail='approved_ids must list the proposal ids being approved.',
        )

    return await apply_session_note_world_sync(db, campaign_id, note, approved_ids)

@router.delete("/campaigns/{campaign_id}/ingame-notes/{note_id}")
async def delete_ingame_note(campaign_id: str, note_id: str, username: str = Depends(get_current_user)):
    await verify_campaign_ownership(campaign_id, username)
    
    result = await db.ingame_notes.delete_one({'id': note_id, 'campaign_id': campaign_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note not found")
    return {'message': 'Note deleted successfully'}

# ==================== SESSION RECAP & PLAYER NOTES ROUTES ====================

@router.post("/campaigns/{campaign_id}/session-recaps")
async def generate_and_sync_session_recap(campaign_id: str, username: str = Depends(get_current_user)):
    """
    GM generates a session recap from notes and syncs it to all players in the campaign.
    This reads ingame-notes, generates AI recap, and saves to all linked players.
    """
    await verify_campaign_ownership(campaign_id, username)
    
    # Get campaign details
    campaign = await db.campaigns.find_one({'id': campaign_id}, {'_id': 0})
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    
    # Get all ingame notes
    notes = await db.ingame_notes.find(
        {'campaign_id': campaign_id}, 
        {'_id': 0}
    ).sort('created_at', -1).to_list(100)
    
    if not notes:
        raise HTTPException(status_code=400, detail="No notes available to summarize")
    
    # Generate recap using AI
    notes_text = "\n\n".join([
        f"[{note.get('session_date', note.get('created_at', 'Unknown'))}] {note['content']}" 
        for note in notes
    ])
    
    prompt = f"""You are a fantasy storyteller. Based on these tabletop RPG session notes, create an engaging narrative recap that could be read aloud at the start of the next session. Write it in second person ("You") addressing the party.

Session Notes:
{notes_text}

Create a vivid, dramatic recap (2-4 paragraphs) that:
- Summarizes key events in narrative form
- Mentions important NPCs, locations, and discoveries
- Ends with a hook or question to build anticipation
- Uses evocative fantasy language

Write the recap now:"""

    try:
        can_use_ai = await check_ai_access(username, 'ai')
        if not can_use_ai:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="AI recap generation is not available for this account."
            )
        
        llm_chat = LlmChat(
            api_key=get_llm_api_key("openai"),
            session_id=f"session-recap-{campaign_id}",
            system_message=(
                "You are a creative fantasy storyteller who writes engaging session recaps for tabletop RPG groups.\n\n"
                + _source_boundary()
            )
        )
        llm_chat.with_model('openai', 'gpt-4o-mini')
        
        user_message = UserMessage(text=prompt)
        response = await llm_chat.send_message(user_message)
        recap_content = response
        
        await record_ai_usage(username)
        
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"AI recap generation failed: {e}")
        raise HTTPException(status_code=500, detail="Failed to generate recap")
    
    # Deliver only to approved campaign players. Pending/removed character
    # links remain stored for safe approval/rejoin flows but do not receive
    # campaign content.
    player_characters = await _approved_campaign_characters(campaign_id)
    player_user_ids = list({char['user_id'] for char in player_characters if char.get('user_id')})
    
    # Create session recap for each player
    session_date = datetime.now(timezone.utc).isoformat()
    recaps_created = 0
    
    for player_user_id in player_user_ids:
        recap = SessionRecap(
            campaign_id=campaign_id,
            campaign_name=campaign.get('name', 'Unknown Campaign'),
            user_id=player_user_id,
            content=recap_content,
            session_date=session_date,
            created_by=username
        )
        await db.session_recaps.insert_one(recap.model_dump())
        recaps_created += 1
    
    return {
        "message": f"Recap generated and synced to {recaps_created} players!",
        "recap": recap_content,
        "players_synced": recaps_created
    }


@router.get("/player/session-recaps")
async def get_player_session_recaps(username: str = Depends(get_current_user)):
    """Get all session recaps shared with the current player"""
    recaps = await db.session_recaps.find(
        {'user_id': username},
        {'_id': 0}
    ).sort('created_at', -1).to_list(100)
    return recaps


@router.get("/player/notes")
async def get_player_notes(username: str = Depends(get_current_user)):
    """Get all personal notes created by the player"""
    notes = await db.player_notes.find(
        {'user_id': username},
        {'_id': 0}
    ).sort('updated_at', -1).to_list(100)
    return notes


@router.post("/player/notes", status_code=status.HTTP_201_CREATED)
async def create_player_note(note_data: PlayerNoteCreate, username: str = Depends(get_current_user)):
    """Create a personal player note"""
    campaign_name = None
    if note_data.campaign_id:
        campaign = await verify_campaign_membership(note_data.campaign_id, username)
        campaign_name = campaign.get('name')
    
    note = PlayerNote(
        user_id=username,
        campaign_id=note_data.campaign_id,
        campaign_name=campaign_name,
        title=note_data.title,
        content=note_data.content
    )
    await db.player_notes.insert_one(note.model_dump())
    return note.model_dump()


@router.put("/player/notes/{note_id}")
async def update_player_note(note_id: str, note_data: PlayerNoteUpdate, username: str = Depends(get_current_user)):
    """Update a personal player note"""
    update_dict = {k: v for k, v in note_data.model_dump().items() if v is not None}
    update_dict['updated_at'] = datetime.now(timezone.utc).isoformat()
    
    result = await db.player_notes.update_one(
        {'id': note_id, 'user_id': username},
        {'$set': update_dict}
    )
    
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Note not found")
    
    note = await db.player_notes.find_one({'id': note_id, 'user_id': username}, {'_id': 0})
    return note


@router.delete("/player/notes/{note_id}")
async def delete_player_note(note_id: str, username: str = Depends(get_current_user)):
    """Delete a personal player note"""
    result = await db.player_notes.delete_one({'id': note_id, 'user_id': username})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Note not found")
    return {'message': 'Note deleted successfully'}


# ==================== CAMPAIGN TIMELINE ====================

def public_timeline_event(event):
    result = {key: value for key, value in event.items() if key != '_id'}
    result['type'] = result.get('type') or result.get('event_type') or 'session'
    result['created_at'] = result.get('created_at') or result.get('timestamp') or ''
    result['in_game_date'] = result.get('in_game_date') or ''
    return result


# Timeline events made from older shared notes have no explicit audience.
# The associated character IDs are the only evidence of who received them.
def _player_timeline(events, access):
    visible = []
    for event in events:
        owned = access.get(event.get('campaign_id'))
        if owned is None:
            continue
        audience = event.get('audience')
        if audience is None:
            related = event.get('related_character_ids', [])
            if not isinstance(related, list):
                continue
            if related and not any(isinstance(cid, str) and cid in owned for cid in related):
                continue
        elif audience != 'campaign':
            continue
        row = public_timeline_event(event)
        visible.append({key: row[key] for key in (
            'id', 'campaign_id', 'type', 'event_type', 'title', 'description',
            'session_number', 'in_game_date', 'created_at', 'timestamp', 'related_location_id',
        ) if key in row})
    return visible


@router.get("/campaigns/{campaign_id}/timeline")
async def get_campaign_timeline(campaign_id: str, username: str = Depends(get_current_user), has_location: bool = False):
    """Get timeline events for a campaign (accessible to GMs and linked players).

    ``has_location=true`` returns only events tied to a location, from the
    whole timeline rather than the newest 200, so Live Play can show which
    places the party has already been to however long the campaign runs.
    """
    campaign = await verify_campaign_membership(campaign_id, username)

    query = {'campaign_id': campaign_id}
    limit = 200
    if has_location:
        query['related_location_id'] = {'$nin': [None, '']}
        limit = 5000
    events = await db.timeline_events.find(
        query,
        {'_id': 0}
    ).sort('timestamp', -1).to_list(limit)
    
    if campaign.get('dm_user_id') == username:
        return {'events': [public_timeline_event(event) for event in events]}
    return {'events': _player_timeline(events, await _timeline_access(username, campaign_id))}


@router.post("/campaigns/{campaign_id}/timeline", status_code=status.HTTP_201_CREATED)
async def create_timeline_event(campaign_id: str, event_data: TimelineEventCreate, username: str = Depends(get_current_user)):
    """GM creates a timeline event"""
    await verify_campaign_ownership(campaign_id, username)
    
    event = TimelineEvent(
        campaign_id=campaign_id,
        event_type=event_data.event_type,
        title=event_data.title,
        description=event_data.description,
        session_number=event_data.session_number,
        in_game_date=event_data.in_game_date,
        related_npc_id=event_data.related_npc_id,
        related_location_id=event_data.related_location_id,
        related_character_ids=event_data.related_character_ids,
        created_by=username
    )
    
    await db.timeline_events.insert_one({**event.model_dump(), 'audience': 'campaign'})
    return public_timeline_event(event.model_dump())


@router.delete("/campaigns/{campaign_id}/timeline/{event_id}")
async def delete_timeline_event(campaign_id: str, event_id: str, username: str = Depends(get_current_user)):
    await verify_campaign_ownership(campaign_id, username)
    result = await db.timeline_events.delete_one({'id': event_id, 'campaign_id': campaign_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Timeline event not found")
    return {'message': 'Timeline event deleted'}


@router.post("/campaigns/{campaign_id}/sync-note")
async def sync_gm_note_to_players(campaign_id: str, note_data: GMNoteSync, username: str = Depends(get_current_user)):
    """
    GM syncs a note to specific players or all players in campaign.
    Only a whole-campaign share may also create a public timeline event.
    """
    await verify_campaign_ownership(campaign_id, username)
    
    campaign = await db.campaigns.find_one({'id': campaign_id}, {'_id': 0, 'name': 1})
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    
    # Get only approved target characters. Pending and removed memberships
    # retain their campaign link for workflow/history but cannot receive GM
    # notes until approved again.
    characters = await _approved_campaign_characters(
        campaign_id,
        note_data.target_character_ids or None,
    )

    if not characters:
        return {"message": "No characters found in campaign to sync", "synced_count": 0}
    
    # One personal copy per account, even if several sheets are selected.
    notes_created = 0
    for user_id in dict.fromkeys(char['user_id'] for char in characters):
        note = PlayerNote(
            user_id=user_id,
            campaign_id=campaign_id,
            campaign_name=campaign.get('name', 'Unknown'),
            title=note_data.title or f"GM Note - {note_data.note_type.replace('_', ' ').title()}",
            content=note_data.note_content
        )
        await db.player_notes.insert_one(note.model_dump())
        notes_created += 1
    
    # Sharing with a subset must never also post an excerpt to the whole table.
    timeline_event_id = None
    if note_data.create_timeline_event and not note_data.target_character_ids:
        event = TimelineEvent(
            campaign_id=campaign_id,
            event_type=note_data.note_type,
            title=note_data.title or "GM Update",
            description=note_data.note_content[:200] + "..." if len(note_data.note_content) > 200 else note_data.note_content,
            related_character_ids=[c['id'] for c in characters],
            created_by=username
        )
        await db.timeline_events.insert_one({**event.model_dump(), 'audience': 'campaign'})
        timeline_event_id = event.id
    
    return {
        "message": f"Note synced to {notes_created} players",
        "synced_count": notes_created,
        "timeline_event_id": timeline_event_id
    }


@router.get("/player/timeline")
async def get_player_timeline(username: str = Depends(get_current_user)):
    """Get all timeline events from campaigns the player is part of"""
    access = await _timeline_access(username)
    
    if not access:
        return []

    # Stale links must not keep a deleted campaign visible in the combined feed.
    campaigns = await db.campaigns.find({'id': {'$in': list(access)}}, {'_id': 0, 'id': 1}).to_list(None)
    events = await db.timeline_events.find(
        {'campaign_id': {'$in': [campaign['id'] for campaign in campaigns]}},
        {'_id': 0}
    ).sort('timestamp', -1).to_list(200)
    
    return _player_timeline(events, access)


# ==================== PLAYER ROUTES ====================
