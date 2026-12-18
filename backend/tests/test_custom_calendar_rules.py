import asyncio
import importlib.util
import os
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

os.environ.setdefault('MONGO_URL', 'mongodb://localhost:27017')
os.environ.setdefault('DB_NAME', 'test')
os.environ.setdefault('JWT_SECRET_KEY', 'test')
os.environ.setdefault('APP_URL', 'http://localhost:3000')
os.environ.setdefault('CORS_ORIGINS', 'http://localhost:3000')

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from utils.custom_calendar_rules import advance_calendar_date, check_calendar, validate_day


def calendar(day=25, month=1, year=592):
    return {
        'campaign_id': 'friday', 'calendar_type': 'custom',
        'days_per_week': 6,
        'custom_months': [
            {'name': f'Month {i + 1}', 'days': 30} for i in range(12)
        ],
        'current_day': day, 'current_month': month, 'current_year': year,
    }


def test_six_day_week_and_custom_month_boundaries():
    existing = calendar()
    assert advance_calendar_date(existing, 5) == {
        'current_day': 30, 'current_month': 1, 'current_year': 592,
    }
    assert advance_calendar_date(existing, 6) == {
        'current_day': 1, 'current_month': 2, 'current_year': 592,
    }
    assert advance_calendar_date(existing, 336) == {
        'current_day': 1, 'current_month': 1, 'current_year': 593,
    }


@pytest.mark.parametrize('days', [-1, 0, 10001, 1.5, '5'])
def test_invalid_advances_are_rejected(days):
    with pytest.raises(HTTPException) as exc:
        advance_calendar_date(calendar(), days)
    assert exc.value.status_code == 422


def test_calendar_structure_and_event_dates_are_validated():
    current = calendar()
    check_calendar(current)
    validate_day(current, 592, 12, 30)
    for proposed in [(592, 12, 31), (592, 13, 1), (592, 0, 1)]:
        with pytest.raises(HTTPException) as exc:
            validate_day(current, *proposed)
        assert exc.value.status_code == 422
    current['custom_months'][0]['days'] = 24
    with pytest.raises(HTTPException):
        check_calendar(current)


