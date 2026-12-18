"""Versioned, AI-friendly Word campaign workbook: generation and strict parsing.

The field-label contract is intentionally stable. ChatGPT can fill the right
column without rewriting the template's Heading 1 sections or left labels.
"""
from __future__ import annotations

from collections import defaultdict
from io import BytesIO
from zipfile import BadZipFile, ZipFile
import re

from docx import Document
from docx.text.paragraph import Paragraph
from docx.shared import Inches, Pt, RGBColor

FORMAT = "RQK-WORKBOOK-V1"
MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_EXPANDED_BYTES = 12 * 1024 * 1024
MAX_RECORDS = 300
MAX_TEXT_CHARS = 250_000

# Key -> exact visible label in the two-column Word tables.
FIELDS = {
    "CAMPAIGN": {
        "name": "Campaign name",
        "description": "Description",
        "system": "Game system",
        "rules_edition": "Rules edition",
        "world_name": "World name",
        "world_genre": "World genre",
        "world_setting_notes": "World setting notes",
        "dm_rules": "GM rules",
    },
    "NPC": {
        "name": "Name", "role": "Role", "race": "Race", "class_name": "Class",
        "level": "Level", "alignment": "Alignment", "description": "Description",
        "appearance": "Appearance", "personality": "Personality",
        "backstory": "Backstory", "location": "Location", "notes": "GM notes",
        "image_url": "Image URL",
        "hp": "Hit points", "max_hp": "Maximum hit points", "ac": "Armour class",
        "speed": "Movement speed", "proficiency_bonus": "Proficiency bonus",
        "strength": "Strength score", "dexterity": "Dexterity score",
        "constitution": "Constitution score", "intelligence": "Intelligence score",
        "wisdom": "Wisdom score", "charisma": "Charisma score",
        "saving_throws": "Saving throw proficiencies",
        "skills": "Skill proficiencies",
        "attacks": "Attacks (one per line)",
        "abilities": "Abilities and features (one per line)",
        "casting_ability": "Spellcasting ability",
        "spell_save_dc": "Spell save DC",
        "spell_attack_bonus": "Spell attack bonus",
        "cantrips": "Cantrips",
        "known_spells": "Known spells",
        "slot_level": "Spell slot level", "slot_count": "Spell slot count",
    },
    "LOCATION": {
        "name": "Name", "location_type": "Location type",
        "description": "Description", "notable_npcs": "Notable NPCs",
        "notes": "Notes",
    },
    "GOD": {
        "name": "Name", "domain": "Domain", "description": "Description",
        "symbol": "Symbol", "alignment": "Alignment", "notes": "Notes",
    },
    "LOOT": {
        "name": "Name", "quantity": "Quantity", "item_type": "Item type",
        "description": "Description", "value": "Value",
        "is_magical": "Magical (yes or no)",
        "attunement_required": "Needs attunement (yes or no)",
        "notes": "GM notes",
    },
    "HANDOUT": {
        "title": "Title", "category": "Category", "content": "Text the players read",
    },
    "QUEST": {
        "title": "Title", "summary": "Summary", "hook": "Hook",
        "status": "Status", "gm_notes": "GM notes", "objectives": "Objectives",
        # Links, written as names. The importer matches each name to a person,
        # place, loot item or handout in this document or already in the
        # campaign; a name it cannot match is reported, never invented.
        "quest_giver": "Quest giver",
        "related_npcs": "Other people involved",
        "locations": "Places",
        "rewards": "Rewards (loot names)",
        "handouts": "Handouts (titles)",
    },
    "STORY ARC": {
        "title": "Title", "description": "Description", "status": "Status",
        "arc_type": "Arc type", "gm_notes": "GM notes",
    },
    "CALENDAR": {
        "calendar_type": "Calendar type", "days_per_week": "Days per week",
        "current_day": "Current day", "current_month": "Current month",
        "current_year": "Current year", "custom_months": "Custom months",
    },
    "CALENDAR EVENT": {
        "name": "Name", "description": "Description", "day": "Day",
        "month": "Month", "year": "Year", "recurrence_type": "Recurrence type",
    },
    "SESSION NOTE": {"content": "Content", "session_date": "Session date"},
    "TIMELINE EVENT": {
        "title": "Title", "event_type": "Event type",
        "description": "Description", "session_number": "Session number",
        "in_game_date": "In-game date",
    },
}
SINGLETONS = {"CAMPAIGN", "CALENDAR"}
IDENTITY = {
    "NPC": "name", "LOCATION": "name", "GOD": "name", "QUEST": "title",
    "LOOT": "name", "HANDOUT": "title",
    "STORY ARC": "title", "CALENDAR EVENT": "name",
    "SESSION NOTE": "content", "TIMELINE EVENT": "title",
}


