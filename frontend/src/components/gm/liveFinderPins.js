import { getAuthToken, sessionSubject } from '@/lib/auth';

const pinnable = ['npc', 'location', 'handout', 'item', 'customItem', 'map', 'note'];
export const canPin = record => pinnable.includes(record?.kind) && typeof record.id === 'string' && Boolean(record.id);
export const sameRecord = (left, right) => left.kind === right.kind && left.id === right.id;

export function pinKey(campaignId) {
  const account = sessionSubject(getAuthToken());
  return account && campaignId ? `gm.livePins.v1.${JSON.stringify([account, campaignId])}` : '';
}

// Device preferences only. Names, private text and attachments must always be
// resolved from the current GM's campaign reads, never restored from pins.
export function readPins(key) {
  if (!key) return [];
  const saved = JSON.parse(localStorage.getItem(key) || '[]');
  if (!Array.isArray(saved)) throw new Error('Invalid pin list');
  return saved.filter(canPin).map(({ kind, id }) => ({ kind, id }));
}

export function changePin(key, campaignId, record, remove) {
  if (!key || key !== pinKey(campaignId) || !canPin(record)) throw new Error('Account changed');
  const pins = readPins(key).filter(pin => !sameRecord(pin, record));
  if (!remove) pins.unshift({ kind: record.kind, id: record.id });
  if (pins.length) localStorage.setItem(key, JSON.stringify(pins));
  else localStorage.removeItem(key);
  return pins;
}
