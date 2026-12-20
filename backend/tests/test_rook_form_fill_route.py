import asyncio
import importlib.util
import os
import sys
from pathlib import Path
from types import SimpleNamespace

os.environ.setdefault('MONGO_URL', 'mongodb://localhost:27017')
os.environ.setdefault('DB_NAME', 'test')
os.environ.setdefault('JWT_SECRET_KEY', 'test')
os.environ.setdefault('APP_URL', 'http://localhost:3000')
os.environ.setdefault('CORS_ORIGINS', 'http://localhost:3000')

BACKEND_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_ROOT))


def load_module():
    path = BACKEND_ROOT / 'routes' / 'rook_form_fill.py'
    spec = importlib.util.spec_from_file_location('focused_rook_form_fill_test_module', path)
    module = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(module)
    return module


rook_form_fill_module = load_module()
from models import RookFormField, RookFormFillRequest


def make_request(**overrides):
    data = {
        'section': 'NPC basics',
        'prompt': 'Draft a memorable innkeeper.',
        'fields': [
            RookFormField(name='name', label='Name'),
            RookFormField(name='role', label='Role', choices=['Innkeeper', 'Guard']),
        ],
        'current_values': {},
        'campaign_id': '',
    }
    data.update(overrides)
    return RookFormFillRequest(**data)


def test_extract_json_object_accepts_plain_and_fenced_json():
    assert rook_form_fill_module.extract_json_object('{"suggestions":{"name":"Mara"}}')['suggestions']['name'] == 'Mara'
    fenced = '```json\n{"summary":"Draft","suggestions":{"name":"Mara"}}\n```'
    assert rook_form_fill_module.extract_json_object(fenced)['summary'] == 'Draft'


def test_sanitizer_rejects_unknown_fields_and_invalid_choices():
    request = make_request()
    result = rook_form_fill_module.sanitize_form_fill_suggestions(request, {
        'name': 'Mara Vell',
        'role': 'Archmage',
        'secret_admin_field': 'Nope',
    })
    assert result == {'name': 'Mara Vell'}


def test_sanitizer_maps_equivalent_string_choices_back_to_declared_type():
    request = RookFormFillRequest(
        section='Numbers',
        prompt='Pick a tier',
        fields=[RookFormField(name='tier', choices=[1, 2, 3])],
    )
    result = rook_form_fill_module.sanitize_form_fill_suggestions(request, {'tier': '2'})
    assert result == {'tier': 2}


def test_player_facing_form_fill_brain_contains_spoiler_safety(monkeypatch):
    monkeypatch.setattr(rook_form_fill_module, '_source_boundary_fragment', lambda: 'SOURCE BOUNDARY')
    message = rook_form_fill_module.build_form_fill_system_message(
        field_names=['name'],
        campaign_context='{"name":"Public Campaign"}',
        edition_context='2024 RULES',
        player_facing=True,
    )
    assert 'PLAYER-FACING SAFETY' in message
    assert 'JSON OUTPUT RULES' in message
    assert 'PUBLIC PLAYER CAMPAIGN CONTEXT' in message
    assert 'SAVED GM CAMPAIGN CONTEXT' not in message
    assert 'Never claim anything was saved' in message


def test_remove_legacy_form_fill_only_removes_target_route():
    class FakeRoute:
        def __init__(self, path, methods):
            self.path = path
            self.methods = set(methods)

    router = SimpleNamespace(routes=[
        FakeRoute('/rook/form-fill', {'POST'}),
        FakeRoute('/rook/chat', {'POST'}),
        FakeRoute('/rook/form-fill', {'GET'}),
    ])
    removed = rook_form_fill_module.remove_legacy_rook_form_fill_route(router)
    assert removed == 1
    assert [(item.path, item.methods) for item in router.routes] == [
        ('/rook/chat', {'POST'}),
        ('/rook/form-fill', {'GET'}),
    ]


def test_focused_router_registers_form_fill_once():
    matches = [
        route for route in rook_form_fill_module.router.routes
        if getattr(route, 'path', '') == '/rook/form-fill' and 'POST' in getattr(route, 'methods', set())
    ]
    assert len(matches) == 1
    assert matches[0].endpoint.__name__ == 'rook_form_fill'


