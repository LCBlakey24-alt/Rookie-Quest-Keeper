"""Synthetic campaigns and a local prompt recorder. No DB or provider required."""
import os
import secrets
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault('MONGO_URL', 'mongodb://127.0.0.1:27017')
os.environ.setdefault('DB_NAME', 'test_session_prompts')
os.environ.setdefault('JWT_SECRET_KEY', secrets.token_hex(32))
os.environ.setdefault('APP_URL', 'http://localhost')
os.environ.setdefault('CORS_ORIGINS', 'http://localhost')

from fastapi import HTTPException
from models import AIGenerationRequest
from routes import ai, notes

pytestmark = pytest.mark.isolated


class Rows(list):
    def sort(self, *_):
        return self

    def limit(self, count):
        return Rows(self[:count])

    async def to_list(self, count):
        return self[:count]

    async def __aiter__(self):
        for item in self:
            yield item


def collection(*rows):
    def find(query, projection):
        def matches(row):
            for key, value in query.items():
                if isinstance(value, dict) and '$in' in value:
                    if row.get(key) not in value['$in']:
                        return False
                elif isinstance(value, dict) and '$nin' in value:
                    if row.get(key) in value['$nin']:
                        return False
                elif row.get(key) != value:
                    return False
            return True

        fields = {k for k, v in projection.items() if v}
        return Rows({k: v for k, v in row.items() if not fields or k in fields} for row in rows if matches(row))

    async def insert(row):
        row['_id'] = 'generated'

    return SimpleNamespace(find=Mock(side_effect=find), insert_one=AsyncMock(side_effect=insert))


