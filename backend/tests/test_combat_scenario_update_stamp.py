"""Saving an encounter records when it was edited, without touching other fields."""
import asyncio
import importlib.util
import os
import sys
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace

for key, value in {
    'MONGO_URL': 'mongodb://localhost:27017', 'DB_NAME': 'test', 'JWT_SECRET_KEY': 'test',
    'APP_URL': 'http://localhost:3000', 'CORS_ORIGINS': 'http://localhost:3000',
}.items():
    os.environ.setdefault(key, value)

BACKEND_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_ROOT))

spec = importlib.util.spec_from_file_location('combat_update_stamp_test_module', BACKEND_ROOT / 'routes' / 'combat.py')
combat = importlib.util.module_from_spec(spec)
spec.loader.exec_module(combat)


class Payload:
    def __init__(self, values):
        self.values = values

    def model_dump(self, exclude_unset=False):
        return dict(self.values)


def test_encounter_update_is_stamped_and_keeps_omitted_fields(monkeypatch):
    writes = []

    async def verify(campaign_id, username):
        return None

    class Collection:
        async def update_one(self, query, update):
            writes.append((query, update))
            return SimpleNamespace(matched_count=1)

        async def find_one(self, query, projection=None):
            return {'id': 'enc-1', 'campaign_id': 'camp-a', 'name': 'Ambush', 'enemies': [], 'map_url': None}

    monkeypatch.setattr(combat, 'verify_campaign_ownership', verify)
    monkeypatch.setattr(combat, 'db', SimpleNamespace(combat_scenarios=Collection()))

    asyncio.run(combat.update_combat_scenario('camp-a', 'enc-1', Payload({'name': 'Ambush', 'notes': None}), username='gm'))

    query, update = writes[0]
    assert query == {'id': 'enc-1', 'campaign_id': 'camp-a'}
    stamped = dict(update['$set'])
    assert datetime.fromisoformat(stamped.pop('updated_at'))
    assert stamped == {'name': 'Ambush'}
