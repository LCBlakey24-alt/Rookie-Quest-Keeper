"""Admin routes: user management, reviews, custom creatures, site controls, and feedback."""
from datetime import datetime, timezone
from typing import Any, Dict, Optional
import uuid

from fastapi import APIRouter, HTTPException, Depends, status
from pydantic import BaseModel, Field, StrictBool
from pymongo.errors import DuplicateKeyError, PyMongoError

from config import db
from utils.review_moderation import PUBLIC_REVIEW, require_current_review, review_version
from utils.auth import get_current_user
from utils.admin_csv import admin_csv
from utils.feedback_privacy import safe_feedback
from utils.ruleset_sharing import ACTIVE_MEMBER_QUERY
from utils.admin_identity import is_admin_username, require_admin
from models import (
    Review, ReviewCreate, CustomCreature, CustomCreatureCreate,
)

router = APIRouter()


DEFAULT_SITE_SETTINGS = {
    'id': 'global',
    'announcement_enabled': False,
    'announcement_text': '',
    'maintenance_mode': False,
    'signup_enabled': True,
    'rook_text_enabled': True,
    'feedback_enabled': True,
    'reviews_enabled': True,
    'uploads_enabled': True,
    'campaign_creation_enabled': True,
    'character_creation_enabled': True,
    'beta_tools_enabled': True,
}


class SiteSettingsUpdate(BaseModel):
    announcement_enabled: bool = False
    announcement_text: str = Field(default='', max_length=240)
    maintenance_mode: bool = False
    signup_enabled: bool = True
    rook_text_enabled: bool = True
    feedback_enabled: bool = True
    reviews_enabled: bool = True
    uploads_enabled: bool = True
    campaign_creation_enabled: bool = True
    character_creation_enabled: bool = True
    beta_tools_enabled: bool = True


class ImprovementFeedbackCreate(BaseModel):
    category: str = Field(default="improvement", max_length=60)
    area: str = Field(default="general", max_length=80)
    title: str = Field(..., min_length=3, max_length=120)
    message: str = Field(..., min_length=10, max_length=2000)
    page_path: str = Field(default="", max_length=240)
    priority: str = Field(default="normal", max_length=20)


class ImprovementFeedbackUpdate(BaseModel):
    status: Optional[str] = Field(default=None, max_length=30)
    priority: Optional[str] = Field(default=None, max_length=20)
    admin_notes: Optional[str] = Field(default=None, max_length=2000)


def merge_site_settings(doc: Optional[dict]) -> dict:
    merged = {**DEFAULT_SITE_SETTINGS, **(doc or {})}
    merged.pop('_id', None)
    merged['announcement_text'] = str(merged.get('announcement_text', ''))[:240]
    return merged


async def verify_admin(username: str):
    # Shared check: admin names ignore case, but a later look-alike account
    # (e.g. "lcblakey24" beside "LCBlakey24") is never treated as the admin.
    await require_admin(username)


_DIRECTORY_FIELDS = {
    '_id': 0, 'username': 1, 'email': 1, 'created_at': 1, 'last_login_at': 1,
    'subscription.tier': 1, 'subscription.subscription_status': 1,
}


async def _build_admin_user_summary(user: dict) -> dict:
    """Return safe user account information plus high-level usage counts."""
    username = user.get('username') or ''
    email = user.get('email') or ''

    character_count = await db.player_characters.count_documents({'user_id': username})
    owned_campaign_count = await db.campaigns.count_documents({'dm_user_id': username})
    joined_campaign_count = await db.campaign_members.count_documents({
        'user_id': username, 'status': ACTIVE_MEMBER_QUERY,
    })
    feedback_count = await db.improvement_feedback.count_documents({'username': username})
    review_count = await db.reviews.count_documents({'username': username})
    subscription = user.get('subscription') if isinstance(user.get('subscription'), dict) else {}
    # Account permissions are established by the shared canonical-admin check,
    # never by a user-supplied role field or a campaign's GM membership.
    admin_access = await is_admin_username(username)

    return {
        'username': username,
        'email': email,
        'created_at': user.get('created_at'),
        'access_level': 'admin' if admin_access else 'member',
        'subscription_tier': subscription.get('tier') or None,
        'subscription_status': subscription.get('subscription_status') or None,
        # Existing accounts may not have a last-login timestamp. Null must
        # display as "Not recorded", not as an invented active/online state.
        'last_login_at': user.get('last_login_at') or None,
        'character_count': character_count,
        'owned_campaign_count': owned_campaign_count,
        'joined_campaign_count': joined_campaign_count,
        'feedback_count': feedback_count,
        'review_count': review_count,
        'total_campaign_touchpoints': owned_campaign_count + joined_campaign_count,
    }


