"""Homebrew Workshop routes.

Rook can read a fillable Markdown/Text/Word template, turn it into structured
homebrew, let the user review the draft, then save it into the user's personal
or campaign-scoped homebrew library.
"""
from fastapi import APIRouter, HTTPException, Depends, UploadFile, File, Form, Response
from utils.uploads import read_upload_capped
from pydantic import BaseModel
from typing import Optional, Dict, Any, List
import io
import json
import re
import uuid
from datetime import datetime, timezone

from utils.auth import check_ai_access, get_current_user, get_rook_user, record_ai_usage, verify_campaign_ownership
from config import db, logger
from utils.llm_provider import LlmChat, UserMessage, get_llm_api_key
from utils.homebrew_template_parser import parse_template

try:
    from docx import Document
except ImportError:  # pragma: no cover - optional local/dev dependency guard
    Document = None

router = APIRouter()

def _source_boundary() -> str:
    """The campaign source boundary, imported late.

    routes.ai is imported inside the call rather than at module import
    time, which is the pattern rook_chat.py already uses here to avoid a
    circular import between the route modules.
    """
    from routes.ai import ai_source_boundary_fragment
    return ai_source_boundary_fragment()


CONTENT_TYPES = {
    "race",
    "class",
    "subclass",
    "feat",
    "spell",
    "background",
    "magic_item",
    "monster",
    "npc",
    "custom_rule",
}

CONTENT_TYPE_ALIASES = {
    "species": "race",
    "ancestry": "race",
    "origin": "race",
    "item": "magic_item",
    "magicitem": "magic_item",
    "magic-item": "magic_item",
    "magic item": "magic_item",
    "rule": "custom_rule",
    "customrule": "custom_rule",
    "custom-rule": "custom_rule",
    "custom rule": "custom_rule",
    "sub-class": "subclass",
    "sub class": "subclass",
    "sub_class": "subclass",
}

COLLECTION = {
    "race": "user_races",
    "class": "user_classes",
    "subclass": "user_subclasses",
    "feat": "user_feats",
    "spell": "user_spells",
    "background": "user_backgrounds",
    "magic_item": "user_magic_items",
    "monster": "user_monsters",
    "npc": "user_npcs",
    "custom_rule": "user_custom_rules",
}

SPELL_CLASS_NAMES = [
    "Artificer",
    "Bard",
    "Cleric",
    "Druid",
    "Paladin",
    "Ranger",
    "Sorcerer",
    "Warlock",
    "Wizard",
]
SPELL_CLASS_LOOKUP = {name.lower(): name for name in SPELL_CLASS_NAMES}

ADVANCED_MECHANIC_HINTS = {
    "resources": "[{name, formula, max, regain, spend_triggers, visible_on_sheet}] — custom pools such as Scarab Charges = warlock level or Greed Tokens = proficiency bonus",
    "actions": "[{name, action_type, cost, resource_cost, description}] — sheet actions and spendable options",
    "passive_effects": "[{name, target, mode, value, condition, formula}] — bonuses, tags, speeds, proficiencies, resistances, etc.",
    "scaling": "[{level, formula, description}] — level, proficiency, ability, class-level, or spell-level scaling",
    "upgrades": "[{level, name, description, replaces_or_improves}] — feature improvements over time",
    "automation_notes": "string — how Rook/the sheet should wire this into builders and character sheets",
}

