"""Exercise real route permissions and persistence with an in-memory database."""
import copy
import importlib.util
import os
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
for key, value in {
    'MONGO_URL': 'mongodb://localhost:27017', 'DB_NAME': 'rqk_unit_tests',
    'JWT_SECRET_KEY': 'unit-test-only-secret', 'APP_URL': 'http://localhost',
    'CORS_ORIGINS': 'http://localhost',
}.items():
    os.environ.setdefault(key, value)

from fastapi import HTTPException
from pydantic import ValidationError
from models import TimelineEventCreate, CampaignEnvironmentUpdate
from utils import auth
from utils.player_views import player_campaign_summary


def route_module(name):
    # Avoid importing unrelated route integrations through routes/__init__.py.
    spec = importlib.util.spec_from_file_location('workspace_' + name, ROOT / 'routes' / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


players = route_module('players')
notes = route_module('notes')
handouts = route_module('handouts')
invites = route_module('campaign_invites')
characters = route_module('characters')
campaigns = route_module('campaigns')


def matches(row, query):
    for key, value in query.items():
        row_value = row.get(key)
        if isinstance(value, dict) and '$in' in value:
            if row_value not in value['$in']:
                return False
        elif isinstance(value, dict) and '$nin' in value:
            if row_value in value['$nin']:
                return False
        elif isinstance(row_value, list):
            if value not in row_value:
                return False
        elif row_value != value:
            return False
    return True


class Cursor:
    def __init__(self, rows):
        self.rows = rows

    def sort(self, *args):
        return self

    async def to_list(self, length):
        return copy.deepcopy(self.rows[:length])


class Collection:
    def __init__(self, rows=()):
        self.rows = copy.deepcopy(list(rows))

    async def find_one(self, query, projection=None):
        return next((copy.deepcopy(row) for row in self.rows if matches(row, query)), None)

    def find(self, query, projection=None):
        # Deliberately ignore projection: the public serializer must also filter.
        return Cursor([row for row in self.rows if matches(row, query)])

    async def insert_one(self, row):
        self.rows.append(copy.deepcopy(row))

    async def delete_one(self, query):
        previous = len(self.rows)
        self.rows = [row for row in self.rows if not matches(row, query)]
        return SimpleNamespace(deleted_count=previous - len(self.rows))

    async def delete_many(self, query):
        previous = len(self.rows)
        self.rows = [row for row in self.rows if not matches(row, query)]
        return SimpleNamespace(deleted_count=previous - len(self.rows))

    async def find_one_and_update(self, query, update):
        previous = await self.find_one(query)
        await self.update_one(query, update)
        return previous

    async def update_one(self, query, update):
        for row in self.rows:
            if matches(row, query):
                row.update(copy.deepcopy(update.get('$set', {})))
                if '$inc' in update:
                    for key, value in update['$inc'].items():
                        row[key] = row.get(key, 0) + value
                return SimpleNamespace(matched_count=1, modified_count=1)
        return SimpleNamespace(matched_count=0, modified_count=0)

    async def update_many(self, query, update):
        matched = 0
        for row in self.rows:
            if matches(row, query):
                matched += 1
                row.update(copy.deepcopy(update.get('$set', {})))
                for key, value in update.get('$pull', {}).items():
                    if isinstance(row.get(key), list):
                        row[key] = [item for item in row[key] if item != value]
        return SimpleNamespace(matched_count=matched, modified_count=matched)


class FailingCollection(Collection):
    async def delete_many(self, query):
        raise RuntimeError('simulated cleanup failure')


class Database(SimpleNamespace):
    def __getitem__(self, name):
        return getattr(self, name)

    async def list_collection_names(self):
        return [
            name for name, value in vars(self).items()
            if isinstance(value, Collection)
        ]


class PlayerWorkspaceTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.campaign = {
            'id': 'c1', 'name': 'Test table', 'dm_user_id': 'gm',
            'world_setting_notes': 'SECRET', 'join_code': 'SECRET',
            'environment': {'weather': 'Rain', 'gm_notes': 'SECRET'},
        }
        self.db = Database(
            calendars=Collection([]),
            campaigns=Collection([self.campaign, {'id': 'c2', 'dm_user_id': 'other-gm'}]),
            player_characters=Collection([
                {'id': 'p1', 'campaign_id': 'c1', 'user_id': 'player', 'name': 'Hero', 'level': 3, 'notes': 'PRIVATE'},
                {'id': 'p2', 'campaign_id': 'c2', 'user_id': 'other', 'name': 'Other hero'},
            ]),
            players=Collection([{'id': 'legacy', 'campaign_id': 'c1', 'character_name': 'Companion', 'gm_notes': 'SECRET'}]),
            campaign_members=Collection([{'campaign_id': 'c1', 'user_id': 'player', 'character_id': 'p1'}]),
            campaign_invites=Collection([
                {'id': 'invite-1', 'campaign_id': 'c1', 'code': 'ABC123'},
                {'id': 'invite-2', 'campaign_id': 'c2', 'code': 'XYZ789'},
            ]),
            campaign_settings=Collection([
                {'id': 'setting-1', 'campaign_id': 'c1'},
                {'id': 'setting-2', 'campaign_id': 'c2'},
            ]),
            npcs=Collection([
                {'id': 'npc-1', 'campaign_id': 'c1'},
                {'id': 'npc-2', 'campaign_id': 'c2'},
            ]),
            quests=Collection([
                {'id': 'quest-1', 'campaign_id': 'c1'},
                {'id': 'quest-2', 'campaign_id': 'c2'},
            ]),
            world_maps=Collection([
                {'id': 'map-1', 'campaign_id': 'c1'},
                {'id': 'map-2', 'campaign_id': 'c2'},
            ]),
            player_notes=Collection([
                {'id': 'note-1', 'campaign_id': 'c1', 'user_id': 'player', 'title': 'Keep me'},
            ]),
            player_journal=Collection([
                {'id': 'journal-1', 'campaign_id': 'c1', 'user_id': 'player', 'content': 'Keep me too'},
            ]),
            user_races=Collection([
                {'id': 'race-1', 'campaign_id': 'c1', 'user_id': 'player', 'visibility': 'campaign'},
            ]),
            custom_rulesets=Collection([
                {'id': 'rules-1', 'shared_campaigns': ['c1', 'c2']},
            ]),
            timeline_events=Collection(),
            journal_entries=Collection([{'id': 'j1', 'character_id': 'p1', 'user_id': 'player'}]),
        )
        for module in (auth, players, notes, invites, characters, campaigns):
            patcher = patch.object(module, 'db', self.db)
            patcher.start()
            self.addCleanup(patcher.stop)

    async def test_player_view_excludes_gm_and_private_character_data(self):
        result = await players.get_player_campaign('c1', 'player')
        self.assertEqual(result['name'], 'Test table')
        self.assertEqual(result['environment'], {'weather': 'Rain'})
        self.assertEqual({p.get('name') or p.get('character_name') for p in result['party']}, {'Hero', 'Companion'})
        self.assertNotIn('SECRET', str(result))
        self.assertNotIn('PRIVATE', str(result))
        self.assertNotIn('user_id', str(result))

    async def test_seasonal_scene_is_campaign_scoped_and_overrides_are_owner_only(self):
        calendar = {'campaign_id': 'c1', 'current_year': 3, 'current_month': 1, 'current_day': 1,
                    'custom_months': [{'name': 'Mist', 'season': 'Floodtide', 'days': 2, 'weather_pattern': 'rainy'}]}
        self.db.calendars.rows.extend([{**calendar, 'campaign_id': 'c2', 'current_day': 2}, calendar])
        self.db.campaigns.rows[0]['campaign_environment'] = {
            'weather': 'fog', 'weather_override_date': '3/1/1', 'weather_override_value': 'ash', 'notes': 'scene notes', 'gm_notes': 'PRIVATE',
        }
        current = await campaigns.get_campaign_environment('c1', 'gm')
        self.assertTrue(current['forecast']['overridden'])
        self.assertNotIn('weather_override_value', current)
        self.assertNotIn('gm_notes', current)
        player = await players.get_player_campaign('c1', 'player')
        self.assertEqual(player['environment'], {'season': 'Floodtide', 'weather': 'ash'})
        for user in ('outsider', 'player'):
            with self.assertRaises(HTTPException) as denied:
                await campaigns.update_campaign_environment('c1', CampaignEnvironmentUpdate(weather_action='resume', forecast_date='3/1/1'), user)
            self.assertEqual(denied.exception.status_code, 404)
        calendar['current_day'] = 2
        with self.assertRaises(HTTPException) as stale:
            await campaigns.update_campaign_environment('c1', CampaignEnvironmentUpdate(weather_action='override', forecast_date='3/1/1'), 'gm')
        self.assertEqual(stale.exception.status_code, 409)
        next_weather = await campaigns.get_campaign_environment('c1', 'gm')
        self.assertFalse(next_weather['forecast']['overridden'])
        self.assertEqual((await players.get_player_campaign('c1', 'player'))['environment']['weather'], next_weather['weather'])

    async def test_outsider_cannot_read_campaign_or_timeline(self):
        for route in (players.get_player_campaign, notes.get_campaign_timeline):
            with self.assertRaises(HTTPException) as error:
                await route('c1', 'outsider')
            self.assertEqual(error.exception.status_code, 403)

    async def test_pending_member_cannot_read_campaign_until_gm_approval(self):
        self.db.campaign_members.rows[0]['status'] = 'pending'
        self.db.player_characters.rows[0]['campaign_join_status'] = 'pending'

        with self.assertRaises(HTTPException) as error:
            await players.get_player_campaign('c1', 'player')

        self.assertEqual(error.exception.status_code, 403)
        self.assertIn('pending GM approval', error.exception.detail)

    async def test_active_member_can_read_campaign(self):
        self.db.campaign_members.rows[0]['status'] = 'active'
        result = await players.get_player_campaign('c1', 'player')
        self.assertEqual(result['name'], 'Test table')

    async def test_legacy_linked_character_without_membership_record_still_has_access(self):
        self.db.campaign_members.rows = []
        result = await players.get_player_campaign('c1', 'player')
        self.assertEqual(result['name'], 'Test table')

    async def test_link_without_membership_requires_an_active_or_legacy_character(self):
        self.db.campaign_members.rows = []
        sheet = self.db.player_characters.rows[0]
        for state in ('pending', 'removed', 'dead', 'retired', 'unknown', ''):
            with self.subTest(state=state):
                sheet['campaign_join_status'] = state
                with self.assertRaises(HTTPException) as error:
                    await players.get_player_campaign('c1', 'player')
                self.assertEqual(error.exception.status_code, 403)

        # An old sheet must not hide a second, active character for the same owner.
        self.db.player_characters.rows.append({**sheet, 'id': 'next', 'campaign_join_status': 'active'})
        result = await players.get_player_campaign('c1', 'player')
        self.assertEqual({row['id'] for row in result['party']}, {'next', 'legacy'})

    async def test_player_party_excludes_inactive_sheets_and_stale_membership_links(self):
        self.db.player_characters.rows.extend([
            {'id': 'pending', 'campaign_id': 'c1', 'user_id': 'new', 'campaign_join_status': 'pending'},
            {'id': 'stale', 'campaign_id': 'c1', 'user_id': 'gone', 'campaign_join_status': 'active'},
            {'id': 'legacy-link', 'campaign_id': 'c1', 'user_id': 'early', 'campaign_join_status': None},
        ])
        self.db.campaign_members.rows.extend([
            {'campaign_id': 'c1', 'user_id': 'gone', 'status': 'removed'},
            {'campaign_id': 'c2', 'user_id': 'early', 'status': 'removed'},
        ])
        result = await players.get_player_campaign('c1', 'player')
        self.assertEqual({row['id'] for row in result['party']}, {'p1', 'legacy', 'legacy-link'})
        self.assertNotIn('user_id', str(result))
        self.assertNotIn('campaign_join_status', str(result))

    async def test_member_directory_keeps_pending_accounts_and_internal_fields_for_gm_only(self):
        self.db.users = Collection([{'username': 'gm'}])
        self.db.campaign_members.rows[0]['shared_rulesets'] = ['private']
        self.db.campaign_members.rows.append({'user_id': 'waiting', 'status': 'pending', 'campaign_id': 'c1'})
        view = await campaigns.get_campaign_members('c1', 'player')
        self.assertEqual([row['user_id'] for row in view['members']], ['player'])
        self.assertNotIn('shared_rulesets', view['members'][0])
        gm = await campaigns.get_campaign_members('c1', 'gm')
        self.assertEqual(len(gm['members']), 2)

    async def test_joined_campaigns_do_not_return_gm_documents(self):
        result = await invites.get_joined_campaigns('player')
        self.assertEqual(result[0]['character_id'], 'p1')
        self.assertNotIn('SECRET', str(result))
        self.assertEqual(self.db.campaigns.rows[0], self.campaign)

    async def test_removed_membership_is_hidden_from_joined_campaigns(self):
        self.db.campaign_members.rows[0]['status'] = 'removed'
        result = await invites.get_joined_campaigns('player')
        self.assertEqual(result, [])

    def setup_invite_caller(self):
        self.db.users = Collection([{'username': 'new', '_id': 'new-account'}])
        self.db.custom_rulesets.rows.append({'id': 'restricted', 'shared_campaigns': ['c1']})
        self.db.player_characters.rows.append({'id': 'new-hero', 'user_id': 'new', 'name': 'Ranger'})

    async def test_disabled_invites_are_rejected_without_reserving_a_membership(self):
        self.setup_invite_caller()
        self.db.campaigns.rows[0]['join_code_enabled'] = False
        with self.assertRaises(HTTPException) as error:
            await campaigns.join_campaign_by_invite('ABC123', 'new')
        self.assertEqual(error.exception.status_code, 403)
        self.assertIsNone(await self.db.campaign_members.find_one({'user_id': 'new'}))
        self.assertEqual(self.db.campaign_invites.rows[0].get('uses', 0), 0)

    async def test_invite_links_wait_for_approval_before_campaign_access_or_rule_sharing(self):
        self.setup_invite_caller()
        with patch.object(campaigns.ws_manager, 'send_to_user') as notify:
            result = await campaigns.join_campaign_by_invite('ABC123', 'new')
        self.assertEqual(result['status'], 'pending')
        self.assertEqual(result['shared_rulesets'], [])
        self.assertNotIn('joined', result['message'].lower())
        notify.assert_not_called()
        member = await self.db.campaign_members.find_one({'user_id': 'new'})
        self.assertEqual(member['status'], 'pending')
        self.assertEqual(member['shared_rulesets'], [])
        self.db.campaigns.rows[0]['description'] = 'Player-only information'
        listing = await invites.get_joined_campaigns('new')
        self.assertEqual(listing[0]['member_status'], 'pending')
        self.assertEqual(listing[0]['name'], 'Test table')
        self.assertNotIn('description', listing[0])
        self.assertNotIn('environment', listing[0])
        self.assertEqual(self.db.campaign_invites.rows[0]['uses'], 1)
        with self.assertRaises(HTTPException) as error:
            await players.get_player_campaign('c1', 'new')
        self.assertEqual(error.exception.status_code, 403)
        await invites.update_campaign_member_status('c1', member['id'], {'status': 'active'}, 'gm')
        self.assertEqual((await players.get_player_campaign('c1', 'new'))['name'], 'Test table')

    async def test_explicit_auto_accept_preserves_invite_links_and_initial_character_selection(self):
        self.setup_invite_caller()
        self.db.campaigns.rows[0]['join_mode'] = 'auto_accept'
        with patch.object(campaigns.ws_manager, 'send_to_user') as notify:
            result = await campaigns.join_campaign_by_invite('ABC123', 'new')
        self.assertEqual(result['status'], 'active')
        self.assertEqual(set(result['shared_rulesets']), {'rules-1', 'restricted'})
        notify.assert_awaited_once()
        await characters.link_character_to_campaign('new-hero', {'campaign_id': 'c1'}, 'new')
        member = await self.db.campaign_members.find_one({'user_id': 'new'})
        self.assertEqual(member['character_id'], 'new-hero')

    async def test_direct_character_link_cannot_replace_an_approved_or_released_character(self):
        self.db.player_characters.rows.append({'id': 'next', 'user_id': 'player', 'campaign_id': 'c2'})
        for released in (False, True):
            with self.subTest(released=released):
                if released:
                    self.db.campaign_members.rows[0].update({'released_character_id': 'p1', 'character_id': None})
                with self.assertRaises(HTTPException) as error:
                    await characters.link_character_to_campaign('next', {'campaign_id': 'c1'}, 'player')
                self.assertEqual(error.exception.status_code, 409)
                self.assertEqual(self.db.player_characters.rows[-1]['campaign_id'], 'c2')

    async def test_direct_link_preserves_gm_party_and_pending_offers(self):
        self.db.player_characters.rows.append({'id': 'gm-hero', 'user_id': 'gm', 'prepared_for_campaign_id': 'c1'})
        with self.assertRaises(HTTPException) as error:
            await characters.link_character_to_campaign('gm-hero', {'campaign_id': 'c1'}, 'gm')
        self.assertEqual(error.exception.status_code, 409)
        self.db.player_characters.rows[-1]['prepared_for_campaign_id'] = None
        await characters.link_character_to_campaign('gm-hero', {'campaign_id': 'c1'}, 'gm')
        self.assertEqual(self.db.player_characters.rows[-1]['campaign_id'], 'c1')
        self.assertIsNone(await self.db.campaign_members.find_one({'user_id': 'gm'}))

    async def test_direct_link_keeps_the_old_roster_if_the_sheet_changed(self):
        self.setup_invite_caller()
        self.db.campaign_members.rows.append({'user_id': 'new', 'campaign_id': 'c1', 'status': 'active'})
        with patch.object(self.db.player_characters, 'update_one', return_value=SimpleNamespace(matched_count=0)):
            with self.assertRaises(HTTPException) as error:
                await characters.link_character_to_campaign('new-hero', {'campaign_id': 'c1'}, 'new')
        self.assertEqual(error.exception.status_code, 409)
        self.assertIsNone(self.db.campaign_members.rows[-1].get('character_id'))

    async def test_direct_link_requires_a_string_campaign_id(self):
        with self.assertRaises(HTTPException) as error:
            await characters.link_character_to_campaign('p1', {'campaign_id': ['c1']}, 'player')
        self.assertEqual(error.exception.status_code, 400)

    async def test_malformed_or_expired_dates_fail_closed_on_all_join_paths(self):
        self.setup_invite_caller()
        for expiry in ('2000-01-01T00:00:00', 'invalid-date', 1234):
            self.db.campaign_invites.rows[0]['expires_at'] = expiry
            for route, arg in (
                (campaigns.join_campaign_by_invite, 'ABC123'),
                (invites.preview_campaign_by_code, {'join_code': 'ABC123'}),
                (invites.join_campaign_by_code, {'join_code': 'ABC123', 'character_id': 'new-hero'}),
            ):
                with self.subTest(expiry=expiry, route=route.__name__):
                    with self.assertRaises(HTTPException) as error:
                        await route(arg, 'new')
                    self.assertEqual(error.exception.status_code, 400)
        self.assertIsNone(await self.db.campaign_members.find_one({'user_id': 'new'}))

    async def test_reusing_join_code_keeps_existing_live_membership_status_in_sync(self):
        self.db.campaign_members.rows[0].update({'id': 'm1', 'status': 'active'})
        self.db.campaigns.rows[0].update({'join_mode': 'gm_approval', 'join_code_enabled': True})
        result = await invites.join_campaign_by_code(
            {'join_code': 'ABC123', 'character_id': 'p1'},
            'player',
        )
        self.assertEqual(result['status'], 'active')
        self.assertEqual(self.db.campaign_members.rows[0]['status'], 'active')
        self.assertEqual(self.db.player_characters.rows[0]['campaign_join_status'], 'active')

        self.db.campaign_members.rows[0]['status'] = 'pending'
        self.db.campaigns.rows[0]['join_mode'] = 'auto_accept'
        result = await invites.join_campaign_by_code(
            {'join_code': 'ABC123', 'character_id': 'p1'},
            'player',
        )
        self.assertEqual(result['status'], 'pending')
        self.assertEqual(self.db.campaign_members.rows[0]['status'], 'pending')
        self.assertEqual(self.db.player_characters.rows[0]['campaign_join_status'], 'pending')

    async def test_deleting_character_detaches_campaign_membership(self):
        result = await characters.delete_character('p1', 'player')

        self.assertEqual(result['message'], 'Character deleted successfully')
        self.assertEqual(self.db.player_characters.rows, [
            {'id': 'p2', 'campaign_id': 'c2', 'user_id': 'other', 'name': 'Other hero'}
        ])
        self.assertEqual(self.db.journal_entries.rows, [])
        membership = self.db.campaign_members.rows[0]
        self.assertIsNone(membership['character_id'])
        self.assertEqual(membership['status'], 'removed')
        self.assertIn('character_removed_at', membership)

    async def test_deleting_campaign_cascades_owned_data_and_preserves_user_content(self):
        result = await campaigns.delete_campaign('c1', 'gm')

        self.assertEqual(result['message'], 'Campaign deleted successfully')
        self.assertEqual(result['campaign_id'], 'c1')
        self.assertEqual([row['id'] for row in self.db.campaigns.rows], ['c2'])
        self.assertEqual(self.db.campaign_members.rows, [])
        self.assertEqual([row['id'] for row in self.db.campaign_invites.rows], ['invite-2'])
        self.assertEqual([row['id'] for row in self.db.campaign_settings.rows], ['setting-2'])
        self.assertEqual([row['id'] for row in self.db.npcs.rows], ['npc-2'])
        self.assertEqual([row['id'] for row in self.db.quests.rows], ['quest-2'])
        self.assertEqual([row['id'] for row in self.db.world_maps.rows], ['map-2'])

        character = next(row for row in self.db.player_characters.rows if row['id'] == 'p1')
        self.assertIsNone(character['campaign_id'])
        self.assertIsNone(character['campaign_name'])
        self.assertIsNone(character['campaign_join_status'])
        self.assertIn('updated_at', character)

        self.assertEqual(len(self.db.player_notes.rows), 1)
        self.assertIsNone(self.db.player_notes.rows[0]['campaign_id'])
        self.assertEqual(len(self.db.player_journal.rows), 1)
        self.assertIsNone(self.db.player_journal.rows[0]['campaign_id'])

        self.assertEqual(len(self.db.user_races.rows), 1)
        self.assertIsNone(self.db.user_races.rows[0]['campaign_id'])
        self.assertEqual(self.db.user_races.rows[0]['visibility'], 'private')
        self.assertEqual(self.db.custom_rulesets.rows[0]['shared_campaigns'], ['c2'])

        self.assertEqual(result['cleanup']['deleted']['npcs'], 1)
        self.assertEqual(result['cleanup']['deleted']['quests'], 1)
        self.assertEqual(result['cleanup']['detached']['player_characters'], 1)
        self.assertEqual(result['cleanup']['detached']['user_races'], 1)
        self.assertEqual(result['cleanup']['references_removed']['custom_rulesets.shared_campaigns'], 1)

    async def test_campaign_parent_survives_cleanup_failure(self):
        self.db.quests = FailingCollection([{'id': 'quest-1', 'campaign_id': 'c1'}])

        with self.assertRaises(RuntimeError):
            await campaigns.delete_campaign('c1', 'gm')

        self.assertTrue(any(row['id'] == 'c1' for row in self.db.campaigns.rows))

    async def test_player_cannot_use_gm_roster(self):
        with self.assertRaises(HTTPException):
            await players.get_players('c1', 'player')

    async def test_direct_notes_do_not_publish_to_either_campaign_feed(self):
        self.db.player_characters.rows.append({'id': 'p3', 'campaign_id': 'c1', 'user_id': 'second'})
        for publish in (True, False):
            payload = notes.GMNoteSync(note_content='Private clue', target_character_ids=['p1'],
                                       create_timeline_event=publish)
            result = await notes.sync_gm_note_to_players('c1', payload, 'gm')
            self.assertEqual(result['synced_count'], 1)
            self.assertIsNone(result['timeline_event_id'])

        self.assertEqual([n['user_id'] for n in self.db.player_notes.rows if n.get('content') == 'Private clue'],
                         ['player', 'player'])
        self.assertEqual(self.db.timeline_events.rows, [])
        self.assertEqual(await notes.get_player_timeline('second'), [])
        self.assertEqual((await notes.get_campaign_timeline('c1', 'second'))['events'], [])

    async def test_audience_checks_include_historical_rows_without_modifying_them(self):
        self.db.player_characters.rows.append({'id': 'p3', 'campaign_id': 'c1', 'user_id': 'second'})
        self.db.timeline_events.rows = [
            {'id': 'shared', 'campaign_id': 'c1', 'title': 'Session', 'gm_notes': 'Private', 'created_by': 'gm'},
            {'id': 'direct', 'campaign_id': 'c1', 'event_type': 'gm_note', 'title': 'Clue',
             'related_character_ids': ['p1', 'other-hero']},
            {'id': 'ambiguous', 'campaign_id': 'c1', 'event_type': 'quest_update',
             'related_character_ids': ['p1'], 'title': 'Old custom kind'},
            {'id': 'wrong', 'campaign_id': 'c1', 'related_character_ids': ['p2']},
            {'id': 'invalid', 'campaign_id': 'c1', 'related_character_ids': 'p1'},
            {'id': 'hidden', 'campaign_id': 'c1', 'audience': 'gm'},
        ]
        original = copy.deepcopy(self.db.timeline_events.rows)
        for user, visible in [('player', ['shared', 'direct', 'ambiguous']), ('second', ['shared'])]:
            for rows in (await notes.get_player_timeline(user),
                         (await notes.get_campaign_timeline('c1', user))['events']):
                self.assertEqual([row['id'] for row in rows], visible)
                for row in rows:
                    self.assertNotIn('related_character_ids', row)
                    self.assertNotIn('gm_notes', row)
                    self.assertNotIn('created_by', row)
        gm = await notes.get_campaign_timeline('c1', 'gm')
        self.assertEqual(len(gm['events']), len(original))
        self.assertEqual(self.db.timeline_events.rows, original)

    async def test_only_active_members_see_new_notes_and_combined_feed(self):
        for state in ('removed', 'dead', 'retired', 'pending', 'unknown', ''):
            self.db.player_characters.rows.extend([
                {'id': 'linked-' + state, 'user_id': 'member-' + state, 'campaign_id': 'c1'},
                {'id': 'old-' + state, 'user_id': 'legacy-' + state, 'campaign_id': 'c1', 'campaign_join_status': state},
            ])
            self.db.campaign_members.rows.append({
                'campaign_id': 'c1', 'user_id': 'member-' + state, 'status': state,
            })
        self.db.player_characters.rows.append({'id': 'active', 'user_id': 'valid', 'campaign_id': 'c1',
                                               'campaign_join_status': 'active'})
        payload = notes.GMNoteSync(note_content='Campaign broadcast')
        response = await notes.sync_gm_note_to_players('c1', payload, 'gm')
        self.assertEqual(response['synced_count'], 2)
        self.assertTrue(response['timeline_event_id'])
        for user in ('player', 'valid'):
            self.assertEqual(len(await notes.get_player_timeline(user)), 1)
        for row in self.db.player_characters.rows[2:-1]:
            self.assertEqual(await notes.get_player_timeline(row['user_id']), [])
        # A later approved player can still see a deliberately campaign-wide entry.
        self.db.campaign_members.rows.append({'campaign_id': 'c1', 'user_id': 'new', 'status': 'active'})
        self.assertEqual(len(await notes.get_player_timeline('new')), 1)

    async def test_no_target_fallback_or_implicit_share_by_another_user(self):
        payload = notes.GMNoteSync(note_content='Private clue', target_character_ids=['p2'])
        before = copy.deepcopy(self.db.player_notes.rows)
        for user in ('player', 'outsider', 'other-gm'):
            with self.assertRaises(HTTPException):
                await notes.sync_gm_note_to_players('c1', payload, user)
        self.assertEqual((await notes.sync_gm_note_to_players('c1', payload, 'gm'))['synced_count'], 0)
        self.assertEqual(before, self.db.player_notes.rows)
        self.assertEqual(self.db.timeline_events.rows, [])

    async def test_a_stale_legacy_sheet_cannot_override_a_late_refusal(self):
        self.db.campaign_members.rows = [
            {'campaign_id': 'c1', 'user_id': 'unrelated-' + str(n), 'status': 'active'} for n in range(1001)
        ] + [{'campaign_id': 'c1', 'user_id': 'player', 'status': 'removed'}]
        self.assertEqual(await notes._approved_campaign_characters('c1'), [])
        self.db.campaign_members.rows = [
            {'campaign_id': 'elsewhere-' + str(n), 'user_id': 'player', 'status': 'active'} for n in range(1001)
        ] + [{'campaign_id': 'c1', 'user_id': 'player', 'status': 'removed'}]
        self.assertNotIn('c1', await notes._timeline_access('player'))

    async def test_deleted_campaign_does_not_survive_on_player_timeline(self):
        self.db.timeline_events.rows.append({'id': 'orphan', 'campaign_id': 'c1'})
        self.db.campaigns.rows = []
        self.assertEqual(await notes.get_player_timeline('player'), [])

    async def test_timeline_character_associations_on_new_public_events_are_not_targets(self):
        self.db.campaign_members.rows.append({'user_id': 'second', 'campaign_id': 'c1', 'status': 'active'})
        payload = TimelineEventCreate(title='At the bridge', related_character_ids=['p1'])
        await notes.create_timeline_event('c1', payload, 'gm')
        event, = await notes.get_player_timeline('second')
        self.assertEqual(event['title'], 'At the bridge')
        self.assertNotIn('related_character_ids', event)

    async def test_update_response_obeys_the_same_owner_filter_as_the_write(self):
        self.db.player_notes.rows.insert(0, {'id': 'note-1', 'user_id': 'other', 'title': 'Unrelated'})
        result = await notes.update_player_note('note-1', notes.PlayerNoteUpdate(title='Changed'), 'player')
        self.assertEqual((result['user_id'], result['title']), ('player', 'Changed'))
        self.assertEqual(self.db.player_notes.rows[0]['title'], 'Unrelated')

    async def test_timeline_save_reload_and_delete(self):
        data = TimelineEventCreate(type='major', title='  New event  ', session_number='', in_game_date=' Day 3 ')
        saved = await notes.create_timeline_event('c1', data, 'gm')
        self.assertEqual(saved['type'], 'major')
        self.assertEqual(saved['title'], 'New event')
        self.assertEqual(saved['session_number'], 0)
        self.assertEqual(saved['in_game_date'], 'Day 3')
        for user in ('gm', 'player'):
            loaded = await notes.get_campaign_timeline('c1', user)
            self.assertEqual(loaded['events'][0]['id'], saved['id'])
        self.assertEqual((await notes.get_player_timeline('player'))[0]['in_game_date'], 'Day 3')
        await notes.delete_timeline_event('c1', saved['id'], 'gm')
        self.assertEqual((await notes.get_campaign_timeline('c1', 'gm'))['events'], [])

    async def test_timeline_location_events_cover_the_whole_timeline(self):
        rows = [{'id': f'e{i}', 'campaign_id': 'c1', 'type': 'session', 'timestamp': f'2026-01-{i:04d}'} for i in range(250)]
        rows.append({'id': 'old-visit', 'campaign_id': 'c1', 'type': 'location', 'related_location_id': 'loc-1', 'timestamp': '2025-01-01'})
        rows.append({'id': 'other-campaign', 'campaign_id': 'c2', 'type': 'location', 'related_location_id': 'loc-2', 'timestamp': '2025-01-01'})
        self.db.timeline_events.rows = rows
        everything = await notes.get_campaign_timeline('c1', 'gm')
        self.assertEqual(len(everything['events']), 200)
        visits = await notes.get_campaign_timeline('c1', 'gm', has_location=True)
        self.assertEqual([event['id'] for event in visits['events']], ['old-visit'])

    async def test_player_cannot_mutate_timeline_and_delete_is_campaign_scoped(self):
        data = TimelineEventCreate(event_type='session', title='Event')
        with self.assertRaises(HTTPException):
            await notes.create_timeline_event('c1', data, 'player')
        self.db.timeline_events.rows.append({'id': 'e2', 'campaign_id': 'c2'})
        for user in ('player', 'gm'):
            with self.assertRaises(HTTPException):
                await notes.delete_timeline_event('c1', 'e2', user)
        self.assertEqual(len(self.db.timeline_events.rows), 1)

    def test_legacy_event_type_and_validation(self):
        self.assertEqual(TimelineEventCreate(event_type='npc_met', title='Meeting').event_type, 'npc_met')
        for values in ({'title': '  '}, {'title': 'Event', 'session_number': -1}):
            with self.assertRaises(ValidationError):
                TimelineEventCreate(**values)

    def test_public_summary_does_not_mutate_campaign(self):
        original = copy.deepcopy(self.campaign)
        player_campaign_summary(self.campaign)
        self.assertEqual(self.campaign, original)


class HandoutAudienceTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.handout = {'id': 'letter', 'campaign_id': 'c1', 'title': 'Letter', 'content': 'First',
                        'allow_player_sharing': True, 'shared_with': ['reader', 'left']}
        self.db = Database(
            campaigns=Collection([{'id': 'c1', 'dm_user_id': 'gm'}]),
            campaign_members=Collection([
                {'campaign_id': 'c1', 'user_id': 'reader', 'username': 'old-display-name', 'status': 'active'},
                {'campaign_id': 'c1', 'username': 'alias-only', 'status': 'active'},
                {'campaign_id': 'c1', 'user_id': 'left', 'status': 'removed'},
                {'campaign_id': 'c1', 'user_id': 'second', 'status': 'active'},
            ]),
            player_characters=Collection([
                {'id': 'c', 'campaign_id': 'c1', 'user_id': 'left'},
                {'id': 'd', 'campaign_id': 'c1', 'user_id': 'waiting', 'campaign_join_status': 'pending'},
                {'id': 'e', 'campaign_id': 'c1', 'user_id': 'legacy'},
                {'id': 'f', 'campaign_id': 'c2', 'user_id': 'other'},
            ]),
            handouts=Collection([self.handout]),
            player_handouts=Collection([
                {'id': 'delivered-' + name, 'handout_id': 'letter', 'campaign_id': 'c1',
                 'title': 'Letter', 'content': 'First', 'username': name, 'read': True, 'saved': True,
                 'allow_player_sharing': True} for name in ['reader', 'left']
            ]),
        )
        for module in (auth, handouts):
            patcher = patch.object(module, 'db', self.db)
            patcher.start()
            self.addCleanup(patcher.stop)

    async def test_gm_updates_reach_only_current_recipients_and_preserve_saved_copies(self):
        update = {'title': 'Second letter', 'content': 'Revised', 'allow_player_sharing': False}
        await handouts.update_handout('c1', 'letter', update, 'gm')
        current, archived = self.db.player_handouts.rows
        self.assertEqual(current['content'], 'Revised')
        self.assertFalse(current['read'])
        self.assertTrue(current['saved'])
        self.assertEqual(archived['content'], 'First')
        self.assertTrue(archived['read'])
        self.assertTrue(archived['saved'])
        self.assertEqual((await handouts.get_player_handouts('left'))[0]['content'], 'First')

    async def test_only_approved_users_appear_once_and_no_display_name_becomes_an_account(self):
        rows = await handouts._get_handout_recipients('c1')
        self.assertCountEqual([row['username'] for row in rows], ['reader', 'second', 'legacy'])
        options = await handouts.get_player_handout_share_options('letter', 'reader')
        self.assertCountEqual([row['username'] for row in options['recipients']], ['second', 'legacy'])

    async def test_removed_recipient_cannot_look_up_members_or_forward_the_old_copy(self):
        for possible in (lambda: handouts.get_player_handout_share_options('letter', 'left'),
                         lambda: handouts.share_player_handout('letter', {'recipients': ['second']}, 'left')):
            with self.assertRaises(HTTPException) as blocked:
                await possible()
            self.assertEqual(blocked.exception.status_code, 403)
        self.assertEqual(len(self.db.player_handouts.rows), 2)

    async def test_an_old_copy_cannot_override_a_disabled_or_deleted_source(self):
        self.db.handouts.rows[0]['allow_player_sharing'] = False
        with self.assertRaises(HTTPException) as blocked:
            await handouts.get_player_handout_share_options('letter', 'reader')
        self.assertEqual(blocked.exception.status_code, 403)
        with self.assertRaises(HTTPException):
            await handouts.share_player_handout('letter', {'recipients': ['legacy']}, 'reader')
        self.db.handouts.rows = []
        with self.assertRaises(HTTPException):
            await handouts.get_player_handout_share_options('letter', 'reader')
        with self.assertRaises(HTTPException):
            await handouts.share_player_handout('letter', {'recipients': ['legacy']}, 'reader')
        self.assertEqual(len(self.db.player_handouts.rows), 2)

    async def test_an_omitted_edit_option_cannot_unlock_an_existing_handout(self):
        self.db.handouts.rows[0]['allow_player_sharing'] = False
        saved = await handouts.update_handout('c1', 'letter', {'title': 'Still private'}, 'gm')
        self.assertFalse(saved['allow_player_sharing'])
        with self.assertRaises(HTTPException):
            await handouts.update_handout('c1', 'letter', {'title': 'Locked', 'allow_player_sharing': 'false'}, 'gm')

    async def test_invalid_or_changed_selection_prevents_any_delivery(self):
        for requested in ([' '], ['second', 'left'], ['second', 'other'], 'second', [None], None):
            with self.subTest(requested=requested):
                with self.assertRaises(HTTPException):
                    await handouts.share_handout('c1', 'letter', {'recipients': requested}, 'gm')
                with self.assertRaises(HTTPException):
                    await handouts.share_player_handout('letter', {'recipients': requested}, 'reader')
        with self.assertRaises(HTTPException):
            await handouts.share_handout('c1', 'letter', {}, 'gm')
        self.assertEqual(len(self.db.player_handouts.rows), 2)

    async def test_a_late_membership_restriction_cannot_restore_legacy_eligibility(self):
        self.db.campaign_members.rows.extend(
            {'campaign_id': 'c1', 'user_id': 'member-' + str(n)} for n in range(201)
        )
        self.db.campaign_members.rows.append({'campaign_id': 'c1', 'user_id': 'legacy', 'status': 'pending'})
        rows = await handouts._get_handout_recipients('c1')
        self.assertNotIn('legacy', [row['username'] for row in rows])

    async def test_gm_broadcast_requires_an_explicit_empty_list_and_keeps_unique_recipients(self):
        audience = {'legacy', 'reader', 'second'}
        self.assertEqual(handouts._selected_recipients({'recipients': []}, audience, all_if_empty=True),
                         sorted(audience))
        self.assertEqual(handouts._selected_recipients({'recipients': ['reader', 'reader']}, audience),
                         ['reader'])
        with self.assertRaises(HTTPException):
            handouts._selected_recipients({'recipients': []}, audience)

    async def test_older_edit_cannot_replace_another_tabs_handout_or_player_copies(self):
        self.db.handouts.rows[0]['updated_at'] = 'v2'
        before = copy.deepcopy(self.db.player_handouts.rows)
        for version in ('v1', None):
            with self.assertRaises(HTTPException) as caught:
                await handouts.update_handout('c1', 'letter', {
                    'title': 'Stale draft', 'expected_updated_at': version,
                }, 'gm')
            self.assertEqual(caught.exception.status_code, 409)
        self.assertEqual(self.db.handouts.rows[0]['title'], 'Letter')
        self.assertEqual(self.db.player_handouts.rows, before)

    async def test_an_untimestamped_record_can_be_edited_once_from_its_original_version(self):
        edit = {'title': 'Reviewed', 'content': 'Correction', 'expected_updated_at': None}
        result = await handouts.update_handout('c1', 'letter', edit, 'gm')
        self.assertTrue(result.get('updated_at'))
        self.assertNotIn('expected_updated_at', result)
        with self.assertRaises(HTTPException) as caught:
            await handouts.update_handout('c1', 'letter', edit, 'gm')
        self.assertEqual(caught.exception.status_code, 409)
        current = {**edit, 'expected_updated_at': result['updated_at'], 'content': 'Next revision'}
        updated = await handouts.update_handout('c1', 'letter', current, 'gm')
        self.assertEqual(updated['content'], 'Next revision')
        self.assertNotEqual(updated['updated_at'], result['updated_at'])

    async def test_an_old_view_cannot_reveal_a_different_revision(self):
        before = copy.deepcopy(self.db.player_handouts.rows)
        self.db.handouts.rows[0]['updated_at'] = 'newer'
        for version in ['older', None]:
            with self.assertRaises(HTTPException) as caught:
                await handouts.share_handout('c1', 'letter', {
                    'expected_updated_at': version, 'recipients': ['second'],
                }, 'gm')
            self.assertEqual(caught.exception.status_code, 409)
        self.assertEqual(self.db.player_handouts.rows, before)
        self.assertEqual(self.db.handouts.rows[0]['updated_at'], 'newer')

    async def test_invalid_revisions_fail_before_writes(self):
        for value in [0, True, {}, [], ' ', 'a' * 256]:
            payload = {'title': 'Stale', 'expected_updated_at': value, 'recipients': ['second']}
            for action in (handouts.update_handout, handouts.share_handout):
                with self.assertRaises(HTTPException) as caught:
                    await action('c1', 'letter', payload, 'gm')
                self.assertEqual(caught.exception.status_code, 422)
        self.assertEqual(self.db.handouts.rows, [self.handout])

    async def test_invalid_recipients_do_not_advance_a_reviewed_version(self):
        self.db.handouts.rows[0]['updated_at'] = 'reviewed'
        with self.assertRaises(HTTPException) as caught:
            await handouts.share_handout('c1', 'letter', {
                'expected_updated_at': 'reviewed', 'recipients': ['reader', 'left'],
            }, 'gm')
        self.assertEqual(caught.exception.status_code, 409)
        self.assertEqual(self.db.handouts.rows[0]['updated_at'], 'reviewed')

    async def test_revision_is_checked_after_loading_recipients_before_any_delivery(self):
        self.db.handouts.rows[0]['updated_at'] = 'reviewed'

        async def changed_while_looking_up_party(campaign_id):
            self.db.handouts.rows[0]['updated_at'] = 'newer'
            return [{'username': 'second'}]

        with patch.object(handouts, '_get_handout_recipients', changed_while_looking_up_party):
            with self.assertRaises(HTTPException) as caught:
                await handouts.share_handout('c1', 'letter', {
                    'expected_updated_at': 'reviewed', 'recipients': ['second'],
                }, 'gm')
        self.assertEqual(caught.exception.status_code, 409)
        self.assertEqual(self.db.handouts.rows[0]['updated_at'], 'newer')

    async def test_review_precondition_does_not_disclose_if_another_gm_has_a_record(self):
        for action in (handouts.update_handout, handouts.share_handout):
            with self.assertRaises(HTTPException) as caught:
                await action('c1', 'letter', {
                    'title': 'Other', 'expected_updated_at': {}, 'recipients': ['reader'],
                }, 'another-gm')
            self.assertEqual(caught.exception.status_code, 404)

    async def test_stale_delete_preserves_the_original_and_every_personal_copy(self):
        self.db.handouts.rows[0]['updated_at'] = 'v2'
        for version, expected in [('v1', 409), (None, 409), (False, 422)]:
            with self.assertRaises(HTTPException) as caught:
                await handouts.delete_handout('c1', 'letter', 'gm', {'expected_updated_at': version})
            self.assertEqual(caught.exception.status_code, expected)
        self.assertEqual(len(self.db.handouts.rows), 1)
        self.assertEqual(len(self.db.player_handouts.rows), 2)
        result = await handouts.delete_handout('c1', 'letter', 'gm', {'expected_updated_at': 'v2'})
        self.assertEqual(result['deleted_deliveries'], 2)

    async def test_partial_edits_preserve_linked_files_and_content_without_republishing_old_copies(self):
        original = {
            'category': 'map', 'attachment_type': 'application/pdf', 'attachment_name': 'map.pdf',
            'attachment_url': 'fixture-map', 'image_url': '', 'allow_player_sharing': False,
        }
        for row in [self.db.handouts.rows[0], *self.db.player_handouts.rows]:
            row.update(original)
        saved = await handouts.update_handout('c1', 'letter', {'title': 'Renamed'}, 'gm')
        self.assertEqual(saved['content'], 'First')
        for key, value in original.items():
            self.assertEqual(saved[key], value)
            self.assertEqual(self.db.player_handouts.rows[0][key], value)
        self.assertEqual(self.db.player_handouts.rows[1]['title'], 'Letter')
        replacement = {'title': 'Replacement', 'content': '', 'attachment_url': '',
                       'attachment_type': '', 'attachment_name': '', 'image_url': '',
                       'expected_updated_at': saved['updated_at']}
        cleared = await handouts.update_handout('c1', 'letter', replacement, 'gm')
        self.assertEqual(cleared['content'], '')
        self.assertEqual(cleared['attachment_url'], '')
        self.assertFalse(cleared['allow_player_sharing'])

    async def test_invalid_or_interrupted_attachment_payload_does_not_change_a_saved_version(self):
        for field in ('title', 'content', 'category', 'attachment_url', 'attachment_type', 'attachment_name', 'image_url'):
            with self.subTest(field=field), self.assertRaises(HTTPException) as caught:
                await handouts.update_handout('c1', 'letter', {'title': 'New', field: {}}, 'gm')
            self.assertEqual(caught.exception.status_code, 422)
        self.assertEqual(self.db.handouts.rows, [self.handout])

    async def test_removed_or_unknown_handout_never_becomes_an_edit_or_create(self):
        for action in (handouts.update_handout, handouts.share_handout):
            with self.assertRaises(HTTPException) as caught:
                await action('c1', 'missing', {
                    'title': 'Missing', 'recipients': ['reader'], 'expected_updated_at': None,
                }, 'gm')
            self.assertEqual(caught.exception.status_code, 404)
        self.assertEqual(self.db.handouts.rows, [self.handout])

    async def test_text_upload_intake_has_inline_content_and_no_separate_file(self):
        # This is buildTextHandoutPayload from the GM Uploads screen.
        data = {'title': 'Gate', 'content': 'Read the clue', 'category': 'lore',
                'attachment_type': 'text/plain', 'attachment_name': 'Gate.txt'}
        created = await handouts.create_handout('c1', data, 'gm')
        self.assertEqual(created['content'], data['content'])
        self.assertEqual(created['attachment_url'], '')
        self.assertEqual(created['attachment_name'], 'Gate.txt')
        self.assertEqual(created['shared_with'], [])
        edit = {**data, 'title': 'Renamed', 'content': 'Read the second clue', 'attachment_url': '',
                'image_url': '', 'expected_updated_at': created['updated_at']}
        saved = await handouts.update_handout('c1', created['id'], edit, 'gm')
        self.assertEqual(saved['content'], 'Read the second clue')
        self.assertEqual(saved['attachment_name'], 'Gate.txt')
        with self.assertRaises(HTTPException) as stale:
            await handouts.update_handout('c1', created['id'], edit, 'gm')
        self.assertEqual(stale.exception.status_code, 409)

    async def test_inline_text_can_reopen_a_legacy_record_but_never_replace_a_file(self):
        data = {'title': 'Renamed', 'content': 'Revised', 'attachment_type': 'text/plain',
                'attachment_name': 'Letter.txt', 'attachment_url': '', 'image_url': ''}
        self.db.handouts.rows[0].update(attachment_type='text/plain', attachment_name='Letter.txt')
        saved = await handouts.update_handout('c1', 'letter', data, 'gm')
        self.assertEqual(saved['title'], 'Renamed')
        self.assertEqual(self.db.player_handouts.rows[0]['content'], 'Revised')
        for field in ('attachment_url', 'image_url'):
            self.db.handouts.rows[0].update({field: 'fixture-file'})
            before = copy.deepcopy(self.db.handouts.rows[0])
            with self.assertRaises(HTTPException) as invalid:
                await handouts.update_handout('c1', 'letter', {**data, 'content': 'Other'}, 'gm')
            self.assertEqual(invalid.exception.status_code, 422)
            self.assertEqual(self.db.handouts.rows[0], before)
            self.assertEqual(self.db.player_handouts.rows[0]['content'], 'Revised')
            self.db.handouts.rows[0][field] = ''

    async def test_missing_file_is_not_inline_text_by_default(self):
        data = {'title': 'Map', 'content': 'Text', 'attachment_type': 'text/plain', 'attachment_name': 'Map.txt'}
        for patch in ({'attachment_type': 'application/pdf'}, {'attachment_name': 'map.pdf'},
                      {'attachment_name': ''}, {'attachment_type': ''}):
            with self.assertRaises(HTTPException) as invalid:
                await handouts.create_handout('c1', {**data, **patch}, 'gm')
            self.assertEqual(invalid.exception.status_code, 422)
        self.assertEqual(len(self.db.handouts.rows), 1)

    async def test_a_partial_file_selection_cannot_clear_or_relabel_the_saved_file(self):
        self.db.handouts.rows[0].update(attachment_url='fixture-map', attachment_name='map.pdf')
        for partial in [{'attachment_name': 'letter.pdf'}, {'attachment_url': '', 'attachment_type': 'application/pdf'}]:
            with self.assertRaises(HTTPException) as caught:
                await handouts.update_handout('c1', 'letter', {'title': 'Changed', **partial}, 'gm')
            self.assertEqual(caught.exception.status_code, 422)
        self.assertEqual(self.db.handouts.rows[0]['attachment_url'], 'fixture-map')
        self.assertEqual(self.db.handouts.rows[0]['attachment_name'], 'map.pdf')

    async def test_create_supports_legacy_images_and_rejects_invalid_file_fields(self):
        saved = await handouts.create_handout('c1', {'title': 'Map', 'image_url': 'fixture-image'}, 'gm')
        self.assertEqual(saved['attachment_url'], 'fixture-image')
        self.assertEqual(saved['attachment_type'], 'image/upload')
        self.assertEqual(saved['shared_with'], [])
        with self.assertRaises(HTTPException) as caught:
            await handouts.create_handout('c1', {'title': 'Other', 'attachment_name': []}, 'gm')
        self.assertEqual(caught.exception.status_code, 422)
        self.assertEqual(len(self.db.handouts.rows), 2)

    async def test_other_gm_cannot_read_or_apply_a_handout_edit(self):
        with self.assertRaises(HTTPException):
            await handouts.update_handout('c1', 'letter', {'title': 'Other'}, 'another-gm')
        with self.assertRaises(HTTPException):
            await handouts.share_handout('c1', 'letter', {'recipients': []}, 'another-gm')
        self.assertEqual(self.db.handouts.rows, [self.handout])


if __name__ == '__main__':
    unittest.main()
