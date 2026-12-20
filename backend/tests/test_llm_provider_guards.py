"""Cost and hang guards on app AI calls.

Every LLM call gets a timeout and a completion-token ceiling unless the call
site chose its own, oversized inputs are refused before they are sent, and
user-supplied prompt fields are length-capped at validation time.
"""
import asyncio
import os
import sys
import types
from pathlib import Path

os.environ.setdefault('MONGO_URL', 'mongodb://localhost:27017')
os.environ.setdefault('DB_NAME', 'rook_test')
os.environ.setdefault('JWT_SECRET_KEY', 'test-secret')
os.environ.setdefault('APP_URL', 'http://localhost:3000')
os.environ.setdefault('CORS_ORIGINS', 'http://localhost:3000')

import pytest
from pydantic import ValidationError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from models import AIGenerationRequest, RookChatRequest, UnseenServantRequest
from utils import auth
from utils.llm_provider import LlmChat


class _FakeLitellm(types.ModuleType):
    def __init__(self):
        super().__init__('litellm')
        self.drop_params = False
        self.calls = []

    async def acompletion(self, **kwargs):
        self.calls.append(kwargs)
        message = types.SimpleNamespace(content='ok')
        choice = types.SimpleNamespace(message=message)
        return types.SimpleNamespace(choices=[choice])


@pytest.fixture
def fake_litellm(monkeypatch):
    async def permitted():
        pass

    monkeypatch.setattr(auth, 'require_ai_consent', permitted)
    fake = _FakeLitellm()
    monkeypatch.setitem(sys.modules, 'litellm', fake)
    return fake


def test_defaults_add_timeout_and_token_ceiling(fake_litellm):
    chat = LlmChat(api_key='k', system_message='sys')
    asyncio.run(chat.send_message('hello'))
    call = fake_litellm.calls[0]
    assert call['timeout'] == 60.0
    assert call['max_tokens'] == 4000


def test_call_site_limits_are_kept(fake_litellm):
    chat = LlmChat(api_key='k')
    asyncio.run(chat.send_message('hello', max_tokens=1500, timeout=10))
    call = fake_litellm.calls[0]
    assert call['max_tokens'] == 1500
    assert call['timeout'] == 10


def test_oversized_input_is_refused_before_sending(fake_litellm, monkeypatch):
    monkeypatch.setenv('AI_MAX_INPUT_CHARS', '100')
    chat = LlmChat(api_key='k')
    with pytest.raises(RuntimeError, match='too large'):
        asyncio.run(chat.send_message('x' * 500))
    assert fake_litellm.calls == []


@pytest.mark.parametrize('model,field,extra', [
    (AIGenerationRequest, 'prompt', {'generation_type': 'npc'}),
    (UnseenServantRequest, 'prompt', {'entity_type': 'npc', 'campaign_id': 'c1'}),
    (RookChatRequest, 'message', {}),
])
def test_user_prompt_fields_are_length_capped(model, field, extra):
    model.model_validate({field: 'short prompt', **extra})
    with pytest.raises(ValidationError):
        model.model_validate({field: 'x' * 8001, **extra})