SCHEMA_HINTS = {
    "race": {
        "name": "string",
        "description": "string",
        "size": "Tiny|Small|Medium|Large",
        "speed": "int (default 30)",
        "ability_bonuses": "object e.g. {strength: 1, dexterity: 2}",
        "traits": "[{name, description, level, rules_text}]",
        "languages": "[string]",
        "subraces": "[{name, description, ability_bonuses, traits}]",
        **ADVANCED_MECHANIC_HINTS,
    },
    "class": {
        "name": "string",
        "description": "string",
        "hit_die": "d6|d8|d10|d12",
        "primary_ability": "string",
        "saving_throw_proficiencies": "[string] — two abilities",
        "armor_proficiencies": "[string]",
        "weapon_proficiencies": "[string]",
        "tool_proficiencies": "[string]",
        "skill_choices": "object e.g. {choose: 2, from: [athletics, insight]}",
        "equipment": "[string]",
        "features": "[{level: int 1-20, name, description, rules_text, resources, actions, passive_effects}]",
        "subclass_unlock_levels": "[int] — levels where subclass features are gained",
        "spellcasting": "optional object e.g. {ability: intelligence, type: known|prepared|spellbook, progression: full|half|third|pact, start_level: 1, cantrips_level_1: 2, spells_level_1: 2, cantrips_by_level: {1: 2, 4: 3}, spells_by_level: {1: 2, 2: 3, 3: 4}, ritual: false}. Level tables are cumulative totals and drive later level-up choices.",
        **ADVANCED_MECHANIC_HINTS,
    },
    "subclass": {
        "name": "string",
        "parent_class": "string — must match a class name",
        "description": "string",
        "subclass_level": "int (level the subclass unlocks, usually 3)",
        "features": "[{level: int 1-20, name, description, rules_text, resources, actions, passive_effects, upgrades}]",
        **ADVANCED_MECHANIC_HINTS,
    },
    "feat": {
        "name": "string",
        "description": "string",
        "category": "origin|general|epic — origin for level 1/background feats, epic for level 19+ boons, otherwise general",
        "prerequisite": "string",
        "repeatable": "bool",
        "ability_score_increase": "object e.g. {choose: 1, from: [strength, dexterity], amount: 1}",
        "benefits": "[{name, description, rules_text}]",
        **ADVANCED_MECHANIC_HINTS,
    },
    "spell": {
        "name": "string",
        "description": "string",
        "level": "int 0-9",
        "school": "string",
        "casting_time": "string",
        "range": "string",
        "components": "string or [string]",
        "duration": "string",
        "ritual": "bool",
        "concentration": "bool",
        "classes": "[string]",
        "damage": "object e.g. {dice: 2d6, type: fire}",
        "higher_level": "string",
        "effects": "[string]",
        **ADVANCED_MECHANIC_HINTS,
    },
    "background": {
        "name": "string",
        "description": "string",
        "skill_proficiencies": "[string] — usually two skills",
        "tool_proficiencies": "[string]",
        "languages": "int — number of additional languages",
        "equipment": "[string]",
        "asi2024": "object e.g. {strength: 2, constitution: 1} — 2024 background ability score increases",
        "origin_feat_2024": "string — 2024 origin feat granted by the background",
        "feature_name": "string",
        "feature_description": "string",
        "suggested_characteristics": "object or [string]",
        **ADVANCED_MECHANIC_HINTS,
    },
    "magic_item": {
        "name": "string",
        "type": "Weapon|Armor|Wondrous Item|Potion|Ring|Rod|Scroll|Staff|Wand",
        "rarity": "common|uncommon|rare|very rare|legendary|artifact",
        "requires_attunement": "bool",
        "attunement_requirement": "string",
        "description": "string",
        "effects": "[string] — short bullet effects",
        "charges": "object e.g. {max: 3, regain: 1d3 at dawn}",
        **ADVANCED_MECHANIC_HINTS,
    },
    "monster": {
        "name": "string",
        "creature_type": "string, e.g. undead, fiend, beast, construct",
        "size": "Tiny|Small|Medium|Large|Huge|Gargantuan",
        "alignment": "string",
        "challenge_rating": "string or number",
        "armor_class": "int",
        "hit_points": "int",
        "speed": "string, e.g. 30 ft., fly 60 ft.",
        "abilities": "object with str,dex,con,int,wis,cha numbers",
        "saving_throws": "object or [string]",
        "skills": "object or [string]",
        "damage_resistances": "[string]",
        "damage_immunities": "[string]",
        "condition_immunities": "[string]",
        "senses": "string",
        "languages": "string",
        "traits": "[{name, description}]",
        "actions": "[{name, description, attack_bonus, damage}]",
        "bonus_actions": "[{name, description}]",
        "reactions": "[{name, description}]",
        "legendary_actions": "[{name, description}]",
        "lair_actions": "[{name, description}]",
        "description": "string",
        "role": "solo|brute|skirmisher|controller|minion|boss|support",
        **ADVANCED_MECHANIC_HINTS,
    },
    "npc": {
        "name": "string",
        "ancestry": "string",
        "role": "string, e.g. innkeeper, rival, captain, patron",
        "faction": "string",
        "location": "string",
        "appearance": "string",
        "personality": "string",
        "voice": "string",
        "mannerisms": "[string]",
        "ideal": "string",
        "bond": "string",
        "flaw": "string",
        "secret": "string",
        "wants": "string",
        "fears": "string",
        "quest_hooks": "[string]",
        "combat_role": "noncombatant|minion|rival|ally|boss|support",
        "stat_hint": "string, e.g. commoner, bandit captain, mage",
        "description": "string",
        **ADVANCED_MECHANIC_HINTS,
    },
    "custom_rule": {
        "name": "string",
        "category": "exploding_dice|chaos_tokens|custom_skill|resting|combat|magic|futuristic|other",
        "summary": "string",
        "enabled_by_default": "bool",
        "rule_text": "string",
        "trigger": "string",
        "resolution": "string",
        "examples": "[string]",
        "settings": "object. For exploding dice include dice: [d4,d6,d8,d10,d12,d20]. For skills include ability and description.",
        "player_visible": "bool",
        "gm_notes": "string",
        **ADVANCED_MECHANIC_HINTS,
    },
}

