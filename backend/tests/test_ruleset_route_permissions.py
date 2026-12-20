"""Regression tests for account identity and private rule-system read access."""
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
for name, value in {
    'MONGO_URL': 'mongodb://localhost:27017',
    'DB_NAME': 'rookiequestkeeper_test',
    'JWT_SECRET_KEY': 'rule-access-test-secret',
    'APP_URL': 'http://localhost:3000',
    'CORS_ORIGINS': 'http://localhost:3000',
}.items():
    os.environ.setdefault(name, value)

from models import RulesetUpload  # noqa: E402
from routes import ai, progression, rule_systems  # noqa: E402
from utils import auth  # noqa: E402


class EmptyCursor:
    async def to_list(self, length):
        return []


class PersonalRulesetIdentityTests(unittest.IsolatedAsyncioTestCase):
    async def test_all_six_personal_ruleset_actions_find_username_not_email(self):
        user = {'_id': 'mongo-owner-1', 'username': 'Rook', 'email': 'rook@example.com'}
        users = SimpleNamespace(find_one=AsyncMock(return_value=user))
        ruleset = {'id': 'ruleset-one', 'owner_id': 'mongo-owner-1',
                   'name': 'Own Rules', 'shared_with': [], 'shared_campaigns': [], 'is_public': False}
        records = SimpleNamespace(
            find_one=AsyncMock(return_value=dict(ruleset)),
            find=Mock(return_value=EmptyCursor()),
            insert_one=AsyncMock(),
            update_one=AsyncMock(),
            delete_one=AsyncMock(),
        )
        fake_db = SimpleNamespace(users=users, custom_rulesets=records)
        calls = [
            lambda: rule_systems.upload_custom_ruleset(
                RulesetUpload(name='Own Rules', rules_type='full', content={}), username='Rook'),
            lambda: rule_systems.get_user_rulesets(username='Rook'),
            lambda: rule_systems.get_ruleset('ruleset-one', username='Rook'),
            lambda: rule_systems.update_ruleset('ruleset-one', {'name': 'Renamed'}, username='Rook'),
            lambda: rule_systems.delete_ruleset('ruleset-one', username='Rook'),
            lambda: rule_systems.share_ruleset('ruleset-one', {'user_ids': ['player-two']}, username='Rook'),
        ]
        with patch.object(rule_systems, 'db', fake_db):
            for action in calls:
                users.find_one.reset_mock()
                await action()
                users.find_one.assert_awaited_once_with({'username': 'Rook'})

    async def test_another_user_cannot_change_someone_elses_ruleset(self):
        fake_db = SimpleNamespace(
            users=SimpleNamespace(find_one=AsyncMock(return_value={'_id': 'stranger', 'username': 'Stranger'})),
            custom_rulesets=SimpleNamespace(
                find_one=AsyncMock(return_value={'id': 'ruleset-one', 'owner_id': 'original-owner'}),
                update_one=AsyncMock(),
            )
        )
        with patch.object(rule_systems, 'db', fake_db):
            with self.assertRaises(HTTPException) as rejected:
                await rule_systems.update_ruleset('ruleset-one', {'name': 'Hacked'}, username='Stranger')
        self.assertEqual(rejected.exception.status_code, 403)
        fake_db.custom_rulesets.update_one.assert_not_awaited()


class PrivateRuleSystemReadTests(unittest.IsolatedAsyncioTestCase):
    async def test_private_and_missing_systems_are_not_exposed_to_other_users(self):
        methods = [
            lambda: rule_systems.get_rule_system('secret', username='Stranger'),
            lambda: rule_systems.get_system_classes('secret', username='Stranger'),
            lambda: rule_systems.get_class_details('secret', 'class-a', username='Stranger'),
            lambda: rule_systems.get_system_races('secret', username='Stranger'),
            lambda: rule_systems.get_system_spells('secret', username='Stranger'),
            lambda: rule_systems.get_system_items('secret', username='Stranger'),
            lambda: rule_systems.get_system_feats('secret', username='Stranger'),
            lambda: rule_systems.get_system_monsters('secret', username='Stranger'),
        ]
        collection = SimpleNamespace(find_one=AsyncMock(return_value={'id': 'secret', 'owner_id': 'Owner', 'is_official': False}))
        with patch.object(rule_systems, 'db', SimpleNamespace(rule_systems=collection)):
            for call in methods:
                with self.subTest(method=call):
                    with self.assertRaises(HTTPException) as rejected:
                        await call()
                    self.assertEqual(rejected.exception.status_code, 404)

    async def test_official_system_and_own_system_remain_visible(self):
        for system in [
            {'id': 'standard', 'is_official': True, 'owner_id': None},
            {'id': 'mine', 'is_official': False, 'owner_id': 'Rook'},
        ]:
            collection = SimpleNamespace(find_one=AsyncMock(return_value=system), count_documents=AsyncMock(return_value=1))
            with patch.object(rule_systems, 'db', SimpleNamespace(rule_systems=collection)):
                actual = await rule_systems._require_visible_rule_system(system['id'], 'Rook')
            self.assertEqual(actual, system)