class WorkbookError(ValueError):
    """A deliberately user-readable invalid workbook error."""


def _label(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip()).casefold()


def _guard_zip(data: bytes) -> None:
    if not data or len(data) > MAX_FILE_BYTES:
        raise WorkbookError("Use a .docx file smaller than 2 MB.")
    try:
        with ZipFile(BytesIO(data)) as archive:
            members = archive.infolist()
            if len(members) > 500 or sum(m.file_size for m in members) > MAX_EXPANDED_BYTES:
                raise WorkbookError("This Word file expands beyond the safe limit.")
            if "word/document.xml" not in archive.namelist():
                raise WorkbookError("This is not a valid Word .docx document.")
    except BadZipFile as exc:
        raise WorkbookError("This is not a valid Word .docx document.") from exc


def parse_workbook(data: bytes) -> dict:
    """Read Heading 1 record types followed by fixed-label two-column tables.

    Unknown heading types and fields are not imported. Empty placeholders do
    not create records. No macros, images, hyperlinks or external content are
    executed, fetched or stored by this parser.
    """
    _guard_zip(data)
    try:
        doc = Document(BytesIO(data))
    except Exception as exc:
        raise WorkbookError("Could not open this Word workbook.") from exc
    buckets = defaultdict(list)
    seen_sections = set()
    current = None
    entry = None
    labels = {
        section: {_label(label): key for key, label in mapping.items()}
        for section, mapping in FIELDS.items()
    }
    text_chars = 0
    for block in doc.iter_inner_content():
        # Word Tables also expose a .style property. Discriminate by type,
        # otherwise every populated table is accidentally skipped.
        if isinstance(block, Paragraph):
            if block.style.name.lower().startswith("heading 1"):
                heading = block.text.strip().upper()
                current = heading if heading in FIELDS else None
                if current:
                    seen_sections.add(current)
                    if current in SINGLETONS and buckets[current]:
                        raise WorkbookError(f"Only one {current} section is allowed.")
                    entry = {}
                    buckets[current].append(entry)
                else:
                    entry = None
            continue
        if current is None or entry is None:
            continue
        for row in block.rows:
            if len(row.cells) < 2:
                continue
            key = labels[current].get(_label(row.cells[0].text))
            if not key:
                continue
            value = row.cells[1].text.strip()
            text_chars += len(value)
            if text_chars > MAX_TEXT_CHARS:
                raise WorkbookError("Too much text in the workbook (250,000-character limit).")
            if value and value not in {"—", "-", "N/A", "[blank]"}:
                entry[key] = value

    if not seen_sections:
        raise WorkbookError("No recognised workbook sections. Keep Heading 1 section labels from the official template.")
    return _finish(buckets)


def _finish(buckets: dict) -> dict:
    """Validate parsed sections the same way for Word and Markdown."""
    # Reject partially populated named records instead of silently discarding
    # user-supplied data that an AI may have put in the wrong field.
    result = {}
    count = 0
    for section in FIELDS:
        prepared = []
        for raw in buckets.get(section, []):
            if not raw:
                continue
            required = IDENTITY.get(section)
            if required and not raw.get(required):
                raise WorkbookError(f"{section} has information but no {FIELDS[section][required]}.")
            prepared.append(raw)
        if section in SINGLETONS and len(prepared) > 1:
            raise WorkbookError(f"Only one populated {section} section is allowed.")
        if prepared:
            result[section] = prepared
            count += len(prepared)
    if count > MAX_RECORDS:
        raise WorkbookError(f"The workbook supports at most {MAX_RECORDS} populated sections per import.")
    if not result:
        raise WorkbookError("Every import field is blank. Fill in at least one campaign field or record.")
    return {
        "format": FORMAT,
        "records": result,
        "counts": {key: len(value) for key, value in result.items()},
        "total_records": count,
        "warnings": [],
    }


# Markdown: the same sections and labels as the Word template, written as
#   # NPC
#   Name: Mara Quill
#   Role: Innkeeper
#   ## Backstory
#   Several lines of text...
# A Rookie Quest Keeper export ("# NPCs" then "## Mara Quill" with
# "- **Role:** Innkeeper" facts) reads too, so an exported campaign can be
# brought into another one.
EXPORT_SECTIONS = {
    "quests": "QUEST", "npcs": "NPC", "locations": "LOCATION",
    "story arcs": "STORY ARC", "handouts": "HANDOUT", "loot and rewards": "LOOT",
    "factions and powers": "GOD", "gm notes": "SESSION NOTE",
    "calendar events": "CALENDAR EVENT", "timeline": "TIMELINE EVENT",
}
PLACEHOLDERS = {"—", "-", "N/A", "[blank]"}


def _key_label(key: str) -> str:
    return _label(key.replace("_", " "))


