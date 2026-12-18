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