def test_linked_player_form_fill_never_receives_private_gm_context(monkeypatch):
    captured = {}
    campaign = {
        'id': 'campaign-1',
        'name': 'Public Campaign',
        'description': 'Known premise',
        'system': '5e 2024 Compatible',
        'rules_edition': '2024',
        'dm_user_id': 'actual-gm',
        'secret_plan': 'THE INNKEEPER IS THE VILLAIN',
    }

    class FakeChat:
        def __init__(self, *, api_key, session_id, system_message):
            captured['system_message'] = system_message

        def with_model(self, provider, model):
            captured['model'] = (provider, model)
            return self

        async def send_message(self, message):
            return '{"summary":"Draft","suggestions":{"name":"Mara Vell","role":"Innkeeper"}}'

    async def allowed(*args, **kwargs):
        return True

    async def membership(*args, **kwargs):
        return campaign

    async def no_private_context(*args, **kwargs):
        raise AssertionError('linked player form-fill must not call get_campaign_context')

    monkeypatch.setattr(rook_form_fill_module, 'check_ai_access', allowed)
    monkeypatch.setattr(rook_form_fill_module, 'verify_campaign_membership', membership)
    monkeypatch.setattr(rook_form_fill_module, 'record_ai_usage', allowed)
    monkeypatch.setattr(rook_form_fill_module, 'get_campaign_context', no_private_context)
    monkeypatch.setattr(rook_form_fill_module, 'get_llm_api_key', lambda provider: 'test-key')
    monkeypatch.setattr(rook_form_fill_module, '_source_boundary_fragment', lambda: 'SOURCE BOUNDARY')
    monkeypatch.setattr(rook_form_fill_module, '_edition_prompt_fragment', lambda value: '2024 RULES')
    monkeypatch.setattr(rook_form_fill_module, 'LlmChat', FakeChat)

    request = make_request(campaign_id='campaign-1')
    result = asyncio.run(rook_form_fill_module.rook_form_fill(request, username='player-user'))

    message = captured['system_message']
    assert result.suggestions == {'name': 'Mara Vell', 'role': 'Innkeeper'}
    assert 'PLAYER-FACING SAFETY' in message
    assert 'PUBLIC PLAYER CAMPAIGN CONTEXT' in message
    assert 'Public Campaign' in message
    assert 'Known premise' in message
    assert 'secret_plan' not in message
    assert 'THE INNKEEPER IS THE VILLAIN' not in message


def test_gm_form_fill_keeps_rich_context_and_edition_guidance(monkeypatch):
    captured = {}
    campaign = {
        'id': 'campaign-1',
        'name': 'GM Campaign',
        'rules_edition': '2014',
        'dm_user_id': 'gm-user',
    }

    class FakeChat:
        def __init__(self, *, api_key, session_id, system_message):
            captured['system_message'] = system_message

        def with_model(self, provider, model):
            return self

        async def send_message(self, message):
            return 'not-json-at-all'

    async def allowed(*args, **kwargs):
        return True

    async def membership(*args, **kwargs):
        return campaign

    async def private_context(campaign_id):
        return 'RECENT SESSION NOTES: private GM hook'

    monkeypatch.setattr(rook_form_fill_module, 'check_ai_access', allowed)
    monkeypatch.setattr(rook_form_fill_module, 'verify_campaign_membership', membership)
    monkeypatch.setattr(rook_form_fill_module, 'record_ai_usage', allowed)
    monkeypatch.setattr(rook_form_fill_module, 'get_campaign_context', private_context)
    monkeypatch.setattr(rook_form_fill_module, 'get_llm_api_key', lambda provider: 'test-key')
    monkeypatch.setattr(rook_form_fill_module, '_source_boundary_fragment', lambda: 'SOURCE BOUNDARY')
    monkeypatch.setattr(rook_form_fill_module, '_edition_prompt_fragment', lambda value: '2014 RULES')
    monkeypatch.setattr(rook_form_fill_module, 'LlmChat', FakeChat)

    request = make_request(campaign_id='campaign-1')
    result = asyncio.run(rook_form_fill_module.rook_form_fill(request, username='gm-user'))

    message = captured['system_message']
    assert result.suggestions == {}
    assert result.summary == 'Rook drafted importable field suggestions.'
    assert 'SAVED GM CAMPAIGN CONTEXT' in message
    assert 'private GM hook' in message
    assert '2014 RULES' in message


def test_fill_empty_never_suggests_over_text_the_gm_typed():
    request = make_request(
        only_empty=True,
        current_values={'name': 'Mara Vell', 'role': ''},
    )
    result = rook_form_fill_module.sanitize_form_fill_suggestions(request, {
        'name': 'Somebody Else',
        'role': 'Innkeeper',
    })
    assert result == {'role': 'Innkeeper'}


def test_without_fill_empty_existing_behaviour_is_unchanged():
    request = make_request(current_values={'name': 'Mara Vell'})
    result = rook_form_fill_module.sanitize_form_fill_suggestions(request, {'name': 'Mara Rewritten'})
    assert result == {'name': 'Mara Rewritten'}


def test_blank_values_cover_whitespace_and_empty_lists():
    blank = rook_form_fill_module.is_blank_value
    assert blank(None) and blank('') and blank('   ') and blank([]) and blank({})
    assert not blank('x') and not blank(0) and not blank(False) and not blank(['a'])


