"""Optional compare-and-set on the live PATCH /characters/{id}.

A client that sends expected_updated_at (the updated_at its copy was edited
from) gets a 409 carrying the latest record instead of silently overwriting a
save made since from another device or by the GM. Clients that send nothing
keep the old last-write-wins behaviour, so nothing existing breaks.
"""
import asyncio
import os
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "rook_test")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret")
os.environ.setdefault("APP_URL", "http://localhost:3000")
os.environ.setdefault("CORS_ORIGINS", "http://localhost:3000")

import pytest
from fastapi import HTTPException

import routes.character_edit_state as edit_state


class _Result:
    def __init__(self, matched):
        self.matched_count = matched


class _Characters:
    def __init__(self, row):
        self.row = row
        self.updates = []

    async def find_one(self, query, projection=None):
        if all(self.row.get(key) == value for key, value in query.items()):
            return dict(self.row)
        return None

    async def update_one(self, query, update):
        self.updates.append((dict(query), update))
        if not all(self.row.get(key) == value for key, value in query.items()):
            return _Result(0)
        self.row.update(update.get("$set", {}))
        return _Result(1)


class _Db:
    def __init__(self, characters):
        self.player_characters = characters


OWNER = "alfi-player"


def _character(updated_at="2026-12-01T10:00:00+00:00"):
    return {
        "id": "char-1",
        "user_id": OWNER,
        "name": "Alfi",
        "level": 5,
        "current_hit_points": 12,
        "updated_at": updated_at,
    }


def _patch(monkeypatch, row, payload):
    characters = _Characters(row)
    monkeypatch.setattr(edit_state, "db", _Db(characters))
    result = asyncio.run(
        edit_state.patch_character_state_safe("char-1", payload, username=OWNER)
    )
    return characters, result


def test_matching_expected_updated_at_applies_the_write(monkeypatch):
    row = _character()
    characters, result = _patch(monkeypatch, row, {
        "current_hit_points": 9,
        "expected_updated_at": "2026-12-01T10:00:00+00:00",
    })
    assert result["current_hit_points"] == 9
    # The guard was part of the atomic update filter, not a separate check.
    guard, _ = characters.updates[0]
    assert guard == {"id": "char-1", "updated_at": "2026-12-01T10:00:00+00:00"}
    # The reserved key never lands on the stored character.
    assert "expected_updated_at" not in characters.row


def test_stale_expected_updated_at_returns_409_with_latest(monkeypatch):
    row = _character(updated_at="2026-12-01T10:05:00+00:00")  # saved elsewhere since
    characters = _Characters(row)
    monkeypatch.setattr(edit_state, "db", _Db(characters))
    with pytest.raises(HTTPException) as caught:
        asyncio.run(edit_state.patch_character_state_safe("char-1", {
            "current_hit_points": 9,
            "expected_updated_at": "2026-12-01T10:00:00+00:00",
        }, username=OWNER))
    assert caught.value.status_code == 409
    assert caught.value.detail["character"]["current_hit_points"] == 12
    assert characters.row["current_hit_points"] == 12  # nothing was written


def test_without_expected_updated_at_behaviour_is_unchanged(monkeypatch):
    row = _character(updated_at="anything-at-all")
    characters, result = _patch(monkeypatch, row, {"current_hit_points": 9})
    assert result["current_hit_points"] == 9
    guard, _ = characters.updates[0]
    assert guard == {"id": "char-1"}


def test_non_string_expected_updated_at_is_ignored(monkeypatch):
    row = _character()
    characters, result = _patch(monkeypatch, row, {
        "current_hit_points": 9,
        "expected_updated_at": 12345,
    })
    assert result["current_hit_points"] == 9
    guard, _ = characters.updates[0]
    assert guard == {"id": "char-1"}
