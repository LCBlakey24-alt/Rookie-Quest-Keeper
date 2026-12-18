"""Account-boundary checks for campaign workbook preview and import."""

import asyncio
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

os.environ.setdefault('MONGO_URL', 'mongodb://localhost:27017')
os.environ.setdefault('DB_NAME', 'test')
os.environ.setdefault('JWT_SECRET_KEY', 'test')
os.environ.setdefault('APP_URL', 'http://localhost:3000')
os.environ.setdefault('CORS_ORIGINS', 'http://localhost:3000')

import pytest  # noqa: E402
from fastapi import HTTPException  # noqa: E402

from routes import campaign_workbook_import as workbook_routes  # noqa: E402


@pytest.mark.parametrize(
    "handler",
    [workbook_routes.preview_campaign_workbook, workbook_routes.import_campaign_workbook],
)
def test_existing_campaign_requires_ownership_before_workbook_is_read(monkeypatch, handler):
    async def deny(campaign_id, username):
        assert campaign_id == "private-campaign"
        assert username == "unrelated-user"
        raise HTTPException(status_code=404, detail="Campaign not found")

    async def should_not_read(_file):
        raise AssertionError("The uploaded workbook was read before ownership was verified")

    monkeypatch.setattr(workbook_routes, "verify_campaign_ownership", deny)
    monkeypatch.setattr(workbook_routes, "_file_payload", should_not_read)

    with pytest.raises(HTTPException) as denied:
        asyncio.run(handler(file=object(), campaign_id="private-campaign", username="unrelated-user"))

    assert denied.value.status_code == 404



def test_preview_counts_records_the_import_will_skip(monkeypatch):
    """Same rule as the import: a name already in the campaign, or repeated in the file."""
    existing = {"NPC": {"mara quill"}, "LOCATION": set()}

    async def names(campaign_id, section):
        assert campaign_id == "campaign-a"
        return set(existing.get(section, set()))

    monkeypatch.setattr(workbook_routes, "_existing_names", names)
    prepared = {"entries": {
        "NPC": [{"name": "Mara Quill"}, {"name": "Orin"}, {"name": "orin "}],
        "LOCATION": [{"name": "Balderin"}],
    }}

    assert asyncio.run(workbook_routes._already_in_campaign("campaign-a", prepared)) == {"NPC": 2}


def test_preview_for_a_new_campaign_only_counts_repeats_in_the_file(monkeypatch):
    async def names(_campaign_id, _section):
        raise AssertionError("a new campaign has nothing to look up")

    monkeypatch.setattr(workbook_routes, "_existing_names", names)
    prepared = {"entries": {"QUEST": [{"title": "The Vault"}, {"title": "The vault"}]}}

    assert asyncio.run(workbook_routes._already_in_campaign("", prepared)) == {"QUEST": 1}


def test_import_keeps_custom_season_names_weather_patterns_and_plain_months():
    values = workbook_routes._calendar_values({
        'custom_months': 'Sun | Moon: 18\nMist: 3 | Floodtide | RAINY\nFrost: 9 | Long Night',
    }, 'fixture')
    assert values['custom_months'] == [
        {'name': 'Sun | Moon', 'days': 18},
        {'name': 'Mist', 'days': 3, 'season': 'Floodtide', 'weather_pattern': 'rainy'},
        {'name': 'Frost', 'days': 9, 'season': 'Long Night'},
    ]
    with pytest.raises(workbook_routes.WorkbookError, match='weather pattern'):
        workbook_routes._calendar_values({'custom_months': 'Rainfall: 30 | Wet | typo'}, 'fixture')