TEMPLATE_LABELS = {
    "race": "Race / Species",
    "class": "Class",
    "subclass": "Subclass",
    "feat": "Feat",
    "spell": "Spell",
    "background": "Background",
    "magic_item": "Magic Item",
    "monster": "Monster / Creature",
    "npc": "NPC",
    "custom_rule": "Custom Rule",
}

FIELD_PROMPTS = {
    "name": "The public name shown in builders, sheets, and libraries.",
    "description": "The plain-English theme, lore, table-facing summary, and what makes it different.",
    "category": "For feats, use origin, general, or epic. For custom rules, use the broad rules category.",
    "parent_class": "For subclasses only. Example: Warlock, Fighter, Monk.",
    "features": "Feature blocks. Include level, name, rules text, resource costs, and upgrades.",
    "resources": "Custom pools/charges/tokens. Include formula, max, regain, spending rules, and whether it appears on the sheet.",
    "actions": "Buttons/options the sheet should show. Include action type and resource cost.",
    "passive_effects": "Bonuses, tags, resistances, speed changes, or proficiencies that should appear or apply on the sheet.",
    "scaling": "How numbers scale by class level, character level, proficiency bonus, ability modifier, or spell level.",
    "upgrades": "Later feature improvements and what they replace or improve.",
    "automation_notes": "Tell Rook exactly how this should become usable on the site.",
}

EXAMPLE_SNIPPETS = {
    "subclass": """## Name
The Gilded Scarab

## Parent Class
Warlock

## Subclass Level
1

## Description
A pact with a glittering tomb-scarab spirit that rewards greed, bargains, and cursed treasure.

## Resources
- Scarab Charges: max = Warlock level, regain all on long rest, visible on sheet, spent by subclass features.
- Greed Tokens: max = Proficiency Bonus, GM adjustable, visible on sheet.

## Features
### Level 1 - Gilded Pact
You gain Scarab Charges equal to your warlock level. You can spend 1 charge when you hit with Eldritch Blast to add necrotic or radiant damage equal to your proficiency bonus.

## Actions
- Spend Scarab Charge: bonus action, cost 1 Scarab Charge, trigger subclass feature.

## Automation Notes
Create sheet-visible resources, spending buttons, and level-scaling max values.
""",
    "feat": """## Name
Shield-Breaker

## Category
General

## Prerequisite
Strength 13 or higher

## Description
You have learned how to punish guarded enemies.

## Benefits
- When you hit a creature carrying a shield, you can push it 5 feet once per turn.

## Passive Effects
- Add +1 Strength, up to a maximum of 20.
""",
    "spell": """## Name
Ashen Rebuke

## Level
1

## School
Evocation

## Casting Time
1 reaction, which you take when a creature damages you

## Range
60 feet

## Components
V, S

## Duration
Instantaneous

## Classes
Warlock, Sorcerer

## Description
Flame and ash snap back at the attacker.

## Damage
2d6 fire

## Higher Level
Increase the damage by 1d6 for each slot level above 1st.
""",
}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _normalise_content_type(content_type: str) -> str:
    raw = str(content_type or "").strip().lower().replace("-", "_").replace(" ", "_")
    raw = CONTENT_TYPE_ALIASES.get(raw, raw)
    if raw not in CONTENT_TYPES:
        raise HTTPException(status_code=400, detail=f"content_type must be one of {sorted(CONTENT_TYPES)}")
    return raw


def _normalise_edition(edition: str) -> str:
    return "2024" if str(edition or "").strip() == "2024" else "2014"


def _normalise_feat_category(data: Dict[str, Any]) -> str:
    raw = data.get("category") or data.get("feat_category") or data.get("featCategory") or data.get("type") or data.get("feat_type") or ""
    haystack = " ".join(str(value or "") for value in [
        raw,
        data.get("prerequisite"),
        data.get("prereq"),
        data.get("requirements"),
        " ".join(data.get("tags") or []) if isinstance(data.get("tags"), list) else data.get("tags"),
    ]).lower()
    if re.search(r"\bepic\b|\bboon\b|\blevel\s*19\b|\b19th[-\s]?level\b", haystack):
        return "epic"
    if re.search(r"\borigin\b|\bbackground\b|\blevel\s*1\b|\b1st[-\s]?level\b|\bstarter\b", haystack):
        return "origin"
    return "general"