def _patch_route(monkeypatch, captured, reply):
    class FakeChat:
        def __init__(self, *, api_key, session_id, system_message):
            captured['system_message'] = system_message

        def with_model(self, provider, model):
            return self

        async def send_message(self, message):
            captured['user_prompt'] = message.text
            return reply

    async def allowed(*args, **kwargs):
        captured['usage'] = captured.get('usage', 0) + 1
        return True

    monkeypatch.setattr(rook_form_fill_module, 'check_ai_access', allowed)
    monkeypatch.setattr(rook_form_fill_module, 'record_ai_usage', allowed)
    monkeypatch.setattr(rook_form_fill_module, 'get_llm_api_key', lambda provider: 'test-key')
    monkeypatch.setattr(rook_form_fill_module, '_source_boundary_fragment', lambda: 'SOURCE BOUNDARY')
    monkeypatch.setattr(rook_form_fill_module, 'LlmChat', FakeChat)


def test_fill_empty_route_offers_rook_only_the_blank_fields(monkeypatch):
    captured = {}
    _patch_route(monkeypatch, captured, '{"suggestions":{"name":"Replaced","role":"Guard"}}')
    request = make_request(only_empty=True, current_values={'name': 'Mara Vell'})
    result = asyncio.run(rook_form_fill_module.rook_form_fill(request, username='gm-user'))
    assert result.suggestions == {'role': 'Guard'}
    assert "allowed field list: ['role']" in captured['system_message']
    assert 'FILL-THE-BLANKS MODE' in captured['system_message']
    # The filled value is still sent as context so the draft stays consistent.
    assert 'Mara Vell' in captured['user_prompt']


def test_fill_empty_with_every_box_filled_stops_before_calling_rook(monkeypatch):
    import pytest
    from fastapi import HTTPException

    captured = {}
    _patch_route(monkeypatch, captured, '{}')
    request = make_request(only_empty=True, current_values={'name': 'Mara Vell', 'role': 'Guard'})
    with pytest.raises(HTTPException) as error:
        asyncio.run(rook_form_fill_module.rook_form_fill(request, username='gm-user'))
    assert error.value.status_code == 400
    assert 'already filled' in error.value.detail
    assert 'system_message' not in captured
    # Only the access check ran; nothing was charged to the monthly allowance.
    assert captured.get('usage') == 1

def test_an_older_editor_cannot_pass_uploads_or_sharing_state_to_form_drafting(monkeypatch):
    captured = {}
    _patch_route(monkeypatch, captured, '{"suggestions":{"content":"Letter"}}')
    request = make_request(
        section='gm_handout',
        fields=[RookFormField(name='content')],
        only_empty=True,
        current_values={'title': 'Town charter', 'category': 'letter', 'content': '',
                        'attachment_url': 'data:application/pdf;base64,dGVzdA==',
                        'image_url': 'data:image/png;base64,dGVzdA==',
                        'attachment_type': 'application/pdf', 'attachment_name': 'local.pdf',
                        'allow_player_sharing': True, 'shared_with': ['outside']},
    )
    result = asyncio.run(rook_form_fill_module.rook_form_fill(request, username='fixture-gm'))
    assert result.suggestions == {'content': 'Letter'}
    assert 'Town charter' in captured['user_prompt']
    for unexpected in ('dGVzdA==', 'attachment_', 'image_url', 'local.pdf', 'allow_player_sharing', 'outside'):
        assert unexpected not in captured['user_prompt']


def test_context_keeps_declared_text_and_stats_and_drops_nested_records_and_inline_files(monkeypatch):
    captured = {}
    _patch_route(monkeypatch, captured, '{"suggestions":{"role":"Guard"}}')
    request = make_request(
        section='gm_npc', only_empty=True,
        fields=[RookFormField(name='role')],
        current_values={'name': 'Morgan', 'ac': 12, 'hp': 0, 'role': '',
                        'portrait': 'private-filename', 'notes': {'nested': 'private-metadata'},
                        'appearance': ' data:image/png;base64,dGVzdA==', 'description': 'Knows the bridge',
                        'other': 'private-unknown'},
    )
    asyncio.run(rook_form_fill_module.rook_form_fill(request, username='fixture-gm'))
    prompt = captured['user_prompt']
    assert 'Morgan' in prompt and 'Knows the bridge' in prompt and '"ac": 12' in prompt and '"hp": 0' in prompt
    assert 'private-' not in prompt and 'dGVzdA==' not in prompt


def test_unknown_sections_do_not_forward_fields_beyond_the_requested_text(monkeypatch):
    captured = {}
    _patch_route(monkeypatch, captured, '{"suggestions":{"role":"Guard"}}')
    request = make_request(current_values={'name': 'Morgan', 'unrelated': 'omitted-value'})
    asyncio.run(rook_form_fill_module.rook_form_fill(request, username='fixture-gm'))
    assert 'Morgan' in captured['user_prompt']
    assert 'omitted-value' not in captured['user_prompt']
