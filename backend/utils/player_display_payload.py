"""One-way, player-safe field contract for GM-authored second-screen states.

Campaign display snapshots are readable by campaign *members*, not just GMs.
Never store/broadcast/return an entire arbitrary GM payload to that audience.
This is an output allowlist, not an HTML/content moderation mechanism: text
intentionally entered as a public title/caption/description will be displayed.
"""
import re
from typing import Any, Dict

# Only opaque per-fight references may cross the player display boundary.
# Saved encounter IDs and GM labels are never copied into this field.
BATTLE_ID = re.compile(r'rqk-battle-[0-9a-f]{32}')

DISPLAY_MODES = frozenset({
    'blank', 'title', 'image', 'npc-grid', 'combat', 'battle-start',
    'group-check', 'table-result', 'end-session-stats', 'shop',
})

COMMON = frozenset({'display_target', 'title', 'subtitle', 'eyebrow', 'caption', 'banner'})
MODE_FIELDS = {
    'blank': set(),
    'title': {'party'},
    'image': {'image_url', 'party'},
    'npc-grid': {'npcs', 'party'},
    'combat': {
        'party', 'tokens', 'map_url', 'round', 'round_number',
        'active_id', 'activeCombatantId', 'turn_id', 'current_turn_id',
        'battle_started_at',
        # The map's scale and grid. Token coordinates are percentages, so a
        # distance in feet cannot be worked out without them, and a player
        # client cannot show how far its character may still move.
        'feet_per_square', 'grid_cols', 'grid_rows',
        # One of the public generic terrains (checked below), shown when the
        # battlefield has no picture. Never a URL or free text.
        'terrain_type',
        # A map painted square by square in the Map Builder has no picture.
        # Only its floor names travel (checked below); walls, doors, objects
        # and fog never do.
        'terrain_grid',
    },
    'battle-start': {'party'},
    # The request id is what a player's roll names to join this check, and
    # the status says whether it is still collecting. Neither is private:
    # the id is a random token minted by the GM's screen for this request.
    'group-check': {
        'party', 'results', 'dc', 'check_name', 'notation', 'ability',
        'id', 'group_check_id', 'status', 'requested_at', 'last_result_at',
    },
    'table-result': {'die', 'roll', 'result', 'party'},
    'end-session-stats': {'campaignName', 'generated_at', 'session', 'allTime'},
    'shop': {'image_url', 'party', 'items'},
}

# Compatibility aliases here are limited to known player-display readers.
PARTY = frozenset({
    'id', 'character_id', 'characterId', 'player_id', 'playerId',
    'name', 'character_name', 'characterName', 'display_name', 'displayName',
    'playerName', 'player_name', 'className', 'class_name', 'character_class',
    'class', 'race', 'level', 'imageUrl', 'image_url', 'avatar_url',
    'portrait_url', 'character_image', 'hp', 'currentHp', 'maxHp',
    'hpPercent', 'hpStatus', 'initiative', 'initiativeLabel',
    'speed', 'passivePerception', 'ac',
    # Map position as a percentage, so heroes stand on the battle map.
    'x', 'y',
})
NPC = frozenset({'id', 'name', 'subtitle', 'description', 'image_url'})
TOKEN = frozenset({
    # Legacy combat subtitles could contain GM roles or affiliations.
    # The public roster derives its label from the token type.
    'id', 'type', 'name', 'image_url', 'x', 'y',
    'initiative', 'initiativeLabel', 'position', 'token_x', 'token_y',
    'kind',
    # Which character stands on this token. Without it the server cannot
    # tell whose token a player is asking to move, so every player would
    # have to be trusted with every token or with none. A character id is
    # not private: the party list already names the characters on screen.
    'character_id', 'characterId',
})
# Mirrors frontend/src/data/genericCombatTerrain.js.
GENERIC_TERRAINS = frozenset({
    'stone', 'cobblestone', 'grass', 'dirt', 'sand', 'wood', 'water', 'snow', 'mud', 'lava',
})
# Floor names a painted map may show. Anything else becomes 'empty'.
TERRAIN_CELLS = GENERIC_TERRAINS | {'empty', 'void'}
MAX_TERRAIN_SQUARES = 100
SHOP_ITEM = frozenset({'name', 'price', 'quantity'})
BANNER = frozenset({'id', 'eyebrow', 'title', 'text', 'subtitle', 'tone'})
RESULT = frozenset({
    'id', 'character_id', 'characterId', 'player_id', 'playerId',
    'name', 'character_name', 'characterName', 'display_name', 'displayName',
    'playerName', 'player_name', 'actor', 'actor_name',
    'total', 'roll_total', 'value', 'natural', 'natural_roll',
    'created_at', 'updated_at', 'rolled_at', 'timestamp', 'visibleRolls', 'rolls',
})
DIE = frozenset({'sides', 'result', 'dropped'})
# Character identifiers are already public on the campaign party roster.
# Keep them in the safe recap so two identically named characters never merge.
AWARD = frozenset({'title', 'name', 'value', 'character_id'})
ACTOR = frozenset({'name', 'rolls', 'nat20s', 'nat1s', 'character_id'})
SESSION = frozenset({
    'nat20s', 'nat1s', 'awards', 'actors', 'playerRolls',
    'totalRolls', 'totalDice', 'gmRolls',
})
ALL_TIME = frozenset({'totalRolls', 'totalDice', 'nat20s', 'nat1s'})