def _spell_class_parts(value: Any) -> List[str]:
    if value in (None, "", [], {}) or value is False:
        return []
    if isinstance(value, list):
        parts: List[str] = []
        for item in value:
            parts.extend(_spell_class_parts(item))
        return parts
    if isinstance(value, dict):
        parts: List[str] = []
        for key, item in value.items():
            if isinstance(item, bool):
                if item:
                    parts.append(str(key))
                continue
            parts.extend(_spell_class_parts(item))
        return parts
    text = re.sub(r"\band\b", ",", str(value or ""), flags=re.IGNORECASE)
    return re.split(r"[,;/|&]+|\n+", text)


def _normalise_spell_classes(data: Dict[str, Any]) -> List[str]:
    raw = None
    for key in ("classes", "class", "spell_classes", "spellClasses", "class_list", "classList", "available_classes", "availableClasses"):
        if data.get(key) not in (None, "", [], {}):
            raw = data.get(key)
            break

    classes: List[str] = []
    seen = set()
    for part in _spell_class_parts(raw):
        cleaned = re.sub(r"^(spell\s+)?classes?\s*:?\s*", "", str(part or "").strip(" -*•\t"), flags=re.IGNORECASE)
        if not cleaned:
            continue
        lowered = cleaned.lower()
        if lowered in {"class", "classes", "spell class", "spell classes", "none", "n/a"}:
            continue
        canonical = SPELL_CLASS_LOOKUP.get(lowered, " ".join(piece.capitalize() for piece in lowered.split()))
        if canonical.lower() in seen:
            continue
        seen.add(canonical.lower())
        classes.append(canonical)
    return classes


def _normalise_parsed(content_type: str, parsed: Dict[str, Any], edition: str) -> Dict[str, Any]:
    data = dict(parsed or {})
    if content_type == "subclass" and not data.get("parent_class"):
        data["parent_class"] = data.get("baseClass") or data.get("base_class") or data.get("class") or ""
    if content_type == "magic_item" and data.get("item_type") and not data.get("type"):
        data["type"] = data.get("item_type")
    if content_type == "feat":
        data["category"] = _normalise_feat_category(data)
    if content_type == "spell":
        data["classes"] = _normalise_spell_classes(data)
    data["content_type"] = content_type
    data["edition"] = _normalise_edition(edition)
    return data


def _build_template(content_type: str, edition: str = "2014") -> str:
    content_type = _normalise_content_type(content_type)
    edition = _normalise_edition(edition)
    label = TEMPLATE_LABELS[content_type]
    schema = SCHEMA_HINTS[content_type]
    lines = [
        f"# Rook Homebrew Template: {label}",
        "",
        f"Edition: {edition}",
        "",
        "Write your answer on the lines under each heading, and keep the ## headings as they are.",
        "Upload the file in the Homebrew Workshop and it fills the draft for you, no AI needed.",
        "Leave anything you don't know blank: you can add it later or ask Rook to help.",
        "Use plain English for rules text. For features, resources, actions, and scaling, be as explicit as possible.",
        "",
    ]
    for field, hint in schema.items():
        title = field.replace("_", " ").title()
        lines.extend([
            f"## {title}",
            FIELD_PROMPTS.get(field, str(hint)),
            "",
        ])
    example = EXAMPLE_SNIPPETS.get(content_type)
    if example:
        lines.extend(["---", "", "# Example", "", example.strip(), ""])
    return "\n".join(lines).strip() + "\n"


def _docx_to_text(file_bytes: bytes) -> str:
    if Document is None:
        raise HTTPException(status_code=503, detail="python-docx not installed on server")
    try:
        doc = Document(io.BytesIO(file_bytes))
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Could not read .docx file: {type(e).__name__}")
    parts: List[str] = []
    for p in doc.paragraphs:
        text = (p.text or "").strip()
        if text:
            parts.append(text)
    for table in doc.tables:
        for row in table.rows:
            row_cells = [c.text.strip() for c in row.cells if c.text and c.text.strip()]
            if row_cells:
                parts.append(" | ".join(row_cells))
    return "\n".join(parts)


def _extract_json(reply: str) -> Optional[Dict[str, Any]]:
    if not reply:
        return None
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", reply, re.DOTALL)
    candidate = fenced.group(1) if fenced else None
    if candidate is None:
        first = reply.find("{")
        last = reply.rfind("}")
        if first != -1 and last > first:
            candidate = reply[first:last + 1]
    if candidate is None:
        return None
    try:
        parsed = json.loads(candidate)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        logger.warning("Rook returned invalid homebrew JSON")
        return None


