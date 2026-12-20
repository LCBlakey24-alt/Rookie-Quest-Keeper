"""Public progression shares storage with personal imports. Default to private."""


BUILTIN_RULE_IDS = ('starter-fantasy', '5e-srd')


async def unique_rule_id(collection, system_id):
    # Class and feature rows link by system ID alone. Never resolve an
    # ambiguous legacy ID to the first record returned by Mongo.
    return await collection.count_documents({'id': system_id}, limit=2) == 1


def public_rule_systems():
    # Older built-in seeds predate the explicit progression flag. Never infer
    # public access to an unknown entry from an absent owner alone.
    return {
        'owner_id': None,
        '$or': [
            {'is_official': True},
            {'progression_reference': True},
            {'id': {'$in': list(BUILTIN_RULE_IDS)}},
        ],
    }