def _scalar_fields(value: Any, allowed: frozenset) -> Dict[str, Any]:
    """Copy explicitly approved primitive fields; never pass nested GM objects."""
    if not isinstance(value, dict):
        return {}
    return {
        key: entry for key, entry in value.items()
        if key in allowed and (entry is None or isinstance(entry, (str, int, float, bool)))
    }


def _safe_list(value: Any, fields: frozenset) -> list:
    if not isinstance(value, list):
        return []
    return [_scalar_fields(item, fields) for item in value if isinstance(item, dict)][:200]


def _visible_token(token: dict) -> bool:
    for field in ('hidden', 'is_hidden', 'gm_only', 'secret'):
        if token.get(field) is True or token.get(field) == 'true':
            return False
    for field in ('visible', 'is_visible', 'player_visible', 'show_to_players'):
        if token.get(field) is False or token.get(field) == 'false':
            return False
    return str(token.get('visibility', '')).strip().lower() not in {
        'hidden', 'secret', 'private', 'gm', 'gm-only', 'gm_only',
    }


def sanitize_player_display_payload(mode: str, payload: Any) -> Dict[str, Any]:
    """Sanitize both new writes and older saved display reads."""
    if not isinstance(payload, dict):
        return {}
    out = _scalar_fields(payload, COMMON | MODE_FIELDS.get(mode, set()))
    battle_id = payload.get('combat_id')
    if mode == 'combat' and isinstance(battle_id, str) and BATTLE_ID.fullmatch(battle_id):
        out['combat_id'] = battle_id
    if out.get('display_target') not in (None, 'standing-tv', 'virtual-table'):
        out.pop('display_target', None)
    if isinstance(payload.get('banner'), dict):
        out['banner'] = _scalar_fields(payload['banner'], BANNER)
    if 'party' in MODE_FIELDS.get(mode, set()) and isinstance(payload.get('party'), list):
        party = payload['party']
        if mode == 'combat':
            party = [item for item in party if isinstance(item, dict) and _visible_token(item)]
        out['party'] = _safe_list(party, PARTY)
    if mode == 'image':
        # Older Uploads sent an inline image with the filename as title and
        # the GM's notes as caption. They had no party list. Redact ambiguous
        # snapshots on read too, preserving intentional scenes and new maps.
        if payload.get('public_image_text') is True:
            out['public_image_text'] = True
        elif not isinstance(out.get('party'), list) and str(out.get('image_url', ''))[:11].lower() == 'data:image/':
            out.pop('title', None)
            out.pop('caption', None)
    if mode == 'npc-grid' and isinstance(payload.get('npcs'), list):
        out['npcs'] = _safe_list(payload['npcs'], NPC)
    if mode == 'shop' and isinstance(payload.get('items'), list):
        out['items'] = _safe_list(
            [item for item in payload['items'] if isinstance(item, dict) and _visible_token(item)],
            SHOP_ITEM,
        )
    if 'terrain_type' in out and str(out['terrain_type']).strip().lower() not in GENERIC_TERRAINS:
        out.pop('terrain_type')
    elif 'terrain_type' in out:
        out['terrain_type'] = str(out['terrain_type']).strip().lower()
    if mode == 'combat' and isinstance(payload.get('terrain_grid'), list):
        grid = _terrain_grid(payload['terrain_grid'])
        if grid:
            out['terrain_grid'] = grid
    if mode == 'combat' and isinstance(payload.get('tokens'), list):
        out['tokens'] = [
            _token_payload(item) for item in payload['tokens']
            if isinstance(item, dict) and _visible_token(item)
        ][:200]
    if mode == 'combat':
        # Never treat an invalid roster as permission to show the full party.
        for key in ('party', 'tokens'):
            if key in payload and not isinstance(payload[key], list):
                out[key] = []
        # A turn pointer must not disclose an omitted creature. Both the
        # combat table and the manual HUD can publish a player's turn.
        party_ids = {
            str(member[key]) for member in out.get('party', [])
            for key in ('id', 'character_id', 'characterId') if member.get(key)
        }
        visible_ids = party_ids | {f'player-{member_id}' for member_id in party_ids}
        visible_ids.update(str(token['id']) for token in out.get('tokens', []) if token.get('id'))
        for key in ('active_id', 'activeCombatantId', 'turn_id', 'current_turn_id'):
            if key in out and str(out[key]) not in visible_ids:
                out[key] = ''
    if mode == 'group-check' and isinstance(payload.get('results'), list):
        results = []
        for item in payload['results'][:200]:
            if not isinstance(item, dict):
                continue
            result = _scalar_fields(item, RESULT)
            for field in ('visibleRolls', 'rolls'):
                if isinstance(item.get(field), list):
                    result[field] = _safe_list(item[field], DIE)
            results.append(result)
        out['results'] = results
    if mode == 'end-session-stats':
        session = payload.get('session')
        if isinstance(session, dict):
            out['session'] = _scalar_fields(session, SESSION)
            if isinstance(session.get('awards'), list):
                out['session']['awards'] = _safe_list(session['awards'], AWARD)
            if isinstance(session.get('actors'), list):
                out['session']['actors'] = _safe_list(session['actors'], ACTOR)
        if isinstance(payload.get('allTime'), dict):
            out['allTime'] = _scalar_fields(payload['allTime'], ALL_TIME)
    return out


