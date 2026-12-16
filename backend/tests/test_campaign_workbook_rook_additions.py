"""Rook suggestions for a workbook: blank boxes only, re-checked at import."""
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
for key, value in {
    'MONGO_URL': 'mongodb://localhost:27017', 'DB_NAME': 'test', 'JWT_SECRET_KEY': 'test',
    'APP_URL': 'http://localhost:3000', 'CORS_ORIGINS': 'http://localhost:3000',
}.items():
    os.environ.setdefault(key, value)

import pytest  # noqa: E402

from routes import campaign_workbook_import as wb  # noqa: E402


def records():
    return {
        "NPC": [
            {"name": "Mara Quill", "role": "Innkeeper", "description": "", "strength": "12"},
            {"name": "Mara Quill", "role": "", "description": "Her twin, a smuggler."},
        ],
        "LOCATION": [{"name": "Balderin", "description": "Port city", "notes": "", "location_type": "City"}],
        "QUEST": [{"title": "The Vault", "summary": "", "hook": "A map", "gm_notes": ""}],
        "LOOT": [{"name": "Lantern", "description": ""}],
    }


def fp(section, index):
    return wb.record_fingerprint(records()[section][index])


def test_lists_only_records_with_blank_text_boxes_and_the_gms_text_as_context():
    found = wb.rook_fillable_records(records())
    assert [(row["section"], row["index"]) for row in found] == [("NPC", 0), ("NPC", 1), ("LOCATION", 0), ("QUEST", 0)]
    first = found[0]
    assert first["name"] == "Mara Quill"
    assert "description" in first["blank"] and "role" not in first["blank"]
    # Stats and other sections are never offered to Rook.
    assert "strength" not in first["blank"] and "strength" not in first["values"]
    assert first["values"]["role"] == "Innkeeper"
    assert found[2]["blank"] == ["notes"]
    # Same name, different record: different fingerprints.
    assert found[0]["fingerprint"] != found[1]["fingerprint"]


def test_fills_blank_boxes_and_never_changes_typed_ones():
    data = records()
    applied = wb.apply_rook_additions(data, [
        {"section": "NPC", "index": 0, "name": "mara quill", "fingerprint": fp("NPC", 0), "fields": {
            "description": "Tall, ink-stained.", "role": "Mayor", "strength": "20", "notes": "x",
        }},
        {"section": "QUEST", "index": 0, "name": "The Vault", "fingerprint": fp("QUEST", 0),
         "fields": {"summary": "Find it.", "hook": "Other"}},
    ])
    assert applied == 2
    assert data["NPC"][0]["description"] == "Tall, ink-stained."
    assert data["NPC"][0]["role"] == "Innkeeper"   # typed by the GM: kept
    assert data["NPC"][0]["strength"] == "12"      # stats are not Rook's to change
    assert "notes" not in data["NPC"][0]           # not an offered box
    assert data["QUEST"][0]["hook"] == "A map"
    # The other Mara Quill (same name, different record) is untouched.
    assert data["NPC"][1]["description"] == "Her twin, a smuggler."


@pytest.mark.parametrize("addition", [
    {"section": "NPC", "index": 0, "name": "Someone else", "fields": {"description": "x"}},
    {"section": "NPC", "index": 9, "name": "Mara Quill", "fields": {"description": "x"}},
    {"section": "LOOT", "index": 0, "name": "Lantern", "fields": {"description": "x"}},
    {"section": "NPC", "index": True, "name": "Mara Quill", "fields": {"description": "x"}},
    {"section": "NPC", "index": 0, "name": "Mara Quill", "fingerprint": "x", "fields": "description"},
    # The file was reordered: index 0 is now the other Mara Quill.
    {"section": "NPC", "index": 0, "name": "Mara Quill", "fingerprint": fp("NPC", 1), "fields": {"description": "x"}},
    {"section": "NPC", "index": 0, "name": "Mara Quill", "fields": {"description": "x"}},
])
def test_suggestions_that_do_not_match_this_workbook_stop_the_import(addition):
    data = records()
    with pytest.raises(wb.WorkbookError):
        wb.apply_rook_additions(data, [addition])
    assert data == records()


