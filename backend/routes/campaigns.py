"""Campaign routes: CRUD, settings, custom rules, invites, members."""
from fastapi import APIRouter, HTTPException, Depends, status, UploadFile, File
from config import db, logger
from pymongo import ReturnDocument
from utils.auth import (
    get_current_user, verify_campaign_ownership, verify_campaign_membership,
)
from models import (
    Campaign, CampaignCreate, CampaignSetting, CampaignSettingUpdate,
    CampaignWorldSettingUpdate, CustomRulesUpload, CampaignInvite, CampaignMember,
    CampaignEnvironmentUpdate, CustomRuleset
)
from typing import List, Optional, Dict, Any
import uuid
import secrets
import json
from datetime import datetime, timezone
from utils.ws_manager import ws_manager
from utils.seasonal_weather import read_forecast, resolve_weather
from utils.uploads import read_upload_capped
from utils.campaign_join import ensure_invite_usable, requested_membership_status
from utils.ruleset_sharing import ACTIVE_MEMBER_QUERY, account_ids_for_usernames, active_member_usernames
from utils.resilient_records import serialise_records

try:
    import fitz  # PyMuPDF
except ImportError:
    fitz = None

router = APIRouter()

from utils.campaign_cleanup_scope import (  # noqa: E402
    CAMPAIGN_SWEEP_EXCLUSIONS,
    PERSONAL_CAMPAIGN_REFERENCES,
    USER_HOMEBREW_CAMPAIGN_REFERENCES,
    USER_PLAYTEST_CAMPAIGN_REFERENCES,
)


def _db_collection(name: str):
    try:
        return db[name]
    except (TypeError, KeyError, AttributeError):
        return getattr(db, name, None)


async def _campaign_collection_names() -> List[str]:
    list_names = getattr(db, 'list_collection_names', None)
    if callable(list_names):
        return await list_names()

    # Small in-memory test databases expose collections as attributes.
    return [
        name for name, value in vars(db).items()
        if hasattr(value, 'delete_many')
    ]


async def cleanup_campaign_data(campaign_id: str) -> Dict[str, Any]:
    """Remove campaign-owned records while preserving user-owned content."""
    now = datetime.now(timezone.utc).isoformat()
    deleted: Dict[str, int] = {}
    detached: Dict[str, int] = {}
    references_removed: Dict[str, int] = {}

    for collection_name in await _campaign_collection_names():
        if collection_name in CAMPAIGN_SWEEP_EXCLUSIONS:
            continue
        collection = _db_collection(collection_name)
        if collection is None or not hasattr(collection, 'delete_many'):
            continue
        result = await collection.delete_many({'campaign_id': campaign_id})
        if result.deleted_count:
            deleted[collection_name] = result.deleted_count

    # Character sheets and personal notes/journals belong to players. Detach
    # them so campaign deletion cannot destroy another user's personal data.
    player_characters = _db_collection('player_characters')
    if player_characters is not None:
        result = await player_characters.update_many(
            {'campaign_id': campaign_id},
            {'$set': {
                'campaign_id': None,
                'campaign_name': None,
                'campaign_join_status': None,
                'updated_at': now,
            }}
        )
        if result.modified_count:
            detached['player_characters'] = result.modified_count
        # Characters the GM offered to this campaign go back to being free.
        offered = await player_characters.update_many(
            {'prepared_for_campaign_id': campaign_id},
            {'$set': {'prepared_for_campaign_id': None, 'claim_pending_by': None, 'claim_pending_at': None, 'updated_at': now}},
        )
        if getattr(offered, 'modified_count', 0):
            detached['prepared_characters'] = offered.modified_count

    for collection_name in PERSONAL_CAMPAIGN_REFERENCES:
        collection = _db_collection(collection_name)
        if collection is None or not hasattr(collection, 'update_many'):
            continue
        result = await collection.update_many(
            {'campaign_id': campaign_id},
            {'$set': {'campaign_id': None, 'updated_at': now}}
        )
        if result.modified_count:
            detached[collection_name] = result.modified_count

    # Campaign-scoped homebrew stays owned by its creator. Once the campaign is
    # gone it becomes private/unscoped instead of being deleted.
    for collection_name in USER_HOMEBREW_CAMPAIGN_REFERENCES:
        collection = _db_collection(collection_name)
        if collection is None or not hasattr(collection, 'update_many'):
            continue
        result = await collection.update_many(
            {'campaign_id': campaign_id},
            {'$set': {
                'campaign_id': None,
                'visibility': 'private',
                'updated_at': now,
            }}
        )
        if result.modified_count:
            detached[collection_name] = result.modified_count

    for collection_name in USER_PLAYTEST_CAMPAIGN_REFERENCES:
        collection = _db_collection(collection_name)
        if collection is None or not hasattr(collection, 'update_many'):
            continue
        result = await collection.update_many(
            {'campaign_id': campaign_id},
            {'$set': {'campaign_id': None, 'updated_at': now}}
        )
        if result.modified_count:
            detached[collection_name] = result.modified_count

    # Legacy reusable rulesets reference campaigns through an array instead of
    # campaign_id. Remove only that sharing reference.
    custom_rulesets = _db_collection('custom_rulesets')
    if custom_rulesets is not None and hasattr(custom_rulesets, 'update_many'):
        result = await custom_rulesets.update_many(
            {'shared_campaigns': campaign_id},
            {'$pull': {'shared_campaigns': campaign_id}}
        )
        if result.modified_count:
            references_removed['custom_rulesets.shared_campaigns'] = result.modified_count

    return {
        'deleted': deleted,
        'detached': detached,
        'references_removed': references_removed,
    }


