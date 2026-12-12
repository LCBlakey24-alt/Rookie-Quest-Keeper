"""Regression tests: PUT /characters/{id} must not be able to grant campaign access.

The PATCH path was hardened against self-serving campaign_id writes (see
test_character_patch_campaign_idor.py), but PUT /characters/{id} validates its
payload through PlayerCharacterUpdate and $sets every non-null field. While
PlayerCharacterUpdate carried campaign_id, any user could PUT their own
character with a campaign_id they merely knew, and the legacy membership
fallback in verify_campaign_membership then counted that character as proof of
membership -- the same hole, one verb over.

Linking a character to a campaign belongs to POST /characters/{id}/join-campaign
(which verifies membership first) and the invite/approval flows.
"""
import os
import sys
from pathlib import Path

os.environ.setdefault('MONGO_URL', 'mongodb://localhost:27017')
os.environ.setdefault('DB_NAME', 'rook_test')
os.environ.setdefault('JWT_SECRET_KEY', 'test-secret')
os.environ.setdefault('APP_URL', 'http://localhost:3000')
os.environ.setdefault('CORS_ORIGINS', 'http://localhost:3000')

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from models import PlayerCharacterUpdate
from routes.characters import (
    _PASSTHROUGH_CHARACTER_FIELDS,
    model_update_payload,
    passthrough_character_fields,
)

ATTACK_PAYLOAD = {
    'name': 'Alfi',
    'campaign_id': 'victim-campaign-id',
    'campaign_name': 'Someone Else Campaign',
    'campaign_join_status': 'active',
}


def test_update_model_has_no_campaign_id_field():
    assert 'campaign_id' not in PlayerCharacterUpdate.model_fields
    assert 'campaign_name' not in PlayerCharacterUpdate.model_fields
    assert 'campaign_join_status' not in PlayerCharacterUpdate.model_fields


def test_update_model_silently_drops_campaign_id():
    # Lenient, not rejecting: an old client that still sends campaign_id gets
    # its ordinary fields applied and the campaign link ignored.
    update = PlayerCharacterUpdate.model_validate(model_update_payload(ATTACK_PAYLOAD))
    dumped = update.model_dump()
    assert 'campaign_id' not in dumped
    assert dumped['name'] == 'Alfi'


def test_put_update_data_cannot_carry_campaign_id():
    # Mirror apply_character_update's update_data construction: validated
    # model fields plus the raw passthrough dict fields.
    update = PlayerCharacterUpdate.model_validate(model_update_payload(ATTACK_PAYLOAD))
    update_data = {key: value for key, value in update.model_dump().items() if value is not None}
    update_data.update(passthrough_character_fields(ATTACK_PAYLOAD))
    assert 'campaign_id' not in update_data
    assert 'campaign_name' not in update_data
    assert 'campaign_join_status' not in update_data
    assert update_data['name'] == 'Alfi'


def test_passthrough_fields_exclude_campaign_link_fields():
    assert 'campaign_id' not in _PASSTHROUGH_CHARACTER_FIELDS
    assert 'campaign_name' not in _PASSTHROUGH_CHARACTER_FIELDS
    assert 'campaign_join_status' not in _PASSTHROUGH_CHARACTER_FIELDS