@router.get("/admin/users")
async def admin_get_users(username: str = Depends(get_current_user)):
    """Admin endpoint to list all users with safe usage summaries."""
    await verify_admin(username)
    
    users = []
    async for user in db.users.find({}, _DIRECTORY_FIELDS).sort('created_at', -1):
        users.append(await _build_admin_user_summary(user))
    
    return users


@router.post("/admin/users/{target_username}/assign-character")
async def admin_assign_character_to_user(
    target_username: str,
    assignment: Dict[str, Any],
    username: str = Depends(get_current_user),
):
    """Give an owned, unlinked premade to a player without replacing a roster entry."""
    await verify_admin(username)
    character_id = assignment.get('character_id')
    campaign_id = assignment.get('campaign_id')
    if not isinstance(character_id, str) or not character_id.strip():
        raise HTTPException(status_code=400, detail='character_id is required')
    if campaign_id is not None and not isinstance(campaign_id, str):
        raise HTTPException(status_code=400, detail='Choose a campaign or omit campaign_id')
    character_id = character_id.strip()
    campaign_id = (campaign_id or '').strip() or None
    if campaign_id and target_username == username:
        raise HTTPException(status_code=409, detail='The GM cannot join their own roster as a player.')

    async def assign(session):
        target = await db.users.find_one(
            {'username': target_username}, {'_id': 0, 'username': 1}, session=session,
        )
        if not target:
            raise HTTPException(status_code=404, detail='No account with that username')
        source = await db.player_characters.find_one(
            {'id': character_id, 'user_id': username}, {'_id': 0}, session=session,
        )
        if not source:
            raise HTTPException(status_code=404, detail='Character not found')
        if source.get('campaign_id') or source.get('prepared_for_campaign_id') or source.get('claim_pending_by'):
            raise HTTPException(status_code=409, detail='Use an unlinked character without an outstanding offer.')

        campaign = None
        member = None
        if campaign_id:
            campaign = await db.campaigns.find_one(
                {'id': campaign_id, 'dm_user_id': username}, {'_id': 0, 'id': 1, 'name': 1}, session=session,
            )
            if not campaign:
                raise HTTPException(status_code=404, detail='Campaign not found')
            link = {'campaign_id': campaign_id, 'user_id': target_username}
            member = await db.campaign_members.find_one(link, session=session)
            if member and (member.get('status') not in ('active', None) or member.get('character_id')
                           or member.get('released_character_id') or member.get('role', 'player') != 'player'):
                raise HTTPException(status_code=409, detail='Check the existing roster entry before assigning a sheet.')
            if await db.player_characters.find_one(link, {'_id': 1}, session=session):
                raise HTTPException(status_code=409, detail='This player already has a character in the campaign.')

        now = datetime.now(timezone.utc).isoformat()
        # Retain sheet fields, including homebrew, without copying stale offer
        # or campaign metadata into the recipient's account.
        sheet = {k: v for k, v in source.items() if k not in (
            '_id', 'owner_id', 'username', 'created_by', 'dm_user_id', 'character_id',
            'private_notes', 'gm_notes', 'dm_notes', 'campaign_name', 'campaign_join_status', 'prepared_for_campaign_id', 'prepared_at',
            'claim_pending_by', 'claim_pending_at', 'prepared_by_gm', 'claimed_at',
        )}
        sheet.update({
            'id': str(uuid.uuid4()), 'user_id': target_username, 'campaign_id': campaign_id,
            'created_at': now, 'updated_at': now, 'assigned_by': username,
            'assigned_from_character_id': character_id,
        })
        if campaign:
            sheet.update({'campaign_join_status': 'active', 'campaign_name': campaign.get('name', '')})
        written = await db.player_characters.insert_one(dict(sheet), session=session)
        if not written.acknowledged:
            raise HTTPException(status_code=503, detail='Assignment unconfirmed. Check the player sheet before retrying.')

        if campaign:
            changes = {'character_id': sheet['id'], 'status': 'active', 'updated_at': now}
            if member:
                saved = await db.campaign_members.update_one(
                    {'_id': member['_id'], **link, 'character_id': None, 'released_character_id': None,
                     'status': member.get('status')},
                    {'$set': changes}, session=session,
                )
                if saved.matched_count != 1:
                    raise HTTPException(status_code=409, detail='The roster changed. Refresh before assigning.')
            else:
                # A stable internal key makes simultaneous first assignments
                # contend on Mongo's existing unique index, even on a retry.
                saved = await db.campaign_members.insert_one({
                    '_id': f'assignment:{campaign_id}:{target_username}', 'id': str(uuid.uuid4()),
                    **link, **changes, 'username': target_username, 'role': 'player',
                    'joined_at': now,
                }, session=session)
                if not saved.acknowledged:
                    raise HTTPException(status_code=503, detail='Membership unconfirmed. Check the roster.')

        return {'message': f'Character assigned to {target_username}', 'character': sheet, 'campaign_id': campaign_id}

    if not campaign_id:
        return await assign(None)
    # Never fall back to independent writes if multi-document transactions
    # are unavailable. Standalone installs can still give an unlinked sheet.
    try:
        async with await db.client.start_session() as session:
            return await session.with_transaction(assign)
    except DuplicateKeyError:
        raise HTTPException(status_code=409, detail='Check the existing roster before assigning again.') from None
    except PyMongoError:
        raise HTTPException(status_code=503, detail='Assignment unconfirmed. Check the roster before retrying.') from None


