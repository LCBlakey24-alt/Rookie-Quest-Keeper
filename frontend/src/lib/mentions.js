/**
 * @mentions in GM notes: type "@" and a few letters to pick an NPC, place or
 * quest from the campaign library. Picking only inserts "@Name" into the text
 * the GM is writing; nothing in the campaign changes. Saved notes then show
 * those names as links back to the record.
 */

export const MENTION_KINDS = {
  npc: { label: 'NPC', tab: 'npcs' },
  location: { label: 'Place', tab: 'maps' },
  quest: { label: 'Quest', tab: 'story-arcs' },
};

const clean = (value) => String(value ?? '').trim();
const list = (value) => (Array.isArray(value) ? value : []);

/** Every NPC, place and quest with a usable name, longest names first. */
/** When a record was last edited (or created), as an ISO string, or ''. */
export function editedAt(record) {
  return clean(record?.updated_at || record?.created_at);
}

export function buildMentionIndex({ npcs = [], locations = [], quests = [] } = {}) {
  const seen = new Set();
  const rows = [
    ...list(npcs).map((record) => ({ kind: 'npc', id: record?.id, name: clean(record?.name), updated: editedAt(record) })),
    ...list(locations).map((record) => ({ kind: 'location', id: record?.id, name: clean(record?.name), updated: editedAt(record) })),
    ...list(quests).map((record) => ({ kind: 'quest', id: record?.id, name: clean(record?.title || record?.name), updated: editedAt(record) })),
  ];
  return rows
    .filter((row) => row.name && !row.name.includes('@') && row.name.length <= 80)
    .filter((row) => {
      const key = `${row.kind}:${row.name.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => b.name.length - a.name.length || a.name.localeCompare(b.name));
}

/**
 * The mention being typed at the caret, as { start, query }, or null. "@" must
 * start a word, and the query may hold up to three spaces ("@Mara Quill of").
 */
export function activeMentionQuery(text, caret) {
  const before = String(text ?? '').slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  if (at > 0 && !/\s|[([{"']/.test(before[at - 1])) return null;
  const query = before.slice(at + 1);
  if (query.length > 40 || /[\n@]/.test(query) || (query.match(/ /g) || []).length > 3 || /^\s/.test(query)) return null;
  return { start: at, query };
}

/** Up to `limit` index rows for a query: names that start with it first. */
export function mentionMatches(index, query, limit = 6) {
  const needle = clean(query).toLowerCase();
  const rows = list(index);
  if (!needle) return [...rows].sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit);
  const starts = rows.filter((row) => row.name.toLowerCase().startsWith(needle));
  const words = rows.filter((row) => !starts.includes(row) && row.name.toLowerCase().split(/\s+/).some((word) => word.startsWith(needle)));
  const anywhere = rows.filter((row) => !starts.includes(row) && !words.includes(row) && row.name.toLowerCase().includes(needle));
  const byName = (a, b) => a.name.localeCompare(b.name);
  return [...starts.sort(byName), ...words.sort(byName), ...anywhere.sort(byName)].slice(0, limit);
}

/** Replace the typed "@query" with "@Name " and return the new text and caret. */
export function insertMention(text, start, caret, name) {
  const value = String(text ?? '');
  const inserted = `@${name} `;
  const after = value.slice(caret).replace(/^ /, '');
  return { text: `${value.slice(0, start)}${inserted}${after}`, caret: start + inserted.length };
}

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Split note text into plain parts and mention parts. Only "@Name" for a name
 * in the index counts; any other "@word" stays plain text.
 */
export function splitMentions(text, index) {
  const value = String(text ?? '');
  const rows = list(index);
  if (!rows.length || !value.includes('@')) return [{ text: value }];
  const byName = new Map();
  rows.forEach((row) => { if (!byName.has(row.name.toLowerCase())) byName.set(row.name.toLowerCase(), row); });
  const pattern = new RegExp(`(^|[\\s([{"'])@(${rows.map((row) => escapeRegExp(row.name)).join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
  const parts = [];
  let last = 0;
  let match = pattern.exec(value);
  while (match) {
    const start = match.index + match[1].length;
    if (start > last) parts.push({ text: value.slice(last, start) });
    parts.push({ text: `@${match[2]}`, mention: byName.get(match[2].toLowerCase()) });
    last = start + 1 + match[2].length;
    match = pattern.exec(value);
  }
  if (last < value.length) parts.push({ text: value.slice(last) });
  return parts;
}