def _required_fields_for(content_type: str) -> List[str]:
    return {
        "race": ["name", "size", "speed"],
        "class": ["name", "hit_die", "features"],
        "subclass": ["name", "parent_class", "features"],
        "feat": ["name", "description", "benefits"],
        "spell": ["name", "level", "school", "casting_time"],
        "background": ["name", "skill_proficiencies"],
        "magic_item": ["name", "rarity"],
        "monster": ["name", "armor_class", "hit_points", "challenge_rating", "actions"],
        "npc": ["name", "role", "personality", "secret"],
        "custom_rule": ["name", "category", "summary", "rule_text"],
    }[content_type]


def _flag_missing(content_type: str, parsed: Dict[str, Any]) -> List[str]:
    missing: List[str] = []
    for field in _required_fields_for(content_type):
        value = parsed.get(field)
        if value in (None, "", [], {}):
            missing.append(field)
    return missing


def _merge_draft(original: Dict[str, Any], completed: Dict[str, Any]) -> Dict[str, Any]:
    merged = dict(original or {})
    for key, value in (completed or {}).items():
        if value in (None, "", [], {}):
            continue
        merged[key] = value
    return merged


async def _llm_json(content_type: str, system: str, prompt: str, username: str) -> Dict[str, Any]:
    if not LlmChat or not UserMessage or not get_llm_api_key("anthropic"):
        raise HTTPException(status_code=503, detail="Rook is not configured on this server.")
    # Every homebrew Rook call (parse-docx, parse-text, complete-draft) funnels
    # through here, so the monthly AI cap is applied once rather than in each
    # route. AI_MONTHLY_LIMIT defaults to 0, which disables the cap, so this
    # changes nothing until an operator configures a limit.
    if not await check_ai_access(username, 'ai'):
        raise HTTPException(
            status_code=403,
            detail="Monthly AI limit reached. Please try again next month.",
        )
    chat = LlmChat(
        api_key=get_llm_api_key("anthropic"),
        session_id=f"homebrew-{content_type}-{username}-{uuid.uuid4().hex[:6]}",
        system_message=system
    ).with_model("anthropic", "claude-sonnet-4-5-20250929")
    try:
        reply = await chat.send_message(UserMessage(text=prompt))
    except HTTPException:
        raise
    except Exception as e:
        logger.error("Homebrew Rook request failed")
        raise HTTPException(status_code=502, detail=f"Rook request failed: {type(e).__name__}")
    await record_ai_usage(username)
    parsed = _extract_json(reply or "")
    return parsed or {}


async def _llm_extract(content_type: str, raw_text: str, username: str, edition: str = "2014") -> Dict[str, Any]:
    schema = SCHEMA_HINTS.get(content_type)
    if not schema:
        raise HTTPException(status_code=400, detail=f"Unsupported content_type '{content_type}'")
    schema_str = json.dumps(schema, indent=2)
    snippet = raw_text[:12000]
    system = (
        "You are Rook, an SRD-compliant TTRPG homebrew extraction assistant. Read the user's homebrew text and "
        "return ONLY a single JSON object that matches the requested schema. Use null, empty arrays, or empty strings "
        "for fields you cannot find. Do not include any explanation. Preserve mechanics such as resources, actions, "
        "passive effects, scaling, upgrades, and automation notes whenever present.\n\n"
        + _source_boundary()
    )
    prompt = (
        f"Content type: {content_type}\n"
        f"Edition: {edition}\n"
        f"Schema (return JSON matching this shape):\n{schema_str}\n\n"
        f"Source text:\n{snippet}\n\n"
        f"Return ONLY the JSON object."
    )
    parsed = await _llm_json(content_type, system, prompt, username)
    return _normalise_parsed(content_type, parsed, edition)


async def _llm_complete(content_type: str, draft: Dict[str, Any], context: str, username: str, edition: str = "2014") -> Dict[str, Any]:
    schema = SCHEMA_HINTS.get(content_type)
    if not schema:
        raise HTTPException(status_code=400, detail=f"Unsupported content_type '{content_type}'")
    schema_str = json.dumps(schema, indent=2)
    draft_str = json.dumps(draft or {}, indent=2)[:12000]
    context_snippet = (context or "")[:6000]
    system = (
        "You are Rook, a practical TTRPG homebrew co-designer. Complete missing or thin fields using the user's existing choices, "
        "theme, tone, and stats. Keep rules usable at the table. Do not overwrite the core identity unless it is clearly empty. "
        "Preserve sheet integration mechanics like resources, actions, passive effects, scaling, upgrades, and automation notes. "
        "Return ONLY one JSON object matching the schema. No markdown.\n\n"
        + _source_boundary()
    )
    prompt = (
        f"Content type: {content_type}\n"
        f"Edition: {edition}\n"
        f"Schema:\n{schema_str}\n\n"
        f"Current draft JSON:\n{draft_str}\n\n"
        f"Optional user source/context:\n{context_snippet}\n\n"
        "Fill missing or weak fields and return the complete JSON object."
    )
    completed = await _llm_json(content_type, system, prompt, username)
    return _normalise_parsed(content_type, _merge_draft(draft or {}, completed), edition)


