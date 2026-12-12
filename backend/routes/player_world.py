"""Player view of the NPCs and places the GM has revealed to the party.

Spoiler control lives with the GM: a record appears here only once the GM marks
it known to the party, and then only the fields below leave the server. GM
descriptions, notes, backstory, roles, stat blocks and locations never do; the
only descriptive text is the summary the GM wrote for players.
"""
from typing import Any, Dict

from fastapi import APIRouter, Depends

from config import db
from utils.auth import get_current_user, verify_campaign_membership

router = APIRouter()

PLAYER_NPC_FIELDS = ('id', 'name', 'portrait_url', 'image_url', 'player_summary')
PLAYER_LOCATION_FIELDS = ('id', 'name', 'location_type', 'player_summary')


def _text(value: Any) -> str:
    return value if isinstance(value, str) else ''


def player_npc(npc: Dict[str, Any]) -> Dict[str, Any]:
    return {
        'id': _text(npc.get('id')),
        'name': _text(npc.get('name')) or 'Unnamed NPC',
        'portrait_url': _text(npc.get('portrait_url')) or _text(npc.get('image_url')),
        'player_summary': _text(npc.get('player_summary')),
    }


def player_location(location: Dict[str, Any]) -> Dict[str, Any]:
    return {
        'id': _text(location.get('id')),
        'name': _text(location.get('name')) or 'Unnamed place',
        'location_type': _text(location.get('location_type')),
        'player_summary': _text(location.get('player_summary')),
    }


def _known_filter(campaign_id: str) -> Dict[str, Any]:
    return {'campaign_id': campaign_id, 'player_discovery_status': 'known'}


def _projection(fields) -> Dict[str, int]:
    # Fetch only the public fields, so GM-only text is never read into the reply.
    return {'_id': 0, **{field: 1 for field in fields}}


@router.get('/player/campaign/{campaign_id}/npcs')
async def list_player_npcs(campaign_id: str, username: str = Depends(get_current_user)):
    await verify_campaign_membership(campaign_id, username)
    npcs = await db.npcs.find(_known_filter(campaign_id), _projection(PLAYER_NPC_FIELDS)).to_list(1000)
    return sorted((player_npc(npc) for npc in npcs), key=lambda item: item['name'].casefold())


@router.get('/player/campaign/{campaign_id}/locations')
async def list_player_locations(campaign_id: str, username: str = Depends(get_current_user)):
    await verify_campaign_membership(campaign_id, username)
    locations = await db.locations.find(_known_filter(campaign_id), _projection(PLAYER_LOCATION_FIELDS)).to_list(1000)
    return sorted((player_location(location) for location in locations), key=lambda item: item['name'].casefold())
