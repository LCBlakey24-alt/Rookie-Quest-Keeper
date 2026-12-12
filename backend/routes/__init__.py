"""Route module - import all routers for inclusion in the main app."""
from routes.auth import router as auth_router
from routes.auth_login_fast import router as auth_login_fast_router, remove_legacy_auth_login_route
from routes.admin_feedback import router as admin_feedback_router
from routes.admin import router as admin_router
from routes.privacy_rights import router as privacy_rights_router
from routes.custom_creatures import router as custom_creatures_router, remove_legacy_custom_creature_routes
from routes.site_updates import router as site_updates_router
from routes.admin_audit import router as admin_audit_router
from routes.admin_metrics import router as admin_metrics_router
from routes.layout_settings import router as layout_settings_router
from routes.campaign_invites import router as campaign_invites_router
from routes.tv_display import router as tv_display_router
from routes.prepared_characters import router as prepared_characters_router
from routes.campaign_display import router as campaign_display_router
from routes.campaign_setup import router as campaign_setup_router
from routes.campaign_workbook_import import router as campaign_workbook_import_router
from routes.campaigns import router as campaigns_router
from routes.campaign_content import router as campaign_content_router
from routes.world import router as world_router
from routes.world_record_updates import router as world_record_updates_router, remove_legacy_world_record_update_routes
from routes.world_hierarchy import router as world_hierarchy_router, remove_legacy_world_hierarchy_routes
from routes.notes import router as notes_router
from routes.npcs import router as npcs_router
from routes.live_state import router as live_state_router
from routes.live_party import router as live_party_router
from routes.combat import router as combat_router
from routes.combat_initiative_submissions import router as combat_initiative_submissions_router
from routes.players import router as players_router
from routes.campaign_record_updates import (
    router as campaign_record_updates_router,
    remove_legacy_npc_update_route,
    remove_legacy_player_update_route,
    remove_legacy_inventory_update_route,
    remove_legacy_custom_item_update_route,
)
from routes.maps import router as maps_router
from routes.map_records import router as map_records_router, remove_legacy_map_record_routes
from routes.map_mutations import router as map_mutations_router, remove_legacy_map_mutation_routes
from routes.tables import router as tables_router
from routes.ai import router as ai_router
from routes.rook_chat import router as rook_chat_router, remove_legacy_rook_chat_route
from routes.rook_form_fill import router as rook_form_fill_router, remove_legacy_rook_form_fill_route
from routes.rook_generate import router as rook_generate_router, remove_legacy_rook_generate_route
from routes.rook_studio import router as rook_studio_router
from routes.inventory import router as inventory_router
from routes.inventory_grants import router as inventory_grants_router, remove_legacy_inventory_grant_route
from routes.inventory_claims import router as inventory_claims_router, remove_legacy_inventory_claim_routes
from routes.offline_inventory_sync import router as offline_inventory_sync_router
from routes.user_content import router as user_content_router
from routes.player_rules import router as player_rules_router
from routes.character_import import router as character_import_router
from routes.character_recovery import router as character_recovery_router
from routes.character_spell_migration import router as character_spell_migration_router
from routes.character_progression_preflight import router as character_progression_preflight_router
from routes.character_progression_state import router as character_progression_state_router
from routes.character_creation_state import router as character_creation_state_router
from routes.character_edit_state import router as character_edit_state_router
from routes.character_patch import router as character_patch_router
from routes.level_up_grants import router as level_up_grants_router
from routes.characters import router as characters_router
from routes.srd import router as srd_router
from routes.progression import router as progression_router
from routes.rule_systems import router as rule_systems_router
from routes.events import router as events_router
from routes.character_templates import router as character_templates_router
from routes.homebrew import router as homebrew_router
from routes.dashboard_bootstrap import router as dashboard_bootstrap_router
from routes.player_handout_summary import router as player_handout_summary_router
from routes.handouts import router as handouts_router
from routes.story_arcs import router as story_arcs_router
from routes.quests import router as quests_router
from routes.player_world import router as player_world_router
from routes.world_document import router as world_document_router
from routes.roll_events import router as roll_events_router

# Focused routes own these modern implementations while the remainder of each
# legacy router stays registered for backwards-compatible endpoints.
remove_legacy_auth_login_route(auth_router)
remove_legacy_custom_creature_routes(admin_router)
remove_legacy_world_record_update_routes(world_router)
remove_legacy_world_hierarchy_routes(world_router)
remove_legacy_npc_update_route(npcs_router)
remove_legacy_player_update_route(players_router)
remove_legacy_map_record_routes(maps_router)
remove_legacy_map_mutation_routes(maps_router)
remove_legacy_rook_chat_route(ai_router)
remove_legacy_rook_form_fill_route(ai_router)
remove_legacy_rook_generate_route(ai_router)
remove_legacy_inventory_claim_routes(inventory_router)
remove_legacy_inventory_update_route(inventory_router)
remove_legacy_custom_item_update_route(inventory_router)
remove_legacy_inventory_grant_route(inventory_router)

