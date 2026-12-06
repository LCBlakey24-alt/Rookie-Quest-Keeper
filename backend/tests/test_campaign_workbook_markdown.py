"""Markdown campaign import: same sections, labels and safety rules as Word."""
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
from utils.campaign_workbook import WorkbookError, parse_markdown_workbook  # noqa: E402


def parse(text):
    return parse_markdown_workbook(text.encode("utf-8"))


def test_workbook_style_markdown_reads_known_sections_and_labels():
    parsed = parse("""---
tags: campaign
---
# NPC
Name: Mara Quill
Role: Innkeeper
Favourite colour: teal
## Backstory
Ran the Lantern Inn for twenty years.

Knows every smuggler.

# LOCATION
- **Name:** Balderin
- **Location type:** City

# QUEST
Title: Find the bell
Quest giver: Mara Quill
Objectives:
- Search the temple
- Question the sexton

# MYSTERY
Name: Ignored entirely
""")
    records = parsed["records"]
    assert parsed["format"] == "RQK-WORKBOOK-MARKDOWN-V1"
    assert records["NPC"] == [{
        "name": "Mara Quill",
        "role": "Innkeeper",
        "backstory": "Ran the Lantern Inn for twenty years.\n\nKnows every smuggler.",
    }]
    assert records["LOCATION"] == [{"name": "Balderin", "location_type": "City"}]
    assert records["QUEST"][0]["objectives"] == "Search the temple\nQuestion the sexton"
    assert records["QUEST"][0]["quest_giver"] == "Mara Quill"
    assert parsed["counts"] == {"NPC": 1, "LOCATION": 1, "QUEST": 1}


def test_a_rookie_export_reads_back_as_records():
    parsed = parse("""# NPCs

## Mara Quill

- **Role:** Innkeeper
- **Class name:** Bard

### Description

Runs the Lantern Inn.

## Old Tom

- **Role:** Ferryman

# GM notes

## GM notes 1

### Content

The party met Mara at the inn.

# Maps

## World map

- **Image url:** https://example.com/map.png
""")
    records = parsed["records"]
    assert [npc["name"] for npc in records["NPC"]] == ["Mara Quill", "Old Tom"]
    assert records["NPC"][0]["class_name"] == "Bard"
    assert records["NPC"][0]["description"] == "Runs the Lantern Inn."
    assert records["SESSION NOTE"] == [{"content": "The party met Mara at the inn."}]
    assert "MAP" not in records


def test_placeholders_and_blank_records_do_not_create_anything():
    parsed = parse("# NPC\nName: Orin\nRole: —\n\n# NPC\n\n# LOCATION\nName: N/A\n")
    assert parsed["records"] == {"NPC": [{"name": "Orin"}]}


def test_a_record_with_details_but_no_name_is_rejected_not_dropped():
    with pytest.raises(WorkbookError, match="NPC has information but no Name"):
        parse("# NPC\nRole: Innkeeper\n")


def test_unrecognised_markdown_is_a_clear_error():
    with pytest.raises(WorkbookError, match="No recognised sections"):
        parse("Just some notes about my campaign.\n")


def test_only_one_campaign_section_is_allowed():
    with pytest.raises(WorkbookError, match="Only one CAMPAIGN"):
        parse("# CAMPAIGN\nCampaign name: A\n# CAMPAIGN\nCampaign name: B\n")


def test_non_utf8_and_oversized_files_are_refused():
    with pytest.raises(WorkbookError, match="UTF-8"):
        parse_markdown_workbook(b"# NPC\nName: \xff\xfe")
    with pytest.raises(WorkbookError, match="smaller than 2 MB"):
        parse_markdown_workbook(b"#" * (2 * 1024 * 1024 + 1))


class FakeUpload:
    def __init__(self, filename, data=b""):
        self.filename = filename
        self._data = data

    async def read(self, _size=-1):
        return self._data


@pytest.mark.parametrize("name", ["campaign.md", "Campaign.MARKDOWN", "notes.txt", "workbook.docx"])
def test_word_and_markdown_files_are_accepted(name):
    assert asyncio.run(workbook_routes._file_payload(FakeUpload(name, b"data"))) == b"data"


def test_other_file_types_are_refused():
    with pytest.raises(HTTPException) as refused:
        asyncio.run(workbook_routes._file_payload(FakeUpload("campaign.pdf", b"data")))
    assert refused.value.status_code == 422


def test_markdown_files_use_the_markdown_parser_and_word_files_the_word_parser(monkeypatch):
    monkeypatch.setattr(workbook_routes, "parse_markdown_workbook", lambda data: "markdown")
    monkeypatch.setattr(workbook_routes, "parse_workbook", lambda data: "word")
    assert workbook_routes._parse_upload(FakeUpload("a.md"), b"") == "markdown"
    assert workbook_routes._parse_upload(FakeUpload("a.docx"), b"") == "word"