def _markdown_heading(line: str) -> tuple[int, str] | None:
    match = re.match(r"^(#{1,6})\s+(.+?)\s*#*\s*$", line)
    return (len(match.group(1)), match.group(2).strip()) if match else None


def _markdown_fact(line: str) -> tuple[str, str] | None:
    """"Label: value", "- Label: value" or "- **Label:** value"."""
    text = re.sub(r"^\s*[-*+]\s+", "", line).strip()
    bold = re.match(r"^\*\*(.+?)\*\*\s*(.*)$", text)
    if bold:
        label, rest = bold.group(1).strip(), bold.group(2).strip()
        if label.endswith(":"):
            return label[:-1].strip(), rest
        if rest.startswith(":"):
            return label, rest[1:].strip()
        return None
    plain = re.match(r"^([^:]{1,60}?)\s*:\s*(.*)$", text)
    if plain and not re.match(r"^https?$", plain.group(1).strip(), re.I):
        return plain.group(1).strip(), plain.group(2).strip()
    return None


def parse_markdown_workbook(data: bytes) -> dict:
    """Read a Markdown workbook (or a Rookie export) into workbook records.

    Only known section headings and field labels are imported, exactly as for
    the Word template; anything else is ignored. Nothing is fetched or run.
    """
    if not data or len(data) > MAX_FILE_BYTES:
        raise WorkbookError("Use a Markdown file smaller than 2 MB.")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise WorkbookError("This Markdown file is not UTF-8 text.") from exc
    if len(text) > MAX_TEXT_CHARS:
        raise WorkbookError("Too much text in the workbook (250,000-character limit).")
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    if lines and lines[0].strip() == "---":
        closing = next((index for index, line in enumerate(lines[1:], 1) if line.strip() == "---"), None)
        if closing is not None:
            lines = lines[closing + 1:]

    labels = {}
    for section, mapping in FIELDS.items():
        known = {_key_label(key): key for key in mapping}
        known.update({_label(label): key for key, label in mapping.items()})
        labels[section] = known

    buckets = defaultdict(list)
    seen_sections = set()
    current = None
    export_section = None
    export_label = ""
    entry = None
    open_key = None
    open_is_block = False

    def add(key: str, value: str, append: bool = False) -> None:
        if entry is None:
            return
        if append and entry.get(key):
            entry[key] = f"{entry[key]}\n{value}"
        elif value and value not in PLACEHOLDERS:
            entry[key] = value

    for raw in lines:
        heading = _markdown_heading(raw)
        if heading:
            level, title = heading
            open_key = None
            if level == 1:
                upper = title.upper()
                export_section = EXPORT_SECTIONS.get(_label(title))
                export_label = title
                current = upper if upper in FIELDS else None
                entry = None
                if current:
                    export_section = None
                    seen_sections.add(current)
                    if current in SINGLETONS and buckets[current]:
                        raise WorkbookError(f"Only one {current} section is allowed.")
                    entry = {}
                    buckets[current].append(entry)
                continue
            if export_section and level == 2:
                current = export_section
                seen_sections.add(current)
                entry = {}
                buckets[current].append(entry)
                identity = IDENTITY.get(current)
                # An export names untitled records "GM notes 3": not a real title.
                if identity and not re.fullmatch(rf"{re.escape(export_label)} \d+", title, re.I):
                    entry[identity] = title
                continue
            if current and entry is not None:
                open_key = labels[current].get(_label(title))
                open_is_block = bool(open_key)
            continue
        if current is None or entry is None:
            continue
        fact = _markdown_fact(raw)
        if fact and labels[current].get(_label(fact[0])):
            open_key = labels[current][_label(fact[0])]
            open_is_block = False
            add(open_key, fact[1])
            continue
        if fact and not open_is_block:
            # An unknown "Label: value" line is skipped, as in Word, and ends
            # the field above it rather than being appended to it.
            open_key = None
            continue
        if open_key:
            line = raw.rstrip()
            if line.strip() or entry.get(open_key):
                item = re.sub(r"^\s*[-*+]\s+", "", line) if open_key in {"objectives", "attacks", "abilities"} else line
                add(open_key, item, append=True)

    for bucket in buckets.values():
        for item in bucket:
            for key, value in list(item.items()):
                item[key] = value.strip()
                if not item[key] or item[key] in PLACEHOLDERS:
                    del item[key]
    if not seen_sections:
        raise WorkbookError("No recognised sections. Start each record with a heading such as \"# NPC\", \"# LOCATION\" or \"# QUEST\".")
    return {**_finish(buckets), "format": "RQK-WORKBOOK-MARKDOWN-V1"}


def generate_template() -> bytes:
    """Download the branded blank template with the exact parser field labels."""
    from utils.campaign_workbook_design import build_design_template
    return build_design_template(FIELDS, FORMAT)
