"""Keep Rook permission tied to one sign-in up to the provider boundary."""
import asyncio
import inspect
import os
from pathlib import Path
import secrets
import sys
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault('MONGO_URL', 'mongodb://127.0.0.1:27017')
os.environ.setdefault('DB_NAME', 'test_rook_dispatch')
os.environ.setdefault('JWT_SECRET_KEY', secrets.token_hex(32))
os.environ.setdefault('APP_URL', 'http://localhost')
os.environ.setdefault('CORS_ORIGINS', 'http://localhost')

from fastapi import HTTPException
from routes import (
    ai, character_import, character_templates, homebrew, notes, npcs,
    rook_chat, rook_form_fill, rook_generate, rook_studio,
)
from utils import auth
from utils.llm_provider import LlmChat

pytestmark = pytest.mark.isolated


def test_routes_that_reach_a_provider_keep_the_verified_identity():
    routes = [
        ai.ai_generate_with_rules, ai.generate_ai_content, ai.process_note_with_ai,
        ai.generate_session_outline, ai.generate_session_checklist, ai.generate_session_replay,
        character_import.extract_character_sheet, character_templates.ai_match_template,
        homebrew.parse_docx, homebrew.parse_text, homebrew.complete_draft,
        notes.generate_and_sync_session_recap, npcs.generate_npc_with_stats,
        rook_chat.rook_chat, rook_form_fill.rook_form_fill, rook_generate.rook_generate,
        rook_studio.create_rook_draft,
    ]
    for route in routes:
        assert inspect.signature(route).parameters['username'].default.dependency is auth.get_rook_user


@pytest.fixture
def accounts(monkeypatch):
    choices = {'first': True, 'other': False}

    async def find_one(query, projection):
        await asyncio.sleep(0)
        name = query['username']
        if query.get('_id') != name or query.get('token_version') != {'$eq': 1} or name not in choices:
            return None
        return {'rook_ai_consent': {'granted': choices[name], 'policy_version': auth.AI_CONSENT_POLICY_VERSION}}

    db = SimpleNamespace(users=SimpleNamespace(find_one=find_one), ai_usage=SimpleNamespace(insert_one=AsyncMock()))
    monkeypatch.setattr(auth, 'db', db)
    monkeypatch.setattr(auth, 'AI_MONTHLY_LIMIT', 0)
    return choices


def account(name):
    return auth.SessionAccount(name, name, None, True, name, 1)


async def _expect_rejected(status, operation):
    with pytest.raises(HTTPException) as error:
        await operation
    assert error.value.status_code == status


def test_concurrent_sign_ins_do_not_share_permission_or_retain_it_afterwards(accounts):
    async def check(name):
        async for username in auth.get_rook_user(account(name)):
            if name == 'first':
                assert await auth.check_ai_access(username)
                await _expect_rejected(401, auth.check_ai_access('other'))
                await auth.require_ai_consent()
            else:
                await _expect_rejected(403, auth.check_ai_access(username))
                await _expect_rejected(403, auth.require_ai_consent())
        await _expect_rejected(401, auth.require_ai_consent())

    async def run():
        await asyncio.gather(check('first'), check('other'))

    asyncio.run(run())


@pytest.mark.parametrize('route', ['chat', 'file'])
@pytest.mark.parametrize('change, status', [('withdraw', 403), ('removed', 401), ('unchanged', 200)])
def test_recheck_after_input_preparation(accounts, monkeypatch, route, change, status):
    module = rook_chat if route == 'chat' else character_import
    provider = AsyncMock(return_value=SimpleNamespace(
        choices=[SimpleNamespace(message=SimpleNamespace(content='Done'))], output_text='{}',
    ))

    async def admitted_then_changed(*args):
        assert await auth.check_ai_access(*args)
        if change == 'withdraw':
            accounts['first'] = False
        elif change == 'removed':
            accounts.pop('first')
        return True

    monkeypatch.setattr(module, 'check_ai_access', admitted_then_changed)
    monkeypatch.setattr(module, 'get_llm_api_key', lambda *_: 'test-only')
    monkeypatch.setitem(sys.modules, 'litellm', SimpleNamespace(acompletion=provider))
    monkeypatch.setattr(character_import, 'AsyncOpenAI', lambda **_: SimpleNamespace(
        responses=SimpleNamespace(create=provider),
    ))

    async def run():
        async for name in auth.get_rook_user(account('first')):
            if route == 'chat':
                operation = module.rook_chat(module.RookChatRequest(message='Example'), name)
            else:
                upload = SimpleNamespace(filename='sample.pdf', content_type='application/pdf',
                                         read=AsyncMock(return_value=b'%PDF-1.7\nexample'))
                operation = module.extract_character_sheet(upload, name)
            if status == 200:
                await operation
            else:
                await _expect_rejected(status, operation)
        # No code outside an authenticated Rook request may send input.
        await _expect_rejected(401, LlmChat().send_message('test'))

    asyncio.run(run())
    assert provider.await_count == int(status == 200)
    assert auth.db.ai_usage.insert_one.await_count == int(status == 200)