def public_display_state(state: Dict[str, Any]) -> Dict[str, Any]:
    """The member-safe view of a stored display state, for reads and broadcasts."""
    # Older snapshots may predate this allowlist. Never send their private fields
    # to campaign members just because they were saved by an earlier version.
    mode = state.get('mode', 'blank')
    unsupported_legacy_mode = mode not in DISPLAY_MODES
    if unsupported_legacy_mode:
        mode = 'blank'
    return {
        **{key: state[key] for key in (
            'campaign_id', 'sync_id', 'sequence', 'updated_at',
            'updated_by', 'delivery_ack', 'source_tab',
        ) if key in state},
        'mode': mode,
        'payload': {} if unsupported_legacy_mode else sanitize_player_display_payload(mode, state.get('payload')),
    }


def _terrain_cell(value: Any) -> str:
    name = value.strip().lower() if isinstance(value, str) else ''
    return name if name in TERRAIN_CELLS else 'empty'


def _terrain_grid(rows: list) -> list:
    """Floor names only, at most 100 x 100. Nested map data is dropped."""
    grid = [
        [_terrain_cell(cell) for cell in row[:MAX_TERRAIN_SQUARES]]
        for row in rows[:MAX_TERRAIN_SQUARES] if isinstance(row, list)
    ]
    return grid if any(grid) else []


def _token_payload(value: dict) -> dict:
    item = _scalar_fields(value, TOKEN)
    if isinstance(value.get('position'), dict):
        item['position'] = _scalar_fields(value['position'], frozenset({'x', 'y'}))
    return item
