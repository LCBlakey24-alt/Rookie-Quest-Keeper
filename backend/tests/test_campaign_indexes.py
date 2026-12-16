"""Every collection a campaign screen reads by campaign_id gets an index."""
import ast
import pathlib
import re

BACKEND = pathlib.Path(__file__).resolve().parents[1]


def _campaign_scoped():
    tree = ast.parse((BACKEND / "server.py").read_text(encoding="utf-8"))
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(
            getattr(t, "id", "") == "CAMPAIGN_SCOPED_COLLECTIONS" for t in node.targets
        ):
            return set(ast.literal_eval(node.value))
    raise AssertionError("CAMPAIGN_SCOPED_COLLECTIONS is missing from server.py")

QUERY = re.compile(r"db\.([a-z_]+)\.(?:find|find_one|count_documents)\(\s*\{\s*['\"]campaign_id['\"]")
# These have their own campaign index set up next to their routes.
OWN_INDEX = {"campaign_display_states", "roll_events", "roll_session_summaries"}


def test_gm_collections_are_indexed_by_campaign():
    for name in ("quests", "players", "campaign_live_state", "combat_scenarios", "npcs", "locations"):
        assert name in _campaign_scoped()


def test_every_campaign_query_has_an_index():
    queried = set()
    for path in BACKEND.rglob("*.py"):
        if "tests" in path.parts or path.name == "server.py":
            continue
        queried.update(QUERY.findall(path.read_text(encoding="utf-8")))
    missing = queried - _campaign_scoped() - OWN_INDEX - {
        "campaigns", "player_characters", "campaign_members", "campaign_settings",
        "calendars", "handouts", "user_playtest_packs", "user_playtest_content",
    }
    assert not missing, f"add a campaign_id index for: {sorted(missing)}"