all_routers = [
    # Login gets a focused fast path while the legacy auth router keeps every
    # other account endpoint unchanged.
    auth_login_fast_router,
    auth_router,
    # Authenticated privacy request intake and strictly admin-only review.
    privacy_rights_router,
    # Register focused admin feedback reads before the legacy admin router so
    # separated feedback/testing list and export endpoints take precedence.
    admin_feedback_router,
    # Custom creature content is GM-only campaign prep; keep its focused
    # ownership-enforced routes ahead of the remaining legacy admin endpoints.
    custom_creatures_router,
    admin_router,
    site_updates_router,
    admin_audit_router,
    admin_metrics_router,
    layout_settings_router,
    campaign_invites_router,
    tv_display_router,
    prepared_characters_router,
    campaign_display_router,
    # Register the setup router before the legacy campaigns router so the
    # modern campaign creation/list/detail routes keep their richer setup data.
    campaign_setup_router,
    campaign_workbook_import_router,
    campaigns_router,
    campaign_content_router,
    # Core world-prep record updates keep both the write and response read
    # campaign-scoped. Hierarchy CRUD remains on its own hardened router.
    world_record_updates_router,
    world_hierarchy_router,
    world_router,
    notes_router,
    # NPC/player/inventory/custom-item PUT responses stay inside the same
    # campaign boundary as their writes while legacy routers keep other behavior.
    campaign_record_updates_router,
    npcs_router,
    live_state_router,
    live_party_router,
    combat_router,
    combat_initiative_submissions_router,
    players_router,
    # Top-level map writes validate record references and keep response reads
    # campaign-scoped. Nested pin/path edits remain atomic in map_mutations.
    map_records_router,
    map_mutations_router,
    maps_router,
    tables_router,
    # Shared-brain Rook endpoints are registered before the remaining legacy
    # AI routes so each focused path has one authoritative implementation.
    rook_chat_router,
    rook_form_fill_router,
    rook_generate_router,
    ai_router,
    rook_studio_router,  # Draft-first create/review/save workflow for GM content.
    # Grant, claim/unclaim and ordinary inventory updates are focused before the
    # legacy inventory router so race/ownership/scoping checks stay authoritative.
    inventory_grants_router,
    inventory_claims_router,
    inventory_router,
    # Narrow retry-safe create endpoint used only by explicitly queued offline combat loot.
    offline_inventory_sync_router,
    user_content_router,
    # Player rules feeds sit beside user content so builders can consume uploaded options.
    player_rules_router,
    # Player-side review-first extraction for uploaded PDF/image character sheets.
    character_import_router,
    # Server-authoritative short/long rest recovery must win before legacy character routes.
    character_recovery_router,
    # Non-destructive repair path for early 2024 saves with legacy known-spell storage.
    character_spell_migration_router,
    # Class-aware progression preflight must shadow the primary-class-only legacy route.
    character_progression_preflight_router,
    # Preserve damage, spent Hit Dice and spent spell slots when a character levels.
    character_progression_state_router,
    # Canonicalize builder/import payloads into immediately playable sheet state.
    character_creation_state_router,
    # Prevent the creation-shaped full builder from refilling/overwriting a live character on edit.
    character_edit_state_router,
    # Keep lenient PATCH before the legacy strict characters router so
    # PATCH /characters/{id} accepts current builder/sheet fields.
    character_patch_router,
    # Before the general character routes, so /characters/level-up-grants/mine
    # can never be read as a character id.
    level_up_grants_router,
    characters_router,
    srd_router,
    progression_router,
    rule_systems_router,
    events_router,
    character_templates_router,
    # Paid image-generation routes intentionally not registered for now.
    homebrew_router,
    # The first signed-in screen uses one slim aggregated request instead of
    # downloading full character/campaign/homebrew records via several routes.
    dashboard_bootstrap_router,
    # Lightweight summary sits beside the full handout routes so Player Home
    # can render unread counts without downloading handout bodies.
    player_handout_summary_router,
    handouts_router,
    story_arcs_router,
    quests_router,
    # Known NPCs and places, reduced to player-safe fields.
    player_world_router,
    world_document_router,
    roll_events_router,
]