class ProgressionVisibilityTests(unittest.IsolatedAsyncioTestCase):
    async def test_public_catalogue_is_scoped_before_limiting_and_has_no_metadata(self):
        systems = SimpleNamespace(find=Mock(return_value=EmptyCursor()))
        with patch.object(progression, 'db', SimpleNamespace(rule_systems=systems)):
            response = await progression.get_rule_systems()
        self.assertEqual(response['systems'][0]['id'], '5e-srd')
        query, fields = systems.find.call_args.args
        self.assertIsNone(query['owner_id'])
        self.assertIn({'is_official': True}, query['$or'])
        self.assertIn({'id': {'$in': ['starter-fantasy', '5e-srd']}}, query['$or'])
        self.assertEqual({key for key in fields if fields[key]}, {
            'id', 'name', 'version', 'description', 'max_level', 'ability_scores',
        })

    async def test_new_admin_record_is_marked_for_progression_only_and_serialisable(self):
        async def simulate_insert(document):
            document['_id'] = object()
            return SimpleNamespace(acknowledged=True)
        inserts = AsyncMock(side_effect=simulate_insert)
        systems = SimpleNamespace(insert_one=inserts, find_one=AsyncMock(return_value=None))
        with patch.object(progression, 'db', SimpleNamespace(rule_systems=systems)), \
             patch.object(progression, 'require_admin', AsyncMock()):
            reply = await progression.create_rule_system(
                progression.ProgressionRuleSystem(name='Reference'), username='staff')
        record = inserts.await_args.args[0]
        self.assertTrue(record['progression_reference'])
        self.assertNotIn('is_official', record)
        self.assertNotIn('_id', reply['system'])

    async def test_member_cannot_resolve_the_gms_personal_uploads_for_rook(self):
        campaign = {'id': 'table', 'dm_user_id': 'gm', 'system': 'Personal'}
        systems = SimpleNamespace(find_one=AsyncMock(return_value=None))
        with patch.object(auth, 'db', SimpleNamespace(rule_systems=systems)):
            self.assertIsNone(await auth.get_campaign_rule_system(campaign, 'member'))
        self.assertEqual(systems.find_one.await_count, 2)
        for call in systems.find_one.await_args_list:
            query = call.args[0]
            self.assertNotIn('gm', repr(query))
            self.assertNotIn('member', repr(query))
            self.assertIsNone(query['owner_id'])

    async def test_only_the_gm_can_resolve_their_own_personal_system(self):
        systems = SimpleNamespace(find_one=AsyncMock(return_value={'id': 'my-system'}),
                                  count_documents=AsyncMock(return_value=1))
        with patch.object(auth, 'db', SimpleNamespace(rule_systems=systems)):
            found = await auth.get_campaign_rule_system({'dm_user_id': 'gm', 'system': 'Garden'}, 'gm')
        self.assertEqual(found['id'], 'my-system')
        self.assertEqual(systems.find_one.await_args.args[0]['owner_id'], 'gm')

    async def test_missing_and_blank_rule_labels_do_not_pick_a_random_upload(self):
        systems = SimpleNamespace(find_one=AsyncMock())
        with patch.object(auth, 'db', SimpleNamespace(rule_systems=systems)):
            for label in ('  ', None, {}, ['table']):
                self.assertIsNone(await auth.get_campaign_rule_system({'dm_user_id': 'gm', 'system': label}, 'gm'))
        systems.find_one.assert_not_awaited()

    async def test_invalid_campaign_reference_stops_before_any_lookup(self):
        with patch.object(ai, 'verify_campaign_membership', AsyncMock()) as check:
            for value in (None, {}, ['table'], '  ', 123):
                with self.assertRaises(HTTPException) as caught:
                    await ai.ai_generate_with_rules({'campaign_id': value}, 'member')
                self.assertEqual(caught.exception.status_code, 400)
        check.assert_not_awaited()



class RuleLibraryOwnershipTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.system = {'id': 'system', 'owner_id': 'Owner'}
        self.library = SimpleNamespace(
            find_one=AsyncMock(return_value=self.system),
            find=Mock(return_value=EmptyCursor()),
            count_documents=AsyncMock(return_value=1),
        )
        receipt = SimpleNamespace(acknowledged=True, matched_count=1)
        self.items = SimpleNamespace(
            count_documents=AsyncMock(return_value=1),
            find_one=AsyncMock(return_value=None),
            insert_one=AsyncMock(return_value=receipt),
            update_one=AsyncMock(return_value=receipt),
        )
        self.db = SimpleNamespace(rule_systems=self.library, **{
            name: self.items for name in ('game_classes', 'game_subclasses', 'game_races',
                                          'game_spells', 'game_items', 'game_feats',
                                          'game_monsters', 'class_level_features')
        })
        patcher = patch.object(rule_systems, 'db', self.db)
        patcher.start()
        self.addCleanup(patcher.stop)

    async def upload(self, rows, username='Owner'):
        batch = rule_systems.ContentUpload(
            system_id='system', content_type='classes', data=rows, overwrite_existing=True,
        )
        return await rule_systems.bulk_upload_content('system', batch, username)

    async def test_a_legacy_public_flag_cannot_expose_a_personal_library(self):
        self.system['is_official'] = True
        with self.assertRaises(HTTPException) as unavailable:
            await rule_systems._require_visible_rule_system('system', 'Other')
        self.assertEqual(unavailable.exception.status_code, 404)
        await rule_systems.get_rule_systems('Other')
        self.assertEqual(self.library.find.call_args.args[0]['$or'], [
            {'owner_id': None, 'is_official': True}, {'owner_id': 'Other'},
        ])

    async def test_admin_cannot_write_to_another_persons_rules_through_either_upload(self):
        with patch.object(rule_systems, 'is_admin', AsyncMock(return_value=True)):
            for call in (
                self.upload([{'name': 'Example'}], 'Staff'),
                rule_systems.upload_content_file('system', 'classes', None, username='Staff'),
            ):
                with self.assertRaises(HTTPException) as unavailable:
                    await call
                self.assertEqual(unavailable.exception.status_code, 404)
        self.items.insert_one.assert_not_awaited()

    async def test_ambiguous_record_is_not_a_shared_library(self):
        self.system['owner_id'] = None
        with patch.object(rule_systems, 'is_admin', AsyncMock(return_value=True)):
            with self.assertRaises(HTTPException) as forbidden:
                await self.upload([{'name': 'Example'}], 'Staff')
        self.assertEqual(forbidden.exception.status_code, 403)

    async def test_duplicate_system_ids_cannot_be_used_to_read_or_upload_content(self):
        self.library.count_documents.return_value = 2
        with self.assertRaises(HTTPException):
            await rule_systems.get_system_classes('system', 'Owner')
        with self.assertRaises(HTTPException):
            await self.upload([{'name': 'Example'}])
        self.items.insert_one.assert_not_awaited()

    async def test_progression_cannot_reuse_a_private_system_id(self):
        self.library.insert_one = AsyncMock()
        with patch.object(progression, 'db', self.db), patch.object(progression, 'require_admin', AsyncMock()):
            with self.assertRaises(HTTPException) as duplicate:
                await progression.create_rule_system(
                    progression.ProgressionRuleSystem(id='system', name='Official'), username='Staff')
            self.assertEqual(duplicate.exception.status_code, 409)
        self.library.insert_one.assert_not_awaited()

    async def test_overwrite_preserves_the_existing_class_and_subclass_link(self):
        self.items.find_one.return_value = {
            '_id': 'mongo-id', 'name': 'Guide', 'system_id': 'system',
            'id': 'kept', 'created_at': 'then',
        }
        reply = await self.upload([{'name': 'Guide', 'hit_die': 10}])
        self.assertEqual(reply['updated'], 1)
        query, changes = self.items.update_one.await_args.args
        self.assertEqual(query, {'_id': 'mongo-id', 'system_id': 'system', 'name': 'Guide'})
        self.assertNotIn('id', changes['$set'])
        self.assertNotIn('created_at', changes['$set'])
        self.assertEqual(changes['$set']['hit_die'], 10)
        self.items.update_one.return_value.matched_count = 0
        self.assertFalse((await self.upload([{'name': 'Guide', 'hit_die': 12}]))['success'])

    async def test_never_reassign_a_class_or_import_database_identifiers(self):
        self.items.find_one.return_value = {'_id': 'record', 'id': 'retained', 'name': 'Guide'}
        result = await self.upload([
            {'name': 'Guide', 'id': 'replaced'},
            {'name': 'Guide', '_id': 'foreign'}, {'name': ''}, {'name': None},
        ])
        self.assertEqual(len(result['errors']), 4)
        self.items.update_one.assert_not_awaited()
        self.items.insert_one.assert_not_awaited()

    async def test_missing_write_receipts_and_database_errors_cannot_claim_success_or_expose_data(self):
        self.items.insert_one.side_effect = [SimpleNamespace(acknowledged=False), rule_systems.PyMongoError('private details')]
        result = await self.upload([{'name': 'One'}, {'name': 'Two'}])
        self.assertFalse(result['success'])
        self.assertEqual(result['created'], 0)
        self.assertEqual(len(result['errors']), 2)
        self.assertNotIn('private details', repr(result))

    async def test_upload_target_must_match_the_form_and_the_route(self):
        batch = rule_systems.ContentUpload(
            system_id='other', content_type='classes', data=[{'name': 'First'}],
        )
        with self.assertRaises(HTTPException) as bad:
            await rule_systems.bulk_upload_content('system', batch, 'Owner')
        self.assertEqual(bad.exception.status_code, 400)
        self.items.insert_one.assert_not_awaited()

    async def test_ambiguous_class_is_not_overwritten(self):
        self.items.find_one.return_value = {'_id': 'first', 'id': 'original'}
        self.items.count_documents.return_value = 2
        self.assertFalse((await self.upload([{'name': 'Guide'}]))['success'])
        self.items.update_one.assert_not_awaited()

    async def test_feature_with_same_name_belongs_to_its_class_and_level(self):
        batch = rule_systems.ContentUpload(
            system_id='system', content_type='features',
            data=[{'name': 'Track', 'class_id': 'guide', 'level': 3}],
        )
        result = await rule_systems.bulk_upload_content('system', batch, 'Owner')
        self.assertEqual(result['created'], 1)
        self.assertEqual(self.items.find_one.await_args.args[0], {
            'name': 'Track', 'system_id': 'system', 'class_id': 'guide', 'level': 3,
        })

    async def test_bom_and_numeric_identifiers_round_trip_in_csv(self):
        file = SimpleNamespace(filename='library.csv', read=AsyncMock(
            return_value=b'\xef\xbb\xbfname,id,hit_die\nGuide,001,10\n'))
        response = await rule_systems.upload_content_file('system', 'classes', file, username='Owner')
        self.assertTrue(response['success'])
        doc = self.items.insert_one.await_args.args[0]
        self.assertEqual((doc['name'], doc['id'], doc['hit_die']), ('Guide', '001', 10))

    async def test_bad_file_structure_is_rejected_before_any_write(self):
        for filename, content in [
            ('library.json', b'{'), ('library.json', b'[7]'), ('empty.json', b'[]'),
            ('library.csv', b'name,name\nOne,Two'), ('library.csv', b'name,id\nOne'),
            ('library.csv', b'name,hit_die\nOne,2,3'), ('library.csv', b'\xff'),
        ]:
            file = SimpleNamespace(filename=filename, read=AsyncMock(return_value=content))
            with self.assertRaises(HTTPException) as bad:
                await rule_systems.upload_content_file('system', 'classes', file, username='Owner')
            self.assertEqual(bad.exception.status_code, 400)
        self.items.insert_one.assert_not_awaited()


if __name__ == '__main__':
    unittest.main()