# ============== IMPROVEMENT FEEDBACK ==============

@router.post("/feedback")
async def create_improvement_feedback(payload: ImprovementFeedbackCreate, username: str = Depends(get_current_user)):
    """Authenticated users can submit improvement suggestions and bug reports."""
    site_settings = merge_site_settings(await db.site_settings.find_one({'id': 'global'}, {'_id': 0}))
    if not site_settings.get('feedback_enabled', True):
        raise HTTPException(status_code=403, detail="Feedback submissions are currently disabled")

    now = datetime.now(timezone.utc).isoformat()
    doc = {
        'id': str(uuid.uuid4()),
        'username': username,
        'category': payload.category.strip() or 'improvement',
        'area': payload.area.strip() or 'general',
        'title': payload.title.strip(),
        'message': payload.message.strip(),
        'page_path': payload.page_path.strip(),
        'priority': payload.priority.strip() or 'normal',
        'status': 'new',
        'admin_notes': '',
        'created_at': now,
        'updated_at': now,
    }
    doc = safe_feedback(doc)
    if len(doc['title']) < 3 or len(doc['message']) < 10:
        raise HTTPException(status_code=422, detail="Check the feedback title and message")
    receipt = await db.improvement_feedback.insert_one(dict(doc))
    if receipt.acknowledged is not True:
        raise HTTPException(status_code=503, detail="Could not confirm the feedback save")
    return doc


@router.get("/admin/feedback")
async def admin_get_feedback(status_filter: Optional[str] = None, username: str = Depends(get_current_user)):
    """Admin-only list of user improvement feedback."""
    await verify_admin(username)
    query = {}
    if status_filter and status_filter != 'all':
        query['status'] = status_filter
    items = await db.improvement_feedback.find(query, {'_id': 0}).sort('created_at', -1).to_list(300)
    return [safe_feedback(item) for item in items]


