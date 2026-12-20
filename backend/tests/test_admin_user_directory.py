"""Admin member summaries must show only safe account information.

Site-wide permissions come from the canonical admin identity check, never
from a user-controlled role field or from being a campaign GM.
"""
import asyncio
import csv
import io
import importlib.util
import os
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
for key, value in {
    "MONGO_URL": "mongodb://localhost:27017",
    "DB_NAME": "rqk_admin_directory_unit_tests",
    "JWT_SECRET_KEY": "unit-test-only-secret",
    "APP_URL": "http://localhost:3000",
    "CORS_ORIGINS": "http://localhost:3000",
}.items():
    os.environ.setdefault(key, value)

spec = importlib.util.spec_from_file_location("rqk_admin_directory_tests", ROOT / "routes" / "admin.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class FakeCounts:
    def __init__(self):
        self.queries = []

    async def count_documents(self, query):
        self.queries.append(query)
        return 0


def set_db(monkeypatch):
    fake_db = SimpleNamespace(
        player_characters=FakeCounts(),
        campaigns=FakeCounts(),
        campaign_members=FakeCounts(),
        improvement_feedback=FakeCounts(),
        reviews=FakeCounts(),
    )
    monkeypatch.setattr(module, "db", fake_db)
    return fake_db


def test_admin_summary_reports_real_role_and_safe_subscription_fields(monkeypatch):
    fake_db = set_db(monkeypatch)

    async def admin_match(username):
        return username == "owner"

    monkeypatch.setattr(module, "is_admin_username", admin_match)
    user = {
        "username": "owner", "email": "owner@example.test",
        "created_at": "2026-05-03T00:00:00Z", "password_hash": "secret",
        "role": "member",  # A misleading stored field must never override real admin identity.
        "subscription": {
            "tier": "pro", "subscription_status": "active",
            "stripe_customer_id": "secret-billing-id",
        },
    }
    result = asyncio.run(module._build_admin_user_summary(user))
    assert result["access_level"] == "admin"
    assert result["subscription_tier"] == "pro"
    assert result["subscription_status"] == "active"
    assert result["last_login_at"] is None
    assert "password_hash" not in result
    assert "stripe_customer_id" not in str(result)
    assert "subscription" not in result
    assert fake_db.campaigns.queries == [{"dm_user_id": "owner"}]
    assert fake_db.campaign_members.queries == [{"user_id": "owner", "status": {"$in": ["active", None]}}]


def test_member_role_is_not_inferred_from_campaign_gm_status(monkeypatch):
    set_db(monkeypatch)

    async def admin_match(_username):
        return False

    monkeypatch.setattr(module, "is_admin_username", admin_match)
    user = {
        "username": "member", "email": "member@example.test",
        "role": "admin",  # Must not be trusted.
        "last_login_at": "2026-11-14T10:00:00Z",
    }
    result = asyncio.run(module._build_admin_user_summary(user))
    assert result["access_level"] == "member"
    assert result["subscription_tier"] is None
    assert result["subscription_status"] is None
    assert result["last_login_at"] == "2026-11-14T10:00:00Z"


def test_nonadmin_cannot_query_account_directory(monkeypatch):
    class ForbiddenUsers:
        def find(self, *args, **kwargs):
            pytest.fail("User collection must not be read if admin authentication fails")

    async def reject(_username):
        raise HTTPException(status_code=403, detail="Admin access required")

    monkeypatch.setattr(module, "verify_admin", reject)
    monkeypatch.setattr(module, "db", SimpleNamespace(users=ForbiddenUsers()))
    with pytest.raises(HTTPException) as exc:
        asyncio.run(module.admin_get_users(username="not-admin"))
    assert exc.value.status_code == 403


@pytest.mark.parametrize("target", ["fixture", "staff", "absent"])
@pytest.mark.parametrize("staff", [True, False])
def test_support_cannot_issue_member_sessions_or_look_up_targets(monkeypatch, target, staff):
    from utils import auth

    verify = AsyncMock(return_value=None) if staff else AsyncMock(side_effect=HTTPException(status_code=403))
    lookup = AsyncMock(side_effect=AssertionError("no target lookup is needed"))
    monkeypatch.setattr(module, "verify_admin", verify)
    monkeypatch.setattr(module, "db", SimpleNamespace(users=SimpleNamespace(find_one=lookup)))
    monkeypatch.setattr(auth, "create_user_token", lambda *_: pytest.fail("no member credential may be minted"))
    caller = "staff" if staff else "unrelated"
    with pytest.raises(HTTPException) as rejected:
        asyncio.run(module.admin_impersonate_user(target, username=caller))
    assert rejected.value.status_code == 403
    verify.assert_awaited_once_with(caller)
    lookup.assert_not_awaited()


async def read_csv(response):
    assert response.headers["cache-control"] == "private, no-store"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.media_type == "text/csv"
    text = "".join([line async for line in response.body_iterator])
    return list(csv.DictReader(io.StringIO(text, newline="")))


@pytest.mark.parametrize("endpoint", [module.admin_export_campaigns_csv, module.admin_export_users_csv])
def test_nonstaff_cannot_start_a_download(monkeypatch, endpoint):
    monkeypatch.setattr(module, "db", SimpleNamespace())
    monkeypatch.setattr(module, "verify_admin", AsyncMock(side_effect=HTTPException(status_code=403)))
    with pytest.raises(HTTPException) as error:
        asyncio.run(endpoint(username="player"))
    assert error.value.status_code == 403


def test_campaign_file_only_contains_own_fields_and_current_players(monkeypatch):
    async def campaigns(query, fields):
        assert query == {"dm_user_id": "staff"}
        assert "world_setting_notes" not in fields and fields.get("name") == 1
        yield {
            "id": "mine", "dm_user_id": "staff", "name": 'Town, "Bridge"',
            "world_setting": "custom", "world_setting_notes": "omit", "players": [],
        }

    verify = AsyncMock()
    members = AsyncMock(return_value=["fixture", "second", None])
    monkeypatch.setattr(module, "verify_admin", verify)
    monkeypatch.setattr(module, "db", SimpleNamespace(
        campaigns=SimpleNamespace(find=campaigns),
        campaign_members=SimpleNamespace(distinct=members),
    ))

    async def run():
        return await read_csv(await module.admin_export_campaigns_csv(username="staff"))

    row, = asyncio.run(run())
    verify.assert_awaited_once_with("staff")
    members.assert_awaited_once_with("user_id", {"campaign_id": "mine", "status": {"$in": ["active", None]}})
    assert row["player_count"] == "2"
    assert row["name"] == 'Town, "Bridge"' and row["setting"] == "custom"
    assert row["dm_user_id"] == "staff" and "omit" not in row.values()


@pytest.mark.parametrize("text", [" =literal", "+text", " -text", "@name", "\ttext", "\rtext",
                                  "\ntext", "\ufeff=Leading", "＝wide"])
def test_download_treats_spreadsheet_controls_as_text(text):
    from utils.admin_csv import admin_csv

    async def rows():
        yield {"message": text, "title": 'line 1\n"quoted", 2', "other": "omit"}

    row, = asyncio.run(read_csv(admin_csv("test.csv", ("message", "title"), rows())))
    assert row == {"message": "'" + text, "title": 'line 1\n"quoted", 2'}


def test_feedback_export_uses_the_selected_category_and_excludes_other_fields(monkeypatch):
    spec = importlib.util.spec_from_file_location("rqk_admin_feedback_tests", ROOT / "routes" / "admin_feedback.py")
    feedback = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(feedback)
    verify = AsyncMock()

    async def records():
        yield {"message": "=example", "extra": "omit"}

    find = Mock(return_value=SimpleNamespace(sort=lambda *args: records()))
    monkeypatch.setattr(feedback, "verify_admin", verify)
    monkeypatch.setattr(feedback, "db", SimpleNamespace(improvement_feedback=SimpleNamespace(find=find)))

    async def run():
        return await read_csv(await feedback.admin_export_feedback_csv(kind="testing", username="staff"))

    row, = asyncio.run(run())
    verify.assert_awaited_once_with("staff")
    assert find.call_args.args[0] == feedback.testing_note_query
    assert row["message"] == "'=example" and "extra" not in row
