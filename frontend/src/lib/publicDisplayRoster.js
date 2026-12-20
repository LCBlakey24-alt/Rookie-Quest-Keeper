import { isPlayerVisibleCombatToken } from '@/data/playerDisplayCombatTokens';

// Keep these projections aligned with backend/utils/player_display_payload.py.
// Older local caches and cross-tab updates can arrive without a server round trip.
const identity = ['id', 'character_id', 'characterId', 'name', 'character_name', 'characterName'];
const partyFields = [
  ...identity, 'className', 'class_name', 'character_class', 'class', 'race', 'level',
  'imageUrl', 'image_url', 'avatar_url', 'portrait_url', 'character_image',
  'hp', 'currentHp', 'maxHp', 'hpPercent', 'hpStatus', 'initiative', 'initiativeLabel',
  'speed', 'passivePerception', 'ac', 'x', 'y',
];
const resultFields = [
  ...identity, 'total', 'roll_total', 'value', 'natural', 'natural_roll',
  'created_at', 'updated_at', 'rolled_at', 'timestamp',
];

function fieldsFrom(row, keys) {
  const result = {};
  for (const key of keys) {
    const value = row[key];
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) result[key] = value;
  }
  return result;
}

const isRow = row => row && typeof row === 'object' && !Array.isArray(row);

function publicResult(row) {
  const result = fieldsFrom(row, resultFields);
  for (const key of ['visibleRolls', 'rolls']) {
    if (Array.isArray(row[key])) {
      result[key] = row[key].filter(isRow).map(die => fieldsFrom(die, ['sides', 'result', 'dropped']));
    }
  }
  return result;
}

export function publicDisplayRoster(mode, payload) {
  if (!Array.isArray(payload?.party) && !(mode === 'group-check' && Array.isArray(payload?.results))) return payload;
  const scene = { ...payload };
  if (Array.isArray(scene.party)) {
    // Check visibility before dropping the original flags.
    scene.party = scene.party.filter(isRow).filter(isPlayerVisibleCombatToken).map(row => fieldsFrom(row, partyFields));
  }
  if (mode === 'group-check' && Array.isArray(scene.results)) {
    scene.results = scene.results.filter(isRow).map(publicResult);
  }
  return scene;
}
