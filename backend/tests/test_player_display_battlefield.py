"""The player display receives the battlefield it needs and nothing more."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

from utils.player_display_payload import sanitize_player_display_payload  # noqa: E402


def combat(**overrides):
    payload = {
        'title': 'Crypt door',
        'map_url': '',
        'terrain_type': 'grass',
        'grid_cols': 30,
        'grid_rows': 20,
        'feet_per_square': 5,
        'party': [{'id': 'p1', 'name': 'Rina', 'x': 25.0, 'y': 52.5, 'gm_notes': 'secret'}],
        'tokens': [
            {'id': 'e1', 'name': 'Skeleton', 'type': 'enemy', 'x': 61.67, 'y': 47.5},
            {'id': 'e2', 'name': 'Lurker', 'type': 'enemy', 'x': 10, 'y': 10, 'hidden': True},
        ],
    }
    payload.update(overrides)
    return payload


def test_generic_terrain_grid_and_positions_reach_the_display():
    safe = sanitize_player_display_payload('combat', combat())
    assert safe['terrain_type'] == 'grass'
    assert (safe['grid_cols'], safe['grid_rows'], safe['feet_per_square']) == (30, 20, 5)
    assert safe['party'] == [{'id': 'p1', 'name': 'Rina', 'x': 25.0, 'y': 52.5}]
    assert [token['id'] for token in safe['tokens']] == ['e1']
    assert (safe['tokens'][0]['x'], safe['tokens'][0]['y']) == (61.67, 47.5)


def test_terrain_must_be_a_known_public_texture():
    for value in ('https://example.com/map.png', 'javascript:alert(1)', 'GM secret lair', 42):
        safe = sanitize_player_display_payload('combat', combat(terrain_type=value))
        assert 'terrain_type' not in safe
    assert sanitize_player_display_payload('combat', combat(terrain_type=' Lava '))['terrain_type'] == 'lava'


def test_terrain_is_not_accepted_outside_combat():
    safe = sanitize_player_display_payload('image', {'image_url': 'x.png', 'terrain_type': 'grass'})
    assert 'terrain_type' not in safe


def test_a_painted_map_sends_only_floor_names():
    painted = [
        ['grass', 'Water', {'secret': 'trap'}, 'https://example.com/x.png'],
        ['void', 'lava', None, 'empty'],
        'not a row',
    ]
    safe = sanitize_player_display_payload('combat', combat(terrain_grid=painted))
    assert safe['terrain_grid'] == [
        ['grass', 'water', 'empty', 'empty'],
        ['void', 'lava', 'empty', 'empty'],
    ]


def test_a_painted_map_is_bounded_and_combat_only():
    huge = [['stone'] * 150 for _ in range(150)]
    safe = sanitize_player_display_payload('combat', combat(terrain_grid=huge))
    assert len(safe['terrain_grid']) == 100
    assert all(len(row) == 100 for row in safe['terrain_grid'])
    assert 'terrain_grid' not in sanitize_player_display_payload('combat', combat(terrain_grid=[[], 'x']))
    assert 'terrain_grid' not in sanitize_player_display_payload('image', {'terrain_grid': [['grass']]})


def test_private_combat_descriptions_and_withheld_turns_stay_off_player_screens():
    original = combat(active_id='e2', current_turn_id='e2')
    original['tokens'][0].update(role='Secret affiliation', subtitle='Secret role', creature_type='Secret type')
    public = sanitize_player_display_payload('combat', original)
    assert public['active_id'] == ''
    assert public['current_turn_id'] == ''
    assert 'Secret' not in str(public)
    assert original['tokens'][0]['role'] == 'Secret affiliation'
    assert sanitize_player_display_payload('combat', combat(active_id='player-p1'))['active_id'] == 'player-p1'
    assert sanitize_player_display_payload('combat', combat(active_id='e1'))['active_id'] == 'e1'


def test_combat_turn_aliases_only_reference_visible_party_members():
    original = combat(party=[
        {'character_id': 'p2', 'name': 'Moss'},
        {'id': 'p3', 'gm_only': True},
        {'id': 'p4', 'player_visible': False},
    ], activeCombatantId='player-p3', turn_id='p4', active_id='player-p2')
    public = sanitize_player_display_payload('combat', original)
    assert public['party'] == [{'character_id': 'p2', 'name': 'Moss'}]
    assert public['activeCombatantId'] == public['turn_id'] == ''
    assert public['active_id'] == 'player-p2'


def test_malformed_combat_rosters_are_empty_and_withhold_the_turn():
    public = sanitize_player_display_payload('combat', {'tokens': None, 'party': 'broken', 'active_id': 'p1'})
    assert public == {'tokens': [], 'party': [], 'active_id': ''}


def test_legacy_inline_uploads_cannot_republish_private_notes_or_filenames():
    from utils.player_display_payload import public_display_state

    payload = {'title': 'secret.png', 'image_url': 'data:image/png;base64,AA==',
               'caption': 'Secret plans', 'display_target': 'standing-tv'}
    for marker in (None, 'true', 1, False):
        saved = {'mode': 'image', 'payload': dict(payload, public_image_text=marker)}
        visible = public_display_state(saved)['payload']
        assert 'caption' not in visible and 'title' not in visible
        assert visible['image_url'] == payload['image_url']
    assert payload['caption'] == 'Secret plans'
    approved = dict(payload, title='Docks', caption='High tide', public_image_text=True)
    assert sanitize_player_display_payload('image', approved) == approved
    for scene in (dict(payload, party=[]), dict(payload, image_url='/docks.png')):
        assert sanitize_player_display_payload('image', scene) == scene