@router.get("/homebrew/templates")
async def list_templates():
    return {
        "templates": [
            {"content_type": key, "label": TEMPLATE_LABELS[key], "filename": f"rook-homebrew-{key}.md"}
            for key in sorted(CONTENT_TYPES)
        ]
    }


@router.get("/homebrew/template/{content_type}")
async def download_template(content_type: str, edition: str = "2014"):
    normalised_type = _normalise_content_type(content_type)
    normalised_edition = _normalise_edition(edition)
    text = _build_template(normalised_type, normalised_edition)
    filename = f"rook-homebrew-{normalised_type}-{normalised_edition}.md"
    return Response(
        content=text,
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/homebrew/parse-docx")
async def parse_docx(
    content_type: str = Form(...),
    file: UploadFile = File(...),
    edition: str = Form("2014"),
    username: str = Depends(get_rook_user)
):
    normalised_type = _normalise_content_type(content_type)
    normalised_edition = _normalise_edition(edition)

    text = await _upload_text(file)
    draft = await _llm_extract(normalised_type, text, username, normalised_edition)
    missing = _flag_missing(normalised_type, draft)
    return {
        "content_type": normalised_type,
        "edition": normalised_edition,
        "draft": draft,
        "missing_fields": missing,
        "source_filename": file.filename,
        "source_excerpt": text[:1500],
    }


async def _upload_text(file: UploadFile) -> str:
    """The text of an uploaded .docx, .txt, .md or .markdown file."""
    filename = (file.filename or "").lower()
    raw_bytes = await read_upload_capped(file)
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Empty file")

    if filename.endswith(".docx"):
        text = _docx_to_text(raw_bytes)
    elif filename.endswith((".txt", ".md", ".markdown")):
        try:
            text = raw_bytes.decode("utf-8", errors="ignore")
        except Exception:
            raise HTTPException(status_code=400, detail="Could not read text file")
    else:
        raise HTTPException(status_code=400, detail="Only .docx, .txt, .md, or .markdown files are supported")

    if not text.strip():
        raise HTTPException(status_code=400, detail="The file appears to be empty.")
    return text


NOT_A_TEMPLATE = "not_a_template"
TEMPLATE_BUNDLE_HEADER = re.compile(r"(?im)^#[ \t]+Rook Homebrew Template:[ \t]*(.*?)[ \t]*\r?$")


def _labelled_template_entries(source: str, edition: str, headers: List[re.Match]) -> List[Dict[str, Any]]:
    """Read each labelled entry using its declared schema before previewing it."""
    if len(headers) > 50:
        raise HTTPException(status_code=400, detail="A template bundle may contain at most 50 entries.")
    labels = {label.casefold(): key for key, label in TEMPLATE_LABELS.items()}
    entries = []
    for index, header in enumerate(headers):
        kind = labels.get(header.group(1).strip().casefold())
        if not kind:
            raise HTTPException(status_code=422, detail=f"Template {index + 1} has an unrecognised type. Use the downloaded Keeper template headings.")
        end = headers[index + 1].start() if index + 1 < len(headers) else len(source)
        draft = _template_draft(kind, source[header.start():end], edition)
        if draft is None:
            raise HTTPException(status_code=422, detail=f"Template {index + 1} needs a name before it can be reviewed.")
        entries.append({"content_type": kind, "draft": draft, "missing_fields": _flag_missing(kind, draft)})
    return entries


def _template_draft(content_type: str, text: str, edition: str) -> Optional[Dict[str, Any]]:
    """The draft from a filled-in Workshop template, or None if this isn't one (or has no name)."""
    parsed = parse_template(text, SCHEMA_HINTS[content_type], FIELD_PROMPTS)
    if not str(parsed.get("name") or "").strip():
        return None
    return _normalise_parsed(content_type, parsed, edition)


@router.post("/homebrew/parse-template")
async def parse_template_upload(
    content_type: str = Form(...),
    edition: str = Form("2014"),
    text: Optional[str] = Form(None),
    file: Optional[UploadFile] = File(None),
    username: str = Depends(get_current_user),
):
    return await _parse_template_upload(content_type, edition, text, file, allow_bundle=False)


@router.post("/homebrew/parse-template-v2")
async def parse_template_upload_v2(
    content_type: str = Form(...),
    edition: str = Form("2014"),
    text: Optional[str] = Form(None),
    file: Optional[UploadFile] = File(None),
    username: str = Depends(get_current_user),
):
    return await _parse_template_upload(content_type, edition, text, file, allow_bundle=True)


async def _parse_template_upload(content_type, edition, text, file, *, allow_bundle):
    """Read the Workshop's own template without AI.

    Nothing leaves the server and no AI quota is used. Answers 422 with
    detail "not_a_template" when the text isn't a filled-in template with a
    name, so the Workshop can offer Rook instead.
    """
    normalised_type = _normalise_content_type(content_type)
    normalised_edition = _normalise_edition(edition)
    source = await _upload_text(file) if file is not None else (text or "")
    if not source.strip():
        raise HTTPException(status_code=400, detail="Text is empty")
    headers = list(TEMPLATE_BUNDLE_HEADER.finditer(source))
    if not allow_bundle and len(headers) >= 2:
        raise HTTPException(status_code=409, detail="Multiple entries need the updated Homebrew Workshop. Refresh and try again.")
    if allow_bundle and headers:
        entries = _labelled_template_entries(source, normalised_edition, headers)
        if len(entries) > 1:
            return {"entries": entries, "edition": normalised_edition, "parsed_by": "template_bundle"}
        # Keep the single-draft response used by the editor, even when the
        # file belongs to a different type from the open Workshop tab.
        normalised_type = entries[0]["content_type"]
        draft = entries[0]["draft"]
    else:
        draft = _template_draft(normalised_type, source, normalised_edition)
        if draft is None:
            raise HTTPException(status_code=422, detail=NOT_A_TEMPLATE)
    return {
        "content_type": normalised_type,
        "edition": normalised_edition,
        "draft": draft,
        "missing_fields": _flag_missing(normalised_type, draft),
        "parsed_by": "template",
        "source_filename": getattr(file, "filename", None),
        "source_excerpt": source[:1500],
    }


class ParseTextRequest(BaseModel):
    content_type: str
    edition: str = "2014"
    text: str


@router.post("/homebrew/parse-text")
async def parse_text(req: ParseTextRequest, username: str = Depends(get_rook_user)):
    normalised_type = _normalise_content_type(req.content_type)
    normalised_edition = _normalise_edition(req.edition)
    if not req.text.strip():
        raise HTTPException(status_code=400, detail="Text is empty")
    draft = await _llm_extract(normalised_type, req.text, username, normalised_edition)
    missing = _flag_missing(normalised_type, draft)
    return {
        "content_type": normalised_type,
        "edition": normalised_edition,
        "draft": draft,
        "missing_fields": missing,
        "source_excerpt": req.text[:1500],
    }


class CompleteDraftRequest(BaseModel):
    content_type: str
    edition: str = "2014"
    draft: Dict[str, Any]
    context: str = ""


@router.post("/homebrew/complete-draft")
async def complete_draft(req: CompleteDraftRequest, username: str = Depends(get_rook_user)):
    normalised_type = _normalise_content_type(req.content_type)
    normalised_edition = _normalise_edition(req.edition)
    completed = await _llm_complete(normalised_type, req.draft or {}, req.context or "", username, normalised_edition)
    return {
        "content_type": normalised_type,
        "edition": normalised_edition,
        "draft": completed,
        "missing_fields": _flag_missing(normalised_type, completed),
    }


class HomebrewSaveRequest(BaseModel):
    content_type: str
    edition: str = "2014"
    data: Dict[str, Any]
    ruleset_id: Optional[str] = None
    homebrew_id: Optional[str] = None
    visibility: str = "private"
    campaign_id: Optional[str] = None
    # Where the content comes from: 'original' (the user's own), 'free_licence'
    # (SRD or other openly licensed text) or 'published_book' (copied from a
    # book the user owns). Published-book content stays private to the user
    # and their campaigns: it can never be listed publicly or handed out.
    content_source: Optional[str] = None


CONTENT_SOURCES = {"original", "free_licence", "published_book"}
SHAREABLE_VISIBILITIES = {"public", "shared_copy"}


def homebrew_visibility(visibility: Optional[str], content_source: Optional[str]) -> str:
    """The stored visibility, refusing to share published-book content beyond a table."""
    chosen = visibility if visibility in {"private", "campaign", "shared_copy", "public"} else "private"
    if content_source == "published_book" and chosen in SHAREABLE_VISIBILITIES:
        raise HTTPException(
            status_code=400,
            detail="Content from a published book can only be kept private or shared with your own campaign.",
        )
    return chosen


@router.post("/homebrew/save")
async def save_homebrew(req: HomebrewSaveRequest, username: str = Depends(get_current_user)):
    normalised_type = _normalise_content_type(req.content_type)
    normalised_edition = _normalise_edition(req.edition)
    content_source = req.content_source if req.content_source in CONTENT_SOURCES else None
    if req.homebrew_id and content_source is None:
        # Editing keeps what the item already says about its source.
        coll = COLLECTION.get(normalised_type)
        previous = await db[coll].find_one({"id": req.homebrew_id, "user_id": username}, {"_id": 0, "content_source": 1}) if coll else None
        content_source = (previous or {}).get("content_source")
    visibility = homebrew_visibility(req.visibility, content_source)
    if visibility == "campaign" and not req.campaign_id:
        raise HTTPException(status_code=400, detail="campaign_id is required for campaign homebrew")
    if visibility == "campaign":
        # Only a campaign's own GM may share homebrew with its table.
        await verify_campaign_ownership(req.campaign_id, username)

    coll_name = COLLECTION[normalised_type]
    ruleset_id = req.ruleset_id
    if not ruleset_id:
        existing = await db.user_rulesets.find_one({"user_id": username, "name": "Homebrew Workshop", "edition": normalised_edition}, {"_id": 0})
        if existing:
            ruleset_id = existing["id"]
        else:
            ruleset_id = str(uuid.uuid4())
            await db.user_rulesets.insert_one({
                "id": ruleset_id,
                "user_id": username,
                "name": "Homebrew Workshop",
                "description": "Rook-assisted homebrew content",
                "edition": normalised_edition,
                "version": "1.0",
                "is_active": True,
                "created_at": _now(),
            })

    doc = _normalise_parsed(normalised_type, dict(req.data or {}), normalised_edition)
    doc.update({
        "user_id": username,
        "owner_user_id": username,
        "created_by_user_id": username,
        "ruleset_id": ruleset_id,
        "edition": normalised_edition,
        "visibility": visibility,
        "content_source": content_source or "original",
        "campaign_id": req.campaign_id if visibility == "campaign" else req.campaign_id,
        "source": "Homebrew Workshop",
        "source_type": "user_homebrew",
        "license": doc.get("license") or "user_provided_private_use",
        # Always set here, never taken from the client's data.
        "share_policy": {
            "allowPrivateShare": content_source != "published_book",
            "allowCampaignUse": True,
            "allowPublicListing": visibility == "public" and content_source != "published_book",
        },
        "updated_at": _now(),
    })

    if req.homebrew_id:
        existing = await db[coll_name].find_one({"id": req.homebrew_id, "user_id": username})
        if not existing:
            raise HTTPException(status_code=404, detail="Homebrew item not found")
        await db[coll_name].update_one(
            {"id": req.homebrew_id, "user_id": username},
            {"$set": {k: v for k, v in doc.items() if k != "_id"}},
        )
        doc["id"] = req.homebrew_id
    else:
        doc["id"] = str(uuid.uuid4())
        doc["created_at"] = _now()
        await db[coll_name].insert_one(doc)

    doc.pop("_id", None)
    return {"saved": True, "content_type": normalised_type, "homebrew": doc}


@router.get("/homebrew")
async def list_homebrew(content_type: Optional[str] = None, edition: Optional[str] = None, username: str = Depends(get_current_user)):
    types = [_normalise_content_type(content_type)] if content_type else sorted(CONTENT_TYPES)
    out: Dict[str, List[Dict[str, Any]]] = {}
    for t in types:
        coll_name = COLLECTION.get(t)
        if not coll_name:
            continue
        q: Dict[str, Any] = {"user_id": username}
        if edition:
            q["edition"] = _normalise_edition(edition)
        cursor = db[coll_name].find(q, {"_id": 0})
        out[t] = [item async for item in cursor]
    return {"homebrew": out}


@router.delete("/homebrew/{content_type}/{homebrew_id}")
async def delete_homebrew(content_type: str, homebrew_id: str, username: str = Depends(get_current_user)):
    normalised_type = _normalise_content_type(content_type)
    coll_name = COLLECTION[normalised_type]
    result = await db[coll_name].delete_one({"id": homebrew_id, "user_id": username})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Homebrew item not found")
    return {"deleted": homebrew_id, "content_type": normalised_type}
