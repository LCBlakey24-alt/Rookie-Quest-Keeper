// A reusable encounter can run many times. Keep the public battle reference
// independent of the scenario, campaign name, account and GM-only metadata.
export const isBattleId = id => typeof id === 'string' && /^rqk-battle-[a-f0-9]{32}$/.test(id);

export function newBattleId() {
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else {
    // Compatibility with legacy browsers. This ID grants no access.
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return 'rqk-battle-' + Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
}