async def site_flag_enabled(flag_name: str, default: bool = True) -> bool:
    """Read a global site feature flag. Defaults open when settings do not exist yet."""
    doc = await db.site_settings.find_one({'id': 'global'}, {'_id': 0, flag_name: 1}) or {}
    return bool(doc.get(flag_name, default))


@router.post("/campaigns", response_model=Campaign, status_code=status.HTTP_201_CREATED)
async def create_campaign(campaign_data: CampaignCreate, username: str = Depends(get_current_user)):
    if not await site_flag_enabled('campaign_creation_enabled', True):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Campaign creation is currently disabled")

    campaign_dict = campaign_data.model_dump()
    if campaign_dict.get('rules_edition') not in {'2014', '2024'}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail='Rules edition must be 2014 or 2024')
    campaign_dict['max_character_level'] = max(1, min(int(campaign_dict.get('max_character_level') or 20), 60))
    if not campaign_dict.get('allow_epic_levels'):
        campaign_dict['max_character_level'] = min(campaign_dict['max_character_level'], 20)
    campaign_dict['available_classes'] = [str(cls).strip() for cls in campaign_dict.get('available_classes', []) if str(cls).strip()]
    campaign_obj = Campaign(dm_user_id=username, **campaign_dict)
    doc = campaign_obj.model_dump()
    await db.campaigns.insert_one(doc)
    return campaign_obj

# Validated per record rather than as a list; see utils/resilient_records.
# response_model=List[...] made one drifted record a 500 for the whole
# collection, which is how a campaign's NPCs went missing (#740).
@router.get("/campaigns")
async def get_campaigns(username: str = Depends(get_current_user)):
    campaigns = await db.campaigns.find({'dm_user_id': username}, {'_id': 0}).to_list(1000)
    return serialise_records(Campaign, campaigns, required={'dm_user_id': username, 'name': 'Untitled campaign'})

@router.get("/campaigns/{campaign_id}", response_model=Campaign)
async def get_campaign(campaign_id: str, username: str = Depends(get_current_user)):
    campaign = await db.campaigns.find_one({'id': campaign_id, 'dm_user_id': username}, {'_id': 0})
    if not campaign:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Campaign not found")
    return campaign

