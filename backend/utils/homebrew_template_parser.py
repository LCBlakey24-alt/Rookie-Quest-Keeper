"""Read a filled-in Homebrew Workshop template without AI.

The Workshop's downloadable template is a plain Markdown file: one
``## Field Name`` heading per field, with a hint line under each. Reading it
used to go through the LLM, so it failed outright when AI was off or the
monthly AI limit was reached, and every upload spent the user's AI quota.

This reads the template's own headings directly. It only copies what the
user wrote: unknown headings are ignored, the hint lines are dropped, and the
worked example at the end of the template is never read. Fields it can't
read reliably (free-form objects that aren't JSON) are left out for the user
or Rook to fill.
"""
from __future__ import annotations

import json
import re
from typing import Any, Dict, Iterable, List, Optional

TEMPLATE_HEADER = re.compile(r"^#\s+Rook Homebrew Template\b", re.IGNORECASE | re.MULTILINE)
HEADING = re.compile(r"^\s*##\s+(.+?)\s*#*\s*$")
STOP = re.compile(r"^\s*(?:---+|#\s+Example\b.*)\s*$", re.IGNORECASE)
BULLET = re.compile(r"^\s*(?:[-*•]|\d+[.)])\s+")
TRUE_WORDS = {"yes", "y", "true", "1", "on", "required"}
FALSE_WORDS = {"no", "n", "false", "0", "off", "none"}


def _key(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", str(text or "").lower())


def _clean_lines(lines: Iterable[str], hints: Iterable[str]) -> List[str]:
    skip = {_key(hint) for hint in hints if hint}
    kept = []
    for line in lines:
        stripped = line.strip()
        if not stripped or _key(stripped) in skip:
            continue
        kept.append(stripped)
    return kept


def _list_items(lines: List[str]) -> List[str]:
    items = [BULLET.sub("", line).strip() for line in lines]
    items = [item for item in items if item]
    if len(items) == 1 and "," in items[0]:
        items = [part.strip() for part in items[0].split(",") if part.strip()]
    return items


def _named_entry(line: str, with_level: bool) -> Dict[str, Any]:
    text = BULLET.sub("", line).strip()
    entry: Dict[str, Any] = {}
    if with_level:
        level = re.match(r"^(?:level\s*)?(\d{1,2})\s*(?:[-:.)]|\s)\s*(.*)$", text, re.IGNORECASE)
        if level and 1 <= int(level.group(1)) <= 20:
            entry["level"] = int(level.group(1))
            text = level.group(2).strip()
    for separator in ("::", ":", " - ", ". "):
        if separator in text:
            name, description = text.split(separator, 1)
            if name.strip() and len(name.strip()) <= 80:
                entry.update({"name": name.strip(), "description": description.strip()})
                return entry
    entry.update({"name": text, "description": ""})
    return entry


def _first_int(text: str) -> Optional[int]:
    match = re.search(r"-?\d+", text)
    return int(match.group(0)) if match else None


def _object(lines: List[str]) -> Optional[Dict[str, Any]]:
    joined = " ".join(lines).strip()
    if joined.startswith("{"):
        try:
            value = json.loads(joined)
            return value if isinstance(value, dict) else None
        except json.JSONDecodeError:
            return None
    pairs: Dict[str, Any] = {}
    for line in lines:
        match = re.match(r"^\s*(?:[-*•]\s*)?([A-Za-z][\w ]{0,30}?)\s*[:=]\s*([+-]?\d+)\s*$", line)
        if not match:
            return None
        pairs[match.group(1).strip().lower().replace(" ", "_")] = int(match.group(2))
    return pairs or None


def _coerce(hint: str, lines: List[str]) -> Any:
    hint = str(hint or "").strip()
    text = "\n".join(lines).strip()
    if not text:
        return None
    lowered = hint.lower()
    if lowered.startswith("[{"):
        return [_named_entry(line, "level" in lowered) for line in lines if BULLET.sub("", line).strip()]
    if lowered.startswith("[int]"):
        return [int(n) for n in re.findall(r"\d+", text)]
    if lowered.startswith("[string]"):
        return _list_items(lines)
    if lowered.startswith("int"):
        return _first_int(text)
    if lowered.startswith("bool"):
        word = text.split()[0].strip(".,!").lower()
        return True if word in TRUE_WORDS else False if word in FALSE_WORDS else None
    if lowered.startswith("object") or lowered.startswith("optional object"):
        return _object(lines)
    if "|" in hint.split(" ")[0]:
        options = hint.split(" ")[0].split("|")
        for option in options:
            if _key(option) == _key(text):
                return option
        return text
    return text


def looks_like_template(text: str, schema: Dict[str, str]) -> bool:
    """True for the Workshop's own template: its title line, or two or more of this type's field headings."""
    if TEMPLATE_HEADER.search(text or ""):
        return True
    fields = {_key(field.replace("_", " ")) for field in schema}
    found = {_key(match.group(1)) for match in (HEADING.match(line) for line in (text or "").splitlines()) if match}
    return len(found & fields) >= 2


def parse_template(text: str, schema: Dict[str, str], prompts: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
    """Fields the user filled in, keyed and typed as the schema says. Empty when it isn't a template."""
    if not looks_like_template(text, schema):
        return {}
    prompts = prompts or {}
    by_title = {_key(field.replace("_", " ")): field for field in schema}
    sections: Dict[str, List[str]] = {}
    current: Optional[str] = None
    for line in (text or "").splitlines():
        if STOP.match(line):
            break
        heading = HEADING.match(line)
        if heading:
            current = by_title.get(_key(heading.group(1)))
            if current:
                sections.setdefault(current, [])
            continue
        if current:
            sections[current].append(line)

    parsed: Dict[str, Any] = {}
    for field, lines in sections.items():
        hint = schema[field]
        cleaned = _clean_lines(lines, [hint, prompts.get(field, "")])
        value = _coerce(hint, cleaned)
        if value not in (None, "", [], {}):
            parsed[field] = value
    return parsed