def test_reading_the_form_field():
    assert wb.parse_rook_additions("") == []
    assert wb.parse_rook_additions(None) == []
    assert wb.parse_rook_additions(json.dumps([{"section": "NPC"}])) == [{"section": "NPC"}]
    with pytest.raises(wb.WorkbookError):
        wb.parse_rook_additions("{not json")
    with pytest.raises(wb.WorkbookError):
        wb.parse_rook_additions(json.dumps({"section": "NPC"}))


def test_long_suggestions_are_trimmed():
    data = records()
    wb.apply_rook_additions(data, [{"section": "LOCATION", "index": 0, "name": "Balderin",
                                     "fingerprint": fp("LOCATION", 0), "fields": {"notes": "y" * 9000}}])
    assert len(data["LOCATION"][0]["notes"]) == wb.MAX_ROOK_VALUE


def test_import_saves_accepted_suggestions_and_keeps_typed_text(monkeypatch):
    import asyncio
    from io import BytesIO
    from types import SimpleNamespace
    from starlette.datastructures import UploadFile

    saved = []

    async def owner(campaign_id, username):
        assert (campaign_id, username) == ("c1", "gm")

    async def none(*_args, **_kwargs):
        return None

    async def names(_campaign_id, _section):
        return set()

    async def save(campaign_id, section, model, username):
        saved.append((section, model))
        return {"id": f"{section}-{len(saved)}"}

    monkeypatch.setattr(wb, "verify_campaign_ownership", owner)
    monkeypatch.setattr(wb, "_existing_names", names)
    monkeypatch.setattr(wb, "_save_record", save)
    monkeypatch.setattr(wb, "db", SimpleNamespace(calendars=SimpleNamespace(find_one=none)))

    text = b"# NPC\nName: Mara Quill\nRole: Innkeeper\n"
    parsed = wb._parse_upload(UploadFile(file=BytesIO(text), filename="prep.md"), text)
    (offer,) = wb.rook_fillable_records(parsed["records"])
    additions = json.dumps([{"section": "NPC", "index": 0, "name": "Mara Quill", "fingerprint": offer["fingerprint"],
                             "fields": {"description": "Ink-stained hands.", "role": "Mayor"}}])
    result = asyncio.run(wb.import_campaign_workbook(
        file=UploadFile(file=BytesIO(text), filename="prep.md"), campaign_id="c1",
        rook_additions=additions, username="gm",
    ))
    assert result["rook_applied"] == 1
    (section, npc), = saved
    assert section == "NPC"
    assert npc.description == "Ink-stained hands."
    assert npc.role == "Innkeeper"
    # Imported stat blocks stay unverified until the GM checks them.
    assert npc.mechanics_status == "unverified"


def test_import_without_suggestions_is_unchanged(monkeypatch):
    import asyncio
    from io import BytesIO
    from types import SimpleNamespace
    from starlette.datastructures import UploadFile

    saved = []

    async def owner(*_args):
        return None

    async def none(*_args, **_kwargs):
        return None

    async def names(*_args):
        return set()

    async def save(campaign_id, section, model, username):
        saved.append(model)
        return {"id": "x"}

    monkeypatch.setattr(wb, "verify_campaign_ownership", owner)
    monkeypatch.setattr(wb, "_existing_names", names)
    monkeypatch.setattr(wb, "_save_record", save)
    monkeypatch.setattr(wb, "db", SimpleNamespace(calendars=SimpleNamespace(find_one=none)))
    result = asyncio.run(wb.import_campaign_workbook(
        file=UploadFile(file=BytesIO(b"# NPC\nName: Orin\n"), filename="prep.md"), campaign_id="c1",
        rook_additions="", username="gm",
    ))
    assert result["rook_applied"] == 0
    assert saved[0].description == ""