@router.put("/campaigns/{campaign_id}", response_model=Campaign)
async def update_campaign(campaign_id: str, campaign_data: CampaignCreate, username: str = Depends(get_current_user)):
    update_data = campaign_data.model_dump()
    if update_data.get('rules_edition') not in {'2014', '2024'}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail='Rules edition must be 2014 or 2024')
    update_data['max_character_level'] = max(1, min(int(update_data.get('max_character_level') or 20), 60))
    if not update_data.get('allow_epic_levels'):
        update_data['max_character_level'] = min(update_data['max_character_level'], 20)
    update_data['available_classes'] = [str(cls).strip() for cls in update_data.get('available_classes', []) if str(cls).strip()]
    result = await db.campaigns.update_one(
        {'id': campaign_id, 'dm_user_id': username},
        {'$set': update_data}
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Campaign not found")
    
    campaign = await db.campaigns.find_one({'id': campaign_id}, {'_id': 0})
    return campaign

@router.delete("/campaigns/{campaign_id}")
async def delete_campaign(campaign_id: str, username: str = Depends(get_current_user)):
    # Verify ownership before mutating anything. The campaign itself is deleted
    # last so a failed cleanup can be retried instead of orphaning hidden data.
    campaign = await db.campaigns.find_one(
        {'id': campaign_id, 'dm_user_id': username},
        {'_id': 0, 'id': 1},
    )
    if not campaign:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Campaign not found")

    cleanup = await cleanup_campaign_data(campaign_id)

    result = await db.campaigns.delete_one({'id': campaign_id, 'dm_user_id': username})
    if result.deleted_count == 0:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Campaign changed during deletion; please retry")

    return {
        'message': 'Campaign deleted successfully',
        'campaign_id': campaign_id,
        'cleanup': cleanup,
    }

# ==================== CAMPAIGN SETTING ROUTES ====================

@router.get("/campaigns/{campaign_id}/setting", response_model=Optional[CampaignSetting])
async def get_campaign_setting(campaign_id: str, username: str = Depends(get_current_user)):
    await verify_campaign_ownership(campaign_id, username)
    
    setting = await db.campaign_settings.find_one({'campaign_id': campaign_id}, {'_id': 0})
    if not setting:
        # Create default setting
        setting_obj = CampaignSetting(campaign_id=campaign_id, content="")
        doc = setting_obj.model_dump()
        await db.campaign_settings.insert_one(doc)
        return setting_obj
    # Ensure dm_rules has a default value if null in DB (for backward compatibility)
    if setting.get('dm_rules') is None:
        setting['dm_rules'] = ""
    if setting.get('content') is None:
        setting['content'] = ""
    return setting

@router.put("/campaigns/{campaign_id}/setting", response_model=CampaignSetting)
async def update_campaign_setting(campaign_id: str, setting_data: CampaignSettingUpdate, username: str = Depends(get_current_user)):
    await verify_campaign_ownership(campaign_id, username)
    
    # Build update data, excluding None values
    update_data = {k: v for k, v in setting_data.model_dump().items() if v is not None}
    
    result = await db.campaign_settings.update_one(
        {'campaign_id': campaign_id},
        {
            '$set': update_data,
            '$setOnInsert': {
                'campaign_id': campaign_id,
                'id': str(uuid.uuid4()),
                'created_at': datetime.now(timezone.utc).isoformat()
            }
        },
        upsert=True
    )
    
    setting = await db.campaign_settings.find_one({'campaign_id': campaign_id}, {'_id': 0})
    # Ensure dm_rules and content have default values if null in DB
    if setting:
        if setting.get('dm_rules') is None:
            setting['dm_rules'] = ""
        if setting.get('content') is None:
            setting['content'] = ""
    return setting

@router.put("/campaigns/{campaign_id}/world-setting")
async def update_campaign_world_setting(campaign_id: str, data: CampaignWorldSettingUpdate, username: str = Depends(get_current_user)):
    """Update campaign's tone label and GM-provided AI context."""
    await verify_campaign_ownership(campaign_id, username)
    
    valid_settings = ['high_fantasy', 'magipunk_noir', 'classic_fantasy', 'epic_fantasy', 'gothic_horror', 'fantasy_space', 'planar_adventure', 'custom']
    if data.world_setting not in valid_settings:
        raise HTTPException(status_code=400, detail=f"Invalid world setting. Must be one of: {', '.join(valid_settings)}")
    
    await db.campaigns.update_one(
        {'id': campaign_id},
        {'$set': {
            'world_setting': data.world_setting,
            'world_setting_notes': data.world_setting_notes
        }}
    )
    
    campaign = await db.campaigns.find_one({'id': campaign_id}, {'_id': 0})
    
    # Human-readable names for settings
    setting_names = {
        'high_fantasy': 'High Fantasy',
        'magipunk_noir': 'Magipunk/Noir',
        'classic_fantasy': 'Classic Sword & Sorcery',
        'epic_fantasy': 'Epic Fantasy',
        'gothic_horror': 'Gothic Horror',
        'fantasy_space': 'Fantasy Space',
        'planar_adventure': 'Planar Adventures',
        'custom': 'Custom Setting'
    }
    
    return {
        "message": f"World tone updated to {setting_names.get(data.world_setting, data.world_setting)}",
        "world_setting": data.world_setting,
        "world_setting_name": setting_names.get(data.world_setting, data.world_setting),
        "world_setting_notes": data.world_setting_notes
    }

# ==================== CUSTOM RULES UPLOAD ====================

@router.post("/campaigns/{campaign_id}/custom-rules")
async def upload_custom_rules(campaign_id: str, data: CustomRulesUpload, username: str = Depends(get_current_user)):
    """Upload custom rules/rulebook content for AI to reference - any campaign member can upload"""
    if not await site_flag_enabled('uploads_enabled', True):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Uploads are currently disabled")

    await verify_campaign_membership(campaign_id, username)
    
    # Check content size (limit to ~500KB of text to avoid huge AI context)
    max_chars = 500000
    if len(data.content) > max_chars:
        raise HTTPException(
            status_code=400, 
            detail=f"Rules content too large. Maximum {max_chars} characters (~500KB). Consider uploading key sections only."
        )
    
    rule_doc = {
        'id': str(uuid.uuid4()),
        'campaign_id': campaign_id,
        'name': data.name,
        'content': data.content,
        'source_type': data.source_type,
        'char_count': len(data.content),
        'created_at': datetime.now(timezone.utc).isoformat(),
        'created_by': username
    }
    
    await db.campaign_custom_rules.insert_one(rule_doc)
    
    return {
        "message": f"Rules '{data.name}' uploaded successfully",
        "id": rule_doc['id'],
        "name": data.name,
        "char_count": len(data.content),
        "source_type": data.source_type,
        "uploaded_by": username
    }

@router.get("/campaigns/{campaign_id}/custom-rules")
async def get_custom_rules(campaign_id: str, username: str = Depends(get_current_user)):
    """Get all custom rules for a campaign - any campaign member can view"""
    await verify_campaign_membership(campaign_id, username)
    
    rules = []
    async for rule in db.campaign_custom_rules.find({'campaign_id': campaign_id}, {'_id': 0, 'content': 0}):
        rules.append(rule)
    
    return {
        "rules": rules,
        "total_count": len(rules)
    }

@router.get("/campaigns/{campaign_id}/custom-rules/{rule_id}")
async def get_custom_rule_detail(campaign_id: str, rule_id: str, username: str = Depends(get_current_user)):
    """Get a specific custom rule with full content - any campaign member can view"""
    await verify_campaign_membership(campaign_id, username)
    
    rule = await db.campaign_custom_rules.find_one({'id': rule_id, 'campaign_id': campaign_id}, {'_id': 0})
    if not rule:
        raise HTTPException(status_code=404, detail="Rules not found")
    
    return rule

@router.delete("/campaigns/{campaign_id}/custom-rules/{rule_id}")
async def delete_custom_rules(campaign_id: str, rule_id: str, username: str = Depends(get_current_user)):
    """Delete custom rules - only the uploader or GM can delete"""
    campaign = await verify_campaign_membership(campaign_id, username)
    
    # Check if user is the uploader or the GM
    rule = await db.campaign_custom_rules.find_one({'id': rule_id, 'campaign_id': campaign_id}, {'_id': 0, 'created_by': 1})
    if not rule:
        raise HTTPException(status_code=404, detail="Rules not found")
    
    # Allow deletion if user is GM or the one who uploaded
    is_gm = campaign.get('dm_user_id') == username
    is_uploader = rule.get('created_by') == username
    
    if not is_gm and not is_uploader:
        raise HTTPException(status_code=403, detail="Only the uploader or GM can delete these rules")
    
    await db.campaign_custom_rules.delete_one({'id': rule_id, 'campaign_id': campaign_id})
    
    return {"message": "Rules deleted successfully"}

@router.post("/campaigns/{campaign_id}/custom-rules/upload-file")
async def upload_rules_file(campaign_id: str, file: UploadFile, username: str = Depends(get_current_user)):
    """Upload a rules file (TXT, MD, or PDF) - any campaign member can upload"""
    if not await site_flag_enabled('uploads_enabled', True):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Uploads are currently disabled")

    await verify_campaign_membership(campaign_id, username)
    
    # Check file type
    allowed_extensions = ['.txt', '.md', '.pdf']
    file_ext = '.' + file.filename.split('.')[-1].lower() if '.' in file.filename else ''
    
    if file_ext not in allowed_extensions:
        raise HTTPException(status_code=400, detail=f"Unsupported file type. Allowed: {', '.join(allowed_extensions)}")
    
    # Read file content (rejects anything over 10MB without loading all of it)
    content = await read_upload_capped(file)
    
    # Extract text based on file type
    if file_ext == '.pdf':
        try:
            import io
            # Try to extract text from PDF
            try:
                import fitz  # PyMuPDF
                pdf_doc = fitz.open(stream=content, filetype="pdf")
                text_content = ""
                for page in pdf_doc:
                    text_content += page.get_text()
                pdf_doc.close()
            except ImportError:
                # Fallback: store as base64 with note
                raise HTTPException(
                    status_code=400, 
                    detail="PDF extraction not available. Please copy/paste the text content manually, or upload a .txt file."
                )
        except Exception as e:
            raise HTTPException(status_code=400, detail=f"Failed to extract PDF text: {str(e)}")
    else:
        # TXT or MD file
        try:
            text_content = content.decode('utf-8')
        except UnicodeDecodeError:
            text_content = content.decode('latin-1')
    
    # Check extracted content size
    max_chars = 500000
    if len(text_content) > max_chars:
        raise HTTPException(
            status_code=400,
            detail=f"Extracted content too large ({len(text_content)} chars). Maximum {max_chars} characters. Consider uploading key sections only."
        )
    
    # Save to database
    rule_doc = {
        'id': str(uuid.uuid4()),
        'campaign_id': campaign_id,
        'name': file.filename,
        'content': text_content,
        'source_type': 'file_upload',
        'original_filename': file.filename,
        'char_count': len(text_content),
        'created_at': datetime.now(timezone.utc).isoformat(),
        'created_by': username
    }
    
    await db.campaign_custom_rules.insert_one(rule_doc)
    
    return {
        "message": f"Rules from '{file.filename}' uploaded successfully",
        "id": rule_doc['id'],
        "name": file.filename,
        "char_count": len(text_content),
        "source_type": "file_upload"
    }

@router.get("/campaigns/{campaign_id}/world-setting")
async def get_campaign_world_setting(campaign_id: str, username: str = Depends(get_current_user)):
    """Get campaign's world tone label and GM-provided context."""
    await verify_campaign_ownership(campaign_id, username)
    
    campaign = await db.campaigns.find_one({'id': campaign_id}, {'_id': 0, 'world_setting': 1, 'world_setting_notes': 1, 'name': 1})
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    
    setting_names = {
        'high_fantasy': 'High Fantasy',
        'magipunk_noir': 'Magipunk/Noir',
        'classic_fantasy': 'Classic Sword & Sorcery',
        'epic_fantasy': 'Epic Fantasy',
        'gothic_horror': 'Gothic Horror',
        'fantasy_space': 'Fantasy Space',
        'planar_adventure': 'Planar Adventures',
        'custom': 'Custom Setting'
    }
    
    world_setting = campaign.get('world_setting', 'custom')
    
    return {
        "world_setting": world_setting,
        "world_setting_name": setting_names.get(world_setting, 'Custom Setting'),
        "world_setting_notes": campaign.get('world_setting_notes', ''),
        "available_settings": [
            {"id": "high_fantasy", "name": "High Fantasy", "description": "Tone only - classic heroic fantasy"},
            {"id": "magipunk_noir", "name": "Magipunk/Noir", "description": "Tone only - magic, industry, intrigue"},
            {"id": "classic_fantasy", "name": "Classic Sword & Sorcery", "description": "Tone only - gritty adventure and ruins"},
            {"id": "epic_fantasy", "name": "Epic Fantasy", "description": "Tone only - grand stakes and heroic arcs"},
            {"id": "gothic_horror", "name": "Gothic Horror", "description": "Tone only - dread, tragedy, monsters"},
            {"id": "fantasy_space", "name": "Fantasy Space", "description": "Tone only - magical travel beyond one world"},
            {"id": "planar_adventure", "name": "Planar Adventures", "description": "Tone only - portals and strange realms"},
            {"id": "custom", "name": "Custom Setting", "description": "Use only your saved homebrew notes"}
        ]
    }

@router.get("/campaigns/{campaign_id}/environment")
async def get_campaign_environment(campaign_id: str, username: str = Depends(get_current_user)):
    """Get the current shared table environment for GM and player views."""
    campaign = await verify_campaign_membership(campaign_id, username)
    environment = {
        "weather": "clear",
        "lighting": "daylight",
        "mood": "neutral",
        "location": "",
        "notes": "",
        "background_image": "",
        "background_prompt": "",
        **(campaign.get("campaign_environment") or {}),
    }
    return resolve_weather(environment, await read_forecast(db, campaign_id))


@router.put("/campaigns/{campaign_id}/environment")
async def update_campaign_environment(
    campaign_id: str,
    data: CampaignEnvironmentUpdate,
    username: str = Depends(get_current_user)
):
    """Update the shared table environment. GM-only; players read it from their campaign page."""
    await verify_campaign_ownership(campaign_id, username)

    forecast = await read_forecast(db, campaign_id)
    current_date = forecast["date"] if forecast else None
    checks_date = data.weather_action is not None or "forecast_date" in data.model_fields_set
    if (data.weather_action and not forecast) or (checks_date and data.forecast_date != current_date):
        raise HTTPException(status_code=409, detail="The campaign forecast changed. Reload the current environment before saving.")

    # Generated weather is a read-time view. Keep the GM's underlying manual
    # weather for months with no pattern and for older saved campaigns.
    fields = data.model_dump(exclude={"weather_action", "forecast_date"})
    if forecast:
        fields.pop("weather")
    fields["updated_at"] = datetime.now(timezone.utc).isoformat()
    fields["updated_by"] = username
    if data.weather_action == "override":
        fields["weather_override_date"] = forecast["date"]
        fields["weather_override_value"] = data.weather
    # Merge into the current document atomically, including legacy null scenes.
    # $literal keeps GM text beginning with a dollar sign as plain text.
    update = [{"$set": {"campaign_environment": {"$mergeObjects": [
        {"weather": "clear"}, "$campaign_environment", {"$literal": fields},
    ]}}}]
    if data.weather_action == "resume" or not forecast:
        update.append({"$unset": ["campaign_environment.weather_override_date", "campaign_environment.weather_override_value"]})
    campaign = await db.campaigns.find_one_and_update(
        {"id": campaign_id, "dm_user_id": username}, update,
        projection={"campaign_environment": 1}, return_document=ReturnDocument.AFTER,
    )
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    environment = resolve_weather(campaign["campaign_environment"], forecast)

    await ws_manager.broadcast_to_campaign(campaign_id, {
        "type": "environment_updated",
        "campaign_id": campaign_id,
        "environment": environment,
        "timestamp": environment['updated_at'],
    })

    return environment

@router.post("/campaigns/{campaign_id}/invite")
async def create_campaign_invite(campaign_id: str, invite_data: Dict[str, Any] = None, username: str = Depends(get_current_user)):
    """Create an invite link for a campaign (GM only)"""
    user = await db.users.find_one({"username": username})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    
    campaign = await db.campaigns.find_one({"id": campaign_id})
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    
    if campaign.get("dm_user_id") != username:
        raise HTTPException(status_code=403, detail="Only GM can create invites")
    
    invite_data = invite_data or {}
    
    invite = CampaignInvite(
        campaign_id=campaign_id,
        created_by=str(user.get("_id")),
        max_uses=invite_data.get("max_uses"),
        expires_at=(datetime.now(timezone.utc) + timedelta(days=invite_data.get("expires_days", 7))).isoformat() if invite_data.get("expires_days") else None
    )
    
    await db.campaign_invites.insert_one(invite.model_dump())
    
    return {
        "invite_code": invite.code,
        "invite_url": f"/join/{invite.code}",
        "expires_at": invite.expires_at
    }

@router.post("/campaigns/join/{invite_code}")
async def join_campaign_by_invite(invite_code: str, username: str = Depends(get_current_user)):
    """Join a campaign using an invite code"""
    user = await db.users.find_one({"username": username})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    
    account_id = str(user.get("_id"))
    
    invite = await db.campaign_invites.find_one({"code": invite_code})
    if not invite:
        raise HTTPException(status_code=404, detail="Invalid invite code")
    
    ensure_invite_usable(invite)
    campaign_id = invite["campaign_id"]
    
    # Check if already a member
    existing = await db.campaign_members.find_one({"campaign_id": campaign_id, "user_id": username})
    if existing:
        raise HTTPException(status_code=400, detail="Already a member of this campaign")
    
    # Get campaign details
    campaign = await db.campaigns.find_one({"id": campaign_id})
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    
    # Can't join your own campaign as a player
    if campaign.get("dm_user_id") == username:
        raise HTTPException(status_code=400, detail="You are the GM of this campaign")
    
    member_status = requested_membership_status(campaign)
    shared_ruleset_ids = []
    if member_status == "active":
        shared_rulesets = await db.custom_rulesets.find({"shared_campaigns": campaign_id}).to_list(50)
        shared_ruleset_ids = [r["id"] for r in shared_rulesets]
    
    # Create membership
    member = CampaignMember(
        campaign_id=campaign_id,
        user_id=username,
        username=user.get("username", user.get("email")),
        shared_rulesets=shared_ruleset_ids
    )
    
    # CampaignMember predates approval. Add status after serialisation so
    # Pydantic does not silently discard it as an extra field.
    await db.campaign_members.insert_one({**member.model_dump(), "status": member_status})
    
    # Update invite uses
    await db.campaign_invites.update_one({"code": invite_code}, {"$inc": {"uses": 1}})
    
    if member_status == "pending":
        return {
            "message": "Request submitted for GM approval",
            "status": member_status,
            "campaign_id": campaign_id,
            "campaign_name": campaign.get("name"),
            "shared_rulesets": [],
        }

    # Copy shared rulesets to user's shared list
    for ruleset_id in shared_ruleset_ids:
        await db.custom_rulesets.update_one(
            {"id": ruleset_id},
            {"$addToSet": {"shared_with": account_id}}
        )
    
    # Notify GM via WebSocket if connected
    await ws_manager.send_to_user(campaign.get("dm_user_id"), {
        "type": "player_joined",
        "campaign_id": campaign_id,
        "player": {
            "user_id": username,
            "username": user.get("username")
        }
    })
    
    return {
        "message": "Successfully joined campaign",
        "status": member_status,
        "campaign_id": campaign_id,
        "campaign_name": campaign.get("name"),
        "shared_rulesets": shared_ruleset_ids
    }

@router.get("/campaigns/{campaign_id}/members")
async def get_campaign_members(campaign_id: str, username: str = Depends(get_current_user)):
    """Get all members of a campaign. GM or an active member only.

    This previously read the campaign straight out of the database with no
    membership check, so the roster, the GM's name and the live online-user
    list were readable for any campaign id by any signed-in account.

    It also matched the caller on the email field and the GM on the Mongo
    _id, while get_current_user returns a username and dm_user_id stores one.
    Registration keeps username and email as separate fields and email is
    optional, so the caller lookup failed for anyone whose username is not
    also their email address, and the GM lookup always missed, leaving the GM
    reported as "Unknown".

    Both fields hold usernames, which is what verify_campaign_membership
    already compares against. The caller lookup is therefore gone entirely --
    get_current_user has already established that the account exists -- and
    the GM is matched on username, falling back to dm_user_id, which is
    itself the username.
    """
    campaign = await verify_campaign_membership(campaign_id, username)

    dm_user_id = campaign.get("dm_user_id")
    if username == dm_user_id:
        members = await db.campaign_members.find({"campaign_id": campaign_id}, {"_id": 0}).to_list(100)
    else:
        fields = ("user_id", "username", "role", "character_id", "status")
        rows = await db.campaign_members.find(
            {"campaign_id": campaign_id, "status": ACTIVE_MEMBER_QUERY},
            {"_id": 0, **{key: 1 for key in fields}},
        ).to_list(100)
        members = [{key: row[key] for key in fields if key in row} for row in rows]

    gm_user = await db.users.find_one({"username": dm_user_id}, {"_id": 0, "username": 1}) if dm_user_id else None

    return {
        "gm": {
            "user_id": dm_user_id,
            "username": (gm_user or {}).get("username") or dm_user_id or "Unknown"
        },
        "members": members,
        "online_users": list(ws_manager.get_campaign_users(campaign_id))
    }

@router.post("/campaigns/{campaign_id}/share-rulesets")
async def share_rulesets_with_campaign(campaign_id: str, data: Dict[str, Any], username: str = Depends(get_current_user)):
    """Share rulesets with all members of a campaign (GM only)"""
    user = await db.users.find_one({"username": username})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    
    campaign = await db.campaigns.find_one({"id": campaign_id})
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    
    if campaign.get("dm_user_id") != username:
        raise HTTPException(status_code=403, detail="Only GM can share rulesets")
    
    ruleset_ids = data.get("ruleset_ids", [])
    
    # Verify ownership of rulesets
    for ruleset_id in ruleset_ids:
        ruleset = await db.custom_rulesets.find_one({"id": ruleset_id})
        if not ruleset or ruleset.get("owner_id") != str(user.get("_id")):
            raise HTTPException(status_code=403, detail=f"Cannot share rule set {ruleset_id}")
    
    # Only members who have actually been approved. A pending applicant has
    # not been let in and a removed player has been shown the door; neither
    # should receive the GM's private rule set. Same rule the live party uses.
    members = await db.campaign_members.find(
        {"campaign_id": campaign_id, "status": ACTIVE_MEMBER_QUERY}
    ).to_list(1000)
    member_usernames = active_member_usernames(members)

    # campaign_members.user_id is a username, but custom_rulesets.shared_with
    # is read in rule_systems.py as the account id. Storing usernames there
    # would write something no reader looks for and share with nobody.
    member_ids = await account_ids_for_usernames(db, member_usernames)

    # Share rulesets with campaign and all members
    for ruleset_id in ruleset_ids:
        update = {"$addToSet": {"shared_campaigns": campaign_id}}
        if member_ids:
            update["$addToSet"]["shared_with"] = {"$each": member_ids}
        await db.custom_rulesets.update_one({"id": ruleset_id}, update)

        # Update each member's shared_rulesets
        await db.campaign_members.update_many(
            {"campaign_id": campaign_id, "status": ACTIVE_MEMBER_QUERY},
            {"$addToSet": {"shared_rulesets": ruleset_id}}
        )
    
    # Notify all members via WebSocket
    await ws_manager.broadcast_to_campaign(campaign_id, {
        "type": "rulesets_shared",
        "ruleset_ids": ruleset_ids,
        "from_gm": True
    })
    
    return {"message": f"Shared {len(ruleset_ids)} rule sets with campaign members"}

@router.post("/rulesets/upload-file")
async def upload_ruleset_file(file: UploadFile = File(...), username: str = Depends(get_current_user)):
    """Upload a JSON file containing custom rules"""
    if not await site_flag_enabled('uploads_enabled', True):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Uploads are currently disabled")

    user = await db.users.find_one({"username": username})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    
    if not file.filename.endswith('.json'):
        raise HTTPException(status_code=400, detail="File must be a JSON file")
    
    # Read and parse the file
    try:
        content = await read_upload_capped(file)
        rules_data = json.loads(content.decode('utf-8'))
    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="Invalid JSON file")
    
    # Determine rules type from content
    rules_type = "full"
    if "classes" in rules_data and len(rules_data) == 1:
        rules_type = "classes"
    elif "races" in rules_data and len(rules_data) == 1:
        rules_type = "races"
    elif "spells" in rules_data and len(rules_data) == 1:
        rules_type = "spells"
    elif "feats" in rules_data and len(rules_data) == 1:
        rules_type = "feats"
    elif "backgrounds" in rules_data and len(rules_data) == 1:
        rules_type = "backgrounds"
    elif "monsters" in rules_data and len(rules_data) == 1:
        rules_type = "monsters"
    
    # Create the ruleset
    new_ruleset = CustomRuleset(
        owner_id=str(user.get("_id")),
        name=file.filename.replace('.json', ''),
        description=f"Uploaded from {file.filename}",
        rules_type=rules_type,
        content=rules_data,
        is_public=False
    )
    
    await db.custom_rulesets.insert_one(new_ruleset.model_dump())
    
    return {
        "message": "Ruleset uploaded successfully",
        "ruleset_id": new_ruleset.id,
        "rules_type": rules_type,
        "name": new_ruleset.name
    }
