"""Public progression shares storage with personal imports. Default to private."""


def public_rule_systems():
    # Older built-in seeds predate the explicit progression flag. Never infer
    # public access to an unknown entry from an absent owner alone.
    return {
        'owner_id': None,
        '$or': [
            {'is_official': True},
            {'progression_reference': True},
            {'id': {'$in': ['starter-fantasy', '5e-srd']}},
        ],
    }
