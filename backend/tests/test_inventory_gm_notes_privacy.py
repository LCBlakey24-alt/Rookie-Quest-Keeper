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
    path = BACKEND_ROOT / 'routes' / 'inventory.py'
    spec = importlib.util.spec_from_file_location('focused_inventory_notes_test_module', path)
    module = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(module)
    return module


inventory = load_module()

STORED = [{'id': 'item-1', 'campaign_id': 'campaign-a', 'name': 'Moonblade', 'notes': 'Cursed; the Duke wants it back'}]


class Cursor:
    def __init__(self, projection):
        self.projection = projection

    def sort(self, *_args):
        return self

    async def to_list(self, _limit):
        hidden = {key for key, value in self.projection.items() if value == 0}
        return [{key: value for key, value in item.items() if key not in hidden} for item in STORED]


def run_as(monkeypatch, username):
    projections = []

    class Inventory:
        def find(self, query, projection):
            assert query == {'campaign_id': 'campaign-a'}
            projections.append(projection)
            return Cursor(projection)

    async def membership(campaign_id, user):
        assert (campaign_id, user) == ('campaign-a', username)
        return {'id': campaign_id, 'dm_user_id': 'gm-a'}

    monkeypatch.setattr(inventory, 'db', SimpleNamespace(inventory=Inventory()))
    monkeypatch.setattr(inventory, 'verify_campaign_membership', membership)
    items = asyncio.run(inventory.get_inventory('campaign-a', current_user=username))
    return items, projections


def test_player_does_not_receive_gm_notes(monkeypatch):
    items, projections = run_as(monkeypatch, 'player-a')

    assert projections == [{'_id': 0, 'notes': 0}]
    assert items == [{'id': 'item-1', 'campaign_id': 'campaign-a', 'name': 'Moonblade'}]


def test_gm_still_receives_gm_notes(monkeypatch):
    items, projections = run_as(monkeypatch, 'gm-a')

    assert projections == [{'_id': 0}]
    assert items[0]['notes'] == 'Cursed; the Duke wants it back'