@router.put("/admin/feedback/{feedback_id}")
async def admin_update_feedback(feedback_id: str, payload: ImprovementFeedbackUpdate, username: str = Depends(get_current_user)):
    """Admin-only update for feedback status, priority, and internal notes."""
    await verify_admin(username)
    update = {'updated_at': datetime.now(timezone.utc).isoformat(), 'updated_by': username}
    if payload.status is not None:
        update['status'] = payload.status.strip() or 'new'
    if payload.priority is not None:
        update['priority'] = payload.priority.strip() or 'normal'
    if payload.admin_notes is not None:
        update['admin_notes'] = payload.admin_notes.strip()

    result = await db.improvement_feedback.update_one({'id': feedback_id}, {'$set': update})
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Feedback item not found")
    doc = await db.improvement_feedback.find_one({'id': feedback_id}, {'_id': 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Feedback item not found")
    return safe_feedback(doc)


@router.delete("/admin/feedback/{feedback_id}")
async def admin_delete_feedback(feedback_id: str, username: str = Depends(get_current_user)):
    """Admin-only delete for spam/duplicate feedback."""
    await verify_admin(username)
    result = await db.improvement_feedback.delete_one({'id': feedback_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Feedback item not found")
    return {"message": "Feedback deleted"}


# ============== REVIEWS ==============

@router.post("/reviews")
async def create_review(review_data: ReviewCreate, username: str = Depends(get_current_user)):
    """Submit a review (authenticated users only)"""
    site_settings = merge_site_settings(await db.site_settings.find_one({'id': 'global'}, {'_id': 0}))
    if not site_settings.get('reviews_enabled', True):
        raise HTTPException(status_code=403, detail="Reviews are currently disabled")

    # Validate rating
    if review_data.rating < 1 or review_data.rating > 5:
        raise HTTPException(status_code=400, detail="Rating must be between 1 and 5")
    
    # Check if user already submitted a review
    existing = await db.reviews.find_one({'username': username})
    if existing:
        raise HTTPException(status_code=400, detail="You have already submitted a review. You can edit your existing review.")
    
    # All ratings follow the SAME moderation workflow. Automatically
    # publishing only positive scores would misrepresent reviewer sentiment.
    is_approved = False
    is_featured = False

    review = Review(
        username=username,
        rating=review_data.rating,
        comment=review_data.comment,
        is_approved=is_approved,
        is_featured=is_featured
    )
    
    saved = await db.reviews.insert_one({**review.model_dump(), 'revision': str(uuid.uuid4())})
    if not saved.acknowledged:
        raise HTTPException(status_code=503, detail="Review submission unconfirmed.")
    return {"message": "Thank you. Your review has been submitted for moderation.", "is_featured": is_featured}

@router.put("/reviews")
async def update_review(review_data: ReviewCreate, username: str = Depends(get_current_user)):
    """Update user's own review"""
    site_settings = merge_site_settings(await db.site_settings.find_one({'id': 'global'}, {'_id': 0}))
    if not site_settings.get('reviews_enabled', True):
        raise HTTPException(status_code=403, detail="Reviews are currently disabled")

    if review_data.rating < 1 or review_data.rating > 5:
        raise HTTPException(status_code=400, detail="Rating must be between 1 and 5")
    
    existing = await db.reviews.find_one({'username': username})
    if not existing:
        raise HTTPException(status_code=404, detail="You haven't submitted a review yet")
    
    # Edits return to moderation regardless of star rating. This prevents an
    # approved comment being replaced with unreviewed public content.
    is_approved = False
    is_featured = False

    saved = await db.reviews.update_one(
        {'username': username, 'id': existing['id'], 'revision': existing.get('revision')},
        {'$set': {
            'revision': str(uuid.uuid4()),
            'rating': review_data.rating,
            'comment': review_data.comment,
            'is_approved': is_approved,
            'is_featured': is_featured
        }, '$unset': {'moderated_at': '', 'moderated_by': ''}}
    )
    require_current_review(saved.matched_count)
    return {"message": "Your updated review has been submitted for moderation.", "is_featured": is_featured}

@router.get("/reviews/mine")
async def get_my_review(username: str = Depends(get_current_user)):
    """Get the current user's review if they have one"""
    review = await db.reviews.find_one({'username': username}, {'_id': 0})
    return review

@router.get("/reviews/featured")
async def get_featured_reviews():
    """Get featured reviews for landing page (public endpoint)"""
    reviews = await db.reviews.find(
        PUBLIC_REVIEW,
        {'_id': 0, 'username': 1, 'rating': 1, 'comment': 1, 'created_at': 1}
    ).sort('created_at', -1).limit(6).to_list(6)
    return reviews

@router.get("/reviews/all")
async def get_all_reviews(username: str = Depends(get_current_user)):
    """Get all reviews (admin only)"""
    await verify_admin(username)
    reviews = await db.reviews.find({}, {
        '_id': 0, 'id': 1, 'username': 1, 'rating': 1, 'comment': 1, 'created_at': 1,
        'is_approved': 1, 'is_featured': 1, 'moderated_at': 1, 'revision': 1,
    }).sort('created_at', -1).to_list(100)
    # Previous releases auto-published only 4–5 star reviews. Do not present
    # those unreviewed records as already moderated to the administrator.
    for review in reviews:
        review['revision'] = review.get('revision') or 'initial'
        if not isinstance(review.get('moderated_at'), str) or not review['moderated_at']:
            review['needs_manual_review'] = True
            review['is_approved'] = False
            review['is_featured'] = False
        review['is_approved'] = review.get('is_approved') is True and review.get('is_featured') is True
    return reviews

class ReviewDecision(BaseModel):
    expected_revision: str = Field(min_length=1, max_length=80)
    is_approved: StrictBool


@router.put("/reviews/{review_id}/approve")
async def set_review_approval(
    review_id: str, decision: Optional[ReviewDecision] = None, username: str = Depends(get_current_user),
):
    """Apply an explicit staff choice only to the review that was read."""
    await verify_admin(username)
    query = review_version(review_id, decision.expected_revision if decision else None)
    approved = decision.is_approved
    result = await db.reviews.update_one(query, {'$set': {
        'is_approved': approved,
        'is_featured': approved,
        'moderated_at': datetime.now(timezone.utc).isoformat(),
        'moderated_by': username,
        'revision': str(uuid.uuid4()),
    }})
    require_current_review(result.matched_count)
    return {"id": review_id, "is_approved": approved, "message": "Review shown" if approved else "Review hidden"}


@router.delete("/reviews/{review_id}")
async def delete_review(
    review_id: str, expected_revision: Optional[str] = None, username: str = Depends(get_current_user),
):
    """Do not delete an edit that arrived after the moderator read the review."""
    await verify_admin(username)
    result = await db.reviews.delete_one(review_version(review_id, expected_revision))
    require_current_review(result.deleted_count)
    return {"id": review_id, "deleted": True, "message": "Review deleted"}


# ============== CUSTOM CREATURES ==============

@router.get("/campaigns/{campaign_id}/custom-creatures")
async def get_custom_creatures(campaign_id: str, username: str = Depends(get_current_user)):
    """Get all custom creatures for a campaign"""
    creatures = await db.custom_creatures.find(
        {'campaign_id': campaign_id},
        {'_id': 0}
    ).sort('name', 1).to_list(500)
    return creatures

@router.post("/campaigns/{campaign_id}/custom-creatures")
async def create_custom_creature(campaign_id: str, creature_data: CustomCreatureCreate, username: str = Depends(get_current_user)):
    """Create a new custom creature"""
    creature = CustomCreature(
        campaign_id=campaign_id,
        name=creature_data.name,
        cr=creature_data.cr,
        hp=creature_data.hp,
        ac=creature_data.ac,
        type=creature_data.type,
        size=creature_data.size,
        speed=creature_data.speed,
        abilities=creature_data.abilities,
        description=creature_data.description,
        created_by=username
    )
    await db.custom_creatures.insert_one(creature.model_dump())
    return {"message": "Custom creature created!", "creature": creature.model_dump()}

@router.put("/campaigns/{campaign_id}/custom-creatures/{creature_id}")
async def update_custom_creature(campaign_id: str, creature_id: str, creature_data: CustomCreatureCreate, username: str = Depends(get_current_user)):
    """Update a custom creature"""
    result = await db.custom_creatures.update_one(
        {'id': creature_id, 'campaign_id': campaign_id},
        {'$set': {
            'name': creature_data.name,
            'cr': creature_data.cr,
            'hp': creature_data.hp,
            'ac': creature_data.ac,
            'type': creature_data.type,
            'size': creature_data.size,
            'speed': creature_data.speed,
            'abilities': creature_data.abilities,
            'description': creature_data.description
        }}
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Creature not found")
    return {"message": "Creature updated!"}

@router.delete("/campaigns/{campaign_id}/custom-creatures/{creature_id}")
async def delete_custom_creature(campaign_id: str, creature_id: str, username: str = Depends(get_current_user)):
    """Delete a custom creature"""
    result = await db.custom_creatures.delete_one({'id': creature_id, 'campaign_id': campaign_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Creature not found")
    return {"message": "Creature deleted!"}

@router.post("/campaigns/{campaign_id}/custom-creatures/import")
async def import_custom_creatures(campaign_id: str, creatures: list[CustomCreatureCreate], username: str = Depends(get_current_user)):
    """Import multiple custom creatures from CSV/JSON data"""
    imported = []
    for creature_data in creatures:
        creature = CustomCreature(
            campaign_id=campaign_id,
            name=creature_data.name,
            cr=creature_data.cr,
            hp=creature_data.hp,
            ac=creature_data.ac,
            type=creature_data.type,
            size=creature_data.size,
            speed=creature_data.speed,
            abilities=creature_data.abilities,
            description=creature_data.description,
            created_by=username
        )
        await db.custom_creatures.insert_one(creature.model_dump())
        imported.append(creature.name)
    return {"message": f"Imported {len(imported)} creatures!", "imported": imported}

# ==================== ADMIN ROUTES ====================


@router.get("/site-settings")
async def get_public_site_settings():
    """Public subset of site settings for runtime UX controls and feature flags."""
    doc = await db.site_settings.find_one({'id': 'global'}, {'_id': 0})
    settings = merge_site_settings(doc)
    return {
        'announcement_enabled': settings['announcement_enabled'],
        'announcement_text': settings['announcement_text'],
        'maintenance_mode': settings['maintenance_mode'],
        'signup_enabled': settings['signup_enabled'],
        'rook_text_enabled': settings['rook_text_enabled'],
        'feedback_enabled': settings['feedback_enabled'],
        'reviews_enabled': settings['reviews_enabled'],
        'uploads_enabled': settings['uploads_enabled'],
        'campaign_creation_enabled': settings['campaign_creation_enabled'],
        'character_creation_enabled': settings['character_creation_enabled'],
        'beta_tools_enabled': settings['beta_tools_enabled'],
    }

@router.get("/admin/overview")
async def admin_overview(username: str = Depends(get_current_user)):
    """Admin-only high-level site metrics for dashboard controls."""
    await verify_admin(username)
    users_count = await db.users.count_documents({})
    campaigns_count = await db.campaigns.count_documents({})
    characters_count = await db.player_characters.count_documents({})
    reviews_count = await db.reviews.count_documents({})
    approved_reviews_count = await db.reviews.count_documents(PUBLIC_REVIEW)
    feedback_count = await db.improvement_feedback.count_documents({})
    new_feedback_count = await db.improvement_feedback.count_documents({'status': 'new'})
    return {
        'users_count': users_count,
        'campaigns_count': campaigns_count,
        'characters_count': characters_count,
        'reviews_count': reviews_count,
        'approved_reviews_count': approved_reviews_count,
        'feedback_count': feedback_count,
        'new_feedback_count': new_feedback_count,
    }


@router.get("/admin/site-settings")
async def get_admin_site_settings(username: str = Depends(get_current_user)):
    """Admin-only site settings control panel."""
    await verify_admin(username)
    doc = await db.site_settings.find_one({'id': 'global'}, {'_id': 0})
    return merge_site_settings(doc)


@router.put("/admin/site-settings")
async def update_admin_site_settings(payload: SiteSettingsUpdate, username: str = Depends(get_current_user)):
    """Admin-only update for site-level runtime settings."""
    await verify_admin(username)
    allowed = {
        'announcement_enabled': payload.announcement_enabled,
        'announcement_text': payload.announcement_text.strip()[:240],
        'maintenance_mode': payload.maintenance_mode,
        'signup_enabled': payload.signup_enabled,
        'rook_text_enabled': payload.rook_text_enabled,
        'feedback_enabled': payload.feedback_enabled,
        'reviews_enabled': payload.reviews_enabled,
        'uploads_enabled': payload.uploads_enabled,
        'campaign_creation_enabled': payload.campaign_creation_enabled,
        'character_creation_enabled': payload.character_creation_enabled,
        'beta_tools_enabled': payload.beta_tools_enabled,
        'updated_by': username,
        'updated_at': datetime.now(timezone.utc).isoformat(),
    }
    await db.site_settings.update_one({'id': 'global'}, {'$set': allowed, '$setOnInsert': {'id': 'global'}}, upsert=True)
    doc = await db.site_settings.find_one({'id': 'global'}, {'_id': 0})
    return {'message': 'Site settings updated', 'settings': merge_site_settings(doc)}

@router.get("/admin/check")
async def check_admin_status(username: str = Depends(get_current_user)):
    """Check if current user is admin"""
    return {"is_admin": await is_admin_username(username)}

@router.post("/admin/users/{target_username}/impersonate", include_in_schema=False)
async def admin_impersonate_user(target_username: str, username: str = Depends(get_current_user)):
    """Old clients must never receive a member session, even from a staff account."""
    await verify_admin(username)
    raise HTTPException(status_code=403, detail="Member sign-in is unavailable. Use the account summary.")


# ==================== CSV EXPORT ====================

@router.get("/admin/export/users.csv")
async def admin_export_users_csv(username: str = Depends(get_current_user)):
    """Export just the directory columns available to staff."""
    await verify_admin(username)
    columns = ("username", "email", "created_at", "character_count", "owned_campaign_count",
               "joined_campaign_count", "feedback_count", "review_count")

    async def records():
        async for user in db.users.find({}, _DIRECTORY_FIELDS).sort('created_at', -1):
            yield await _build_admin_user_summary(user)

    return admin_csv("rook-users.csv", columns, records())


@router.get("/admin/export/campaigns.csv")
async def admin_export_campaigns_csv(username: str = Depends(get_current_user)):
    """Staff see site totals in the dashboard. Campaign details belong to their own GM."""
    await verify_admin(username)
    columns = ("id", "name", "dm_user_id", "system", "rules_edition", "setting",
               "player_count", "created_at", "updated_at")
    fields = {**dict.fromkeys(columns, 1), "world_setting": 1, "_id": 0}

    async def records():
        async for campaign in db.campaigns.find({"dm_user_id": username}, fields):
            campaign_id = campaign.get("id")
            if not isinstance(campaign_id, str) or not campaign_id:
                raise HTTPException(status_code=409, detail="Check the saved campaign before exporting.")
            players = await db.campaign_members.distinct("user_id", {
                "campaign_id": campaign_id, "status": ACTIVE_MEMBER_QUERY,
            })
            yield {
                **campaign,
                "setting": campaign.get("world_setting") or campaign.get("setting"),
                "player_count": sum(bool(player) for player in players),
            }

    return admin_csv("rook-campaigns.csv", columns, records())