def load_world():
    spec = importlib.util.spec_from_file_location('calendar_world_test_module', ROOT / 'routes' / 'world.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class CalendarCollection:
    def __init__(self, stored):
        self.stored = stored
        self.writes = []

    async def find_one(self, query, projection=None):
        return dict(self.stored) if self.stored and query.get('campaign_id') == self.stored['campaign_id'] else None

    async def update_one(self, query, update):
        self.writes.append((query, update))
        self.stored.update(update['$set'])
        return SimpleNamespace(matched_count=1)


class EventCollection:
    def __init__(self, events):
        self.events = events

    def find(self, query, projection=None):
        events = [event for event in self.events if event['campaign_id'] == query['campaign_id']]
        return SimpleNamespace(to_list=lambda limit: async_list(events))


async def async_list(values):
    return list(values)


def test_backend_rejects_calendar_structure_change_that_would_invalidate_events(monkeypatch):
    from models import CalendarUpdate
    world = load_world()

    async def allow(campaign_id, username):
        return None

    existing = calendar()
    event = {'campaign_id': 'friday', 'year': 592, 'month': 1, 'day': 30}
    collection = CalendarCollection(existing)
    monkeypatch.setattr(world, 'verify_campaign_ownership', allow)
    monkeypatch.setattr(world, 'db', SimpleNamespace(
        calendars=collection, calendar_events=EventCollection([event])
    ))
    proposed = [{**month} for month in existing['custom_months']]
    proposed[0]['days'] = 29
    with pytest.raises(HTTPException) as exc:
        asyncio.run(world.update_calendar(
            'friday', CalendarUpdate(custom_months=proposed), username='LCBlakey24'
        ))
    assert exc.value.status_code == 422
    assert not collection.writes


def test_backend_advances_only_target_campaign_calendar(monkeypatch):
    world = load_world()

    async def allow(campaign_id, username):
        return None

    collection = CalendarCollection(calendar())
    monkeypatch.setattr(world, 'verify_campaign_ownership', allow)
    monkeypatch.setattr(world, 'db', SimpleNamespace(calendars=collection))
    result = asyncio.run(world.advance_calendar('friday', 6, username='LCBlakey24'))
    assert result['current_month'] == 2
    assert result['current_day'] == 1
    assert collection.writes[0][0] == {'campaign_id': 'friday'}


def test_local_and_hosted_forecasts_share_patterns_and_daily_results():
    import json
    from utils.seasonal_weather import WEATHER_PATTERNS, calendar_forecast, resolve_weather

    preview = ROOT.parent / 'frontend/src/preview/weatherPatterns.json'
    assert json.loads(preview.read_text()) == {key: list(values) for key, values in WEATHER_PATTERNS.items()}
    current = calendar(day=1, year=8)
    current['custom_months'] = [
        {'name': 'Longrain', 'days': 2, 'season': 'Floodtide', 'weather_pattern': 'rainy'},
        {'name': 'Frost', 'days': 1, 'weather_pattern': 'winter'},
        {'name': 'Hearth', 'days': 1},
    ]
    scene = {'weather': 'ash', 'weather_override_date': '8/1/1', 'weather_override_value': 'snow'}
    predicted = calendar_forecast('test-world', current)
    assert predicted == {'date': '8/1/1', 'year': 8, 'month': 'Longrain', 'day': 1,
                         'season': 'Floodtide', 'pattern': 'rainy', 'weather': 'storm'}
    assert resolve_weather(scene, predicted)['weather'] == 'snow'
    for step, expected_pattern in [(1, 'rainy'), (2, 'winter')]:
        date = {**current, **advance_calendar_date(current, step)}
        forecast = calendar_forecast('test-world', date)
        effective = resolve_weather(scene, forecast)
        assert effective['forecast']['overridden'] is False
        assert forecast['pattern'] == expected_pattern
        assert effective['weather'] in WEATHER_PATTERNS[expected_pattern]
    manual = {**current, **advance_calendar_date(current, 3)}
    assert resolve_weather(scene, calendar_forecast('test-world', manual)) == {'weather': 'ash'}
    assert resolve_weather(scene, calendar_forecast('test-world', current))['forecast']['overridden']
    samples = lambda world: [calendar_forecast(world, {**current, 'current_year': year})['weather'] for year in range(100)]
    assert samples('one') == samples('one')
    assert samples('one') != samples('two')
    assert set(samples('one')) == set(WEATHER_PATTERNS['rainy'])


@pytest.mark.parametrize('month', [None, {'name': 'A', 'days': 1, 'weather_pattern': []},
                                   {'name': 'B', 'weather_pattern': 'dry'}, {'name': 'C', 'days': 1, 'weather_pattern': 'mist'}])
def test_invalid_or_legacy_month_cannot_break_the_shared_environment(month):
    from utils.seasonal_weather import calendar_forecast
    value = {**calendar(day=1), 'custom_months': [month]}
    assert calendar_forecast('fixture', value) is None
    with pytest.raises(HTTPException):
        check_calendar(value)


def test_calendar_home_shows_an_active_override_with_the_underlying_forecast(monkeypatch):
    from unittest.mock import AsyncMock
    world = load_world()
    current = calendar(day=2)
    current["custom_months"][0]["weather_pattern"] = "winter"
    campaigns = SimpleNamespace(find_one=AsyncMock(return_value={"campaign_environment": {
        "weather_override_date": "592/1/2", "weather_override_value": "ash",
    }}))
    monkeypatch.setattr(world, 'verify_campaign_ownership', AsyncMock())
    monkeypatch.setattr(world, 'db', SimpleNamespace(calendars=CalendarCollection(current), campaigns=campaigns))
    result = asyncio.run(world.get_calendar('friday', 'fixture-gm'))
    assert result.seasonal_forecast['current_weather'] == 'ash'
    assert result.seasonal_forecast['overridden']
    assert result.seasonal_forecast['weather'] != 'ash'


def test_live_bootstrap_resolves_current_weather_from_the_gm_owned_campaign(monkeypatch):
    from unittest.mock import AsyncMock, MagicMock
    from routes import dashboard_bootstrap as live

    db = MagicMock()
    db.campaigns.find_one = AsyncMock(return_value=None)
    db.calendars.find_one = AsyncMock()
    monkeypatch.setattr(live, 'db', db)
    monkeypatch.setattr(live, 'build_live_party_rows', AsyncMock(return_value=[]))
    with pytest.raises(HTTPException) as denied:
        asyncio.run(live.get_live_play_bootstrap('friday', 'other'))
    assert denied.value.status_code == 404
    db.calendars.find_one.assert_not_called()

    for table in [db.combat_scenarios, db.ingame_notes, db.story_arcs, db.maps, db.npcs]:
        cursor = table.find.return_value
        cursor.sort.return_value = cursor
        cursor.to_list = AsyncMock(return_value=[])
    db.campaign_display_states.find_one = AsyncMock(return_value={'mode': 'blank'})
    db.campaigns.find_one.return_value = {'id': 'friday', 'campaign_environment': {
        'weather': 'fog', 'weather_override_date': '592/1/2', 'weather_override_value': 'ash',
    }}
    current = calendar(day=2)
    current['custom_months'][0].update(season='Long Night', weather_pattern='winter')
    db.calendars.find_one.return_value = current
    result = asyncio.run(live.get_live_play_bootstrap('friday', 'fixture-gm'))
    assert db.campaigns.find_one.call_args.args[0] == {'id': 'friday', 'dm_user_id': 'fixture-gm'}
    forecast = result['calendar']['seasonal_forecast']
    assert forecast['overridden'] and forecast['current_weather'] == 'ash'
    assert forecast['season'] == 'Long Night'
    current['current_day'] = 3
    result = asyncio.run(live.get_live_play_bootstrap('friday', 'fixture-gm'))
    forecast = result['calendar']['seasonal_forecast']
    assert not forecast['overridden']
    assert forecast['current_weather'] == forecast['weather']
