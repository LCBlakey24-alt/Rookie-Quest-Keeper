"""Which collections a campaign clean-up may delete from, and which it must not.

Shared by campaign deletion (routes/campaigns.py) and account deletion
(routes/auth.py), so the two can never disagree about what belongs to a
campaign and what belongs to its players.
"""

# Campaign deletion deliberately sweeps records by campaign_id so newly-added
# campaign-owned collections are cleaned up without another hand-maintained list.
# These collections are excluded because the records belong to a user/site and
# may only reference a campaign.
CAMPAIGN_SWEEP_EXCLUSIONS = {
    'campaigns',
    'users',
    'password_resets',
    'site_settings',
    'layout_settings',
    'player_characters',
    'player_notes',
    'player_journal',
    # Character journals (routes/characters.py) belong to their player.
    'journal_entries',
    'custom_rulesets',
    'reviews',
    'improvement_feedback',
    'ai_usage',
    'user_rulesets',
    'user_playtest_packs',
    'user_playtest_content',
    'user_races',
    'user_classes',
    'user_subclasses',
    'user_backgrounds',
    'user_feats',
    'user_spells',
    'user_magic_items',
    'user_monsters',
    'user_npcs',
    'user_custom_rules',
    'homebrew_items',
    'character_templates',
    # A rule import can carry a campaign_id in its original data. Only its
    # system determines access. A campaign sweep cannot remove that library.
    'rule_systems',
    'game_classes',
    'game_subclasses',
    'game_races',
    'game_spells',
    'game_items',
    'game_feats',
    'game_monsters',
    'class_level_features',
    'progression_classes',
    'progression_races',
    'progression_features',
    'class_level_progressions',
    'feature_choices',
    'character_features',
    'admin_audit_log',
    'privacy_rights_requests',
    'site_updates',
}

# A player's own notes and journals may reference a campaign. Cleaning up the
# campaign (or its GM's account) only removes that link; they stay the player's.
PERSONAL_CAMPAIGN_REFERENCES = ('player_notes', 'player_journal', 'journal_entries')

USER_HOMEBREW_CAMPAIGN_REFERENCES = (
    'user_rulesets',
    'user_races',
    'user_classes',
    'user_subclasses',
    'user_backgrounds',
    'user_feats',
    'user_spells',
    'user_magic_items',
    'user_monsters',
    'user_npcs',
    'user_custom_rules',
    'homebrew_items',
)

USER_PLAYTEST_CAMPAIGN_REFERENCES = (
    'user_playtest_packs',
    'user_playtest_content',
)
