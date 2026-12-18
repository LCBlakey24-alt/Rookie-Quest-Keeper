import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from utils.homebrew_template_parser import looks_like_template, parse_template  # noqa: E402

SPELL = {
    "name": "string", "description": "string", "level": "int 0-9", "school": "string",
    "casting_time": "string", "components": "string or [string]", "ritual": "bool",
    "concentration": "bool", "classes": "[string]", "damage": "object e.g. {dice: 2d6, type: fire}",
}
RACE = {
    "name": "string", "size": "Tiny|Small|Medium|Large", "speed": "int (default 30)",
    "ability_bonuses": "object e.g. {strength: 1, dexterity: 2}",
    "traits": "[{name, description, level, rules_text}]", "languages": "[string]",
}


def test_reads_a_filled_spell_template_and_drops_the_hint_lines():
    text = """# Rook Homebrew Template: Spell

Edition: 2014

## Name
The public name shown in builders, sheets, and libraries.
Ember Lash

## Level
int 0-9
1

## School
Evocation

## Casting Time
1 action

## Ritual
no

## Concentration
Yes

## Classes
Sorcerer, Wizard

## Description
string
A whip of fire cracks out.
It leaves a smouldering line.
"""
    parsed = parse_template(text, SPELL, {"name": "The public name shown in builders, sheets, and libraries."})
    assert parsed == {
        "name": "Ember Lash",
        "level": 1,
        "school": "Evocation",
        "casting_time": "1 action",
        "ritual": False,
        "concentration": True,
        "classes": ["Sorcerer", "Wizard"],
        "description": "A whip of fire cracks out.\nIt leaves a smouldering line.",
    }


def test_never_reads_the_worked_example_and_skips_blank_fields():
    text = """# Rook Homebrew Template: Spell

## Name
Quiet Step

## Damage
object e.g. {dice: 2d6, type: fire}

---

# Example

## Name
The Gilded Scarab
## Level
5
"""
    assert parse_template(text, SPELL) == {"name": "Quiet Step"}


def test_lists_of_named_features_numbers_and_simple_objects():
    text = """## Name
Tidefolk
## Size
medium
## Speed
Walking speed 35 feet
## Ability Bonuses
Constitution: 2
Wisdom: +1
## Traits
- Amphibious: You can breathe air and water.
- 3 - Call of the Deep :: Cast speak with animals once per long rest.
## Languages
- Common
- Aquan
"""
    assert parse_template(text, RACE) == {
        "name": "Tidefolk",
        "size": "Medium",
        "speed": 35,
        "ability_bonuses": {"constitution": 2, "wisdom": 1},
        "traits": [
            {"name": "Amphibious", "description": "You can breathe air and water."},
            {"level": 3, "name": "Call of the Deep", "description": "Cast speak with animals once per long rest."},
        ],
        "languages": ["Common", "Aquan"],
    }


def test_free_text_is_not_treated_as_a_template():
    notes = "A fiery whip spell, maybe level 1, evocation. ## not really a heading"
    assert not looks_like_template(notes, SPELL)
    assert parse_template(notes, SPELL) == {}


def test_an_object_it_cannot_read_is_left_out_rather_than_guessed():
    text = "## Name\nBlaze\n## Level\n2\n## Damage\nabout three dice of fire, I think\n"
    assert parse_template(text, SPELL) == {"name": "Blaze", "level": 2}