class SessionPromptTests(unittest.IsolatedAsyncioTestCase):
    def stub(self, module, name, value):
        replacement = patch.object(module, name, value)
        self.addCleanup(replacement.stop)
        return replacement.start()

    def setUp(self):
        campaign = {'id': 'first', 'name': 'Harbour', 'dm_user_id': 'gm', 'rules_edition': '2014',
                    'world_setting_notes': 'fixture hidden lore'}
        self.db = SimpleNamespace(
            campaigns=collection(campaign),
            ingame_notes=collection({'campaign_id': 'first', 'content': 'test prep'}),
            player_journal=collection({'campaign_id': 'first', 'content': 'personal journal'}),
            npcs=collection(), locations=collection(),
            campaign_custom_rules=collection({'campaign_id': 'first', 'content': 'fixture private rule'}),
            session_outlines=collection(), session_replays=collection(),
            player_characters=collection(
                {'id': 'ready', 'name': 'Current', 'user_id': 'pat', 'campaign_id': 'first'},
                {'id': 'stale', 'name': 'Removed', 'user_id': 'old', 'campaign_id': 'first'},
                {'id': 'next', 'name': 'Pending', 'user_id': 'next', 'campaign_id': 'first',
                 'campaign_join_status': 'pending'}),
            campaign_members=collection({'campaign_id': 'first', 'status': 'removed', 'user_id': 'old'}),
            session_recaps=collection(
                {'id': 'mine', 'campaign_id': 'first', 'user_id': 'pat', 'content': 'delivered',
                 'internal': 'private'},
                {'id': 'other', 'campaign_id': 'first', 'user_id': 'other', 'content': 'another recipient'},
                {'id': 'old', 'campaign_id': 'first', 'user_id': 'old', 'content': 'removed'},
                {'id': 'elsewhere', 'campaign_id': 'second', 'user_id': 'pat', 'content': 'second'}),
        )
        self.db.campaigns.find_one = AsyncMock(return_value=campaign)
        self.membership = self.stub(ai, 'verify_campaign_membership', AsyncMock(return_value=campaign))
        self.context = self.stub(ai, 'get_campaign_context', AsyncMock(return_value='fixture private NPC'))
        self.chat = Mock()
        self.chat.with_model.return_value = self.chat
        self.chat.send_message = AsyncMock(return_value='review this draft')
        self.provider = Mock(return_value=self.chat)
        for module in (ai, notes):
            self.stub(module, 'db', self.db)
            self.stub(module, 'verify_campaign_ownership', AsyncMock())
            self.stub(module, 'check_ai_access', AsyncMock(return_value=True))
            self.stub(module, 'record_ai_usage', AsyncMock())
            self.stub(module, 'get_llm_api_key', Mock(return_value='fixture'))
            self.stub(module, 'LlmChat', self.provider)
        self.request = AIGenerationRequest(prompt='test', campaign_id='first', generation_type='plot')

    async def test_member_generation_uses_edition_without_reading_prep(self):
        await ai.generate_ai_content(self.request, 'pat')
        self.membership.assert_awaited_once_with('first', 'pat')
        self.context.assert_not_awaited()
        self.db.campaign_custom_rules.find.assert_not_called()
        self.db.campaigns.find_one.assert_not_awaited()
        system = self.provider.call_args.kwargs['system_message']
        self.assertIn('2014', system)
        self.assertNotIn('fixture', system)

    async def test_gm_keeps_authorised_campaign_context(self):
        await ai.generate_ai_content(self.request, 'gm')
        self.context.assert_awaited_once_with('first')
        system = self.provider.call_args.kwargs['system_message']
        for marker in ('fixture hidden lore', 'fixture private NPC', 'fixture private rule'):
            self.assertIn(marker, system)

    async def test_generic_generation_needs_no_campaign(self):
        self.request.campaign_id = None
        await ai.generate_ai_content(self.request, 'pat')
        self.membership.assert_not_awaited()
        self.context.assert_not_awaited()
        self.chat.send_message.assert_awaited_once()

    async def test_membership_refusal_stops_before_generation(self):
        self.membership.side_effect = HTTPException(status_code=403)
        with self.assertRaises(HTTPException):
            await ai.generate_ai_content(self.request, 'old')
        self.provider.assert_not_called()

    async def test_planning_skips_personal_journals_and_inactive_characters(self):
        for action in (ai.generate_session_outline, ai.generate_session_replay):
            await action('first', {}, 'gm')
            prompt = self.chat.send_message.call_args.args[0].text
            self.assertIn('test prep', prompt)
            self.assertNotIn('personal journal', prompt)
        self.db.player_journal.find.assert_not_called()
        self.assertIn('Current', prompt)
        self.assertNotIn('Removed', prompt)
        self.assertNotIn('Pending', prompt)

    async def test_draft_requires_deliberate_sharing(self):
        reply = await notes.generate_and_sync_session_recap('first', 'gm')
        self.assertEqual(reply['recap'], 'review this draft')
        self.assertEqual(reply['players_synced'], 0)
        self.db.session_recaps.insert_one.assert_not_awaited()
        self.db.player_characters.find.assert_not_called()
        notes.record_ai_usage.assert_awaited_once_with('gm')

    async def test_empty_draft_is_not_a_success(self):
        self.chat.send_message.return_value = '   '
        with self.assertRaises(HTTPException) as error:
            await notes.generate_and_sync_session_recap('first', 'gm')
        self.assertEqual(error.exception.status_code, 502)
        self.db.session_recaps.insert_one.assert_not_awaited()

    async def test_recap_list_is_for_the_gm(self):
        ai.verify_campaign_ownership.side_effect = HTTPException(status_code=404)
        with self.assertRaises(HTTPException):
            await ai.get_session_recaps('first', 'pat')
        self.db.session_recaps.find.assert_not_called()

    async def test_only_current_recipient_can_read_existing_copies(self):
        self.assertEqual(await notes.get_player_session_recaps('old'), [])
        self.assertEqual(await notes.get_player_session_recaps('next'), [])
        mine = await notes.get_player_session_recaps('pat')
        self.assertEqual([r['id'] for r in mine], ['mine'])
        self.assertNotIn('internal', mine[0])
        self.assertEqual(mine[0]['content'], 'delivered')

    async def test_deleted_campaign_with_stale_membership_cannot_supply_a_recap(self):
        self.db.campaigns = collection()
        self.assertEqual(await notes.get_player_session_recaps('pat'), [])
        self.db.session_recaps.find.assert_not_called()

    async def test_missing_permission_read_is_a_failure(self):
        self.db.campaign_members.find.side_effect = RuntimeError('offline')
        with self.assertRaises(RuntimeError):
            await notes.get_player_session_recaps('pat')
