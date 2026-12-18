/**
 * A one-time "open this record" request between Creation Mode tabs: the
 * campaign finder or an @mention asks for an NPC, place or quest, and that
 * tab opens it when it next loads. It is the GM's own view state only; no
 * campaign data changes. Kinds match lib/mentions.js: npc, location, quest.
 */
const keyFor = (campaignId) => `gm.prepFocus.${campaignId}`;

function storage() {
  try { return window.localStorage; } catch { return null; }
}

export function requestPrepFocus(campaignId, record) {
  const store = storage();
  if (!store || !campaignId || !record?.kind || !record?.id) return;
  try { store.setItem(keyFor(campaignId), JSON.stringify({ kind: record.kind, id: String(record.id) })); } catch { /* best effort */ }
}

function read(campaignId) {
  const store = storage();
  if (!store || !campaignId) return null;
  try { return JSON.parse(store.getItem(keyFor(campaignId)) || 'null'); } catch { return null; }
}

/** The requested id for this kind, without using it up (e.g. to pick a sub-tab). */
export function peekPrepFocus(campaignId, kind) {
  const focus = read(campaignId);
  return focus?.kind === kind ? focus.id : '';
}

/** The requested id for this kind, used up so it only opens once. */
export function takePrepFocus(campaignId, kind) {
  const id = peekPrepFocus(campaignId, kind);
  if (id) {
    try { storage()?.removeItem(keyFor(campaignId)); } catch { /* best effort */ }
  }
  return id;
}
