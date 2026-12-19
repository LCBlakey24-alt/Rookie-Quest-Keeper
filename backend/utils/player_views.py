"""Explicit public fields: GM notes and private character data never leave here."""

from utils.character_campaign_link import ACTIVE_LINK_STATUSES

CAMPAIGN_FIELDS = (
    'id', 'name', 'description', 'system', 'rules_edition', 'world_name',
    'world_genre', 'allow_exploding_dice', 'allow_epic_levels',
    'max_character_level', 'available_classes', 'created_at',
)
ENVIRONMENT_FIELDS = ('weather', 'time_of_day', 'season', 'terrain', 'temperature', 'background_image')
PARTY_FIELDS = ('id', 'name', 'character_name', 'character_class', 'class_name', 'level')


def player_campaign_summary(campaign):
    result = {key: campaign[key] for key in CAMPAIGN_FIELDS if key in campaign}
    environment = campaign.get('environment') or {}
    result['environment'] = {key: environment[key] for key in ENVIRONMENT_FIELDS if key in environment}
    return result


def player_party_member(character):
    return {key: character[key] for key in PARTY_FIELDS if key in character}


async def public_party_characters(database, campaign_id, limit=1000):
    """Only approved sheets. A removed membership overrides a stale active flag."""
    characters = await database.player_characters.find(
        {'campaign_id': campaign_id, 'campaign_join_status': {'$in': ACTIVE_LINK_STATUSES}},
        {'_id': 0, 'user_id': 1, **{field: 1 for field in PARTY_FIELDS}},
    ).to_list(limit)
    if not characters:
        return []

    # Membership changes can precede the sheet update. Check both identifiers
    # for legacy rosters where one of the links is absent.
    inactive = await database.campaign_members.find(
        {'campaign_id': campaign_id, 'status': {'$nin': ACTIVE_LINK_STATUSES}},
        {'_id': 0, 'user_id': 1, 'character_id': 1},
    ).to_list(None)
    users = {row['user_id'] for row in inactive if row.get('user_id')}
    ids = {row['character_id'] for row in inactive if row.get('character_id')}
    return [
        player_party_member(sheet) for sheet in characters
        if sheet.get('user_id') not in users and sheet.get('id') not in ids
    ]
