/**
 * Copy a Homebrew Workshop monster, NPC or custom rule into one of the GM's
 * campaigns.
 *
 * The Workshop saves these three types to the GM's own library, which only
 * the Workshop reads, so they never reached a campaign's bestiary, NPC
 * roster or rules. Sending makes a one-off copy through the campaign's
 * existing create routes: editing the library entry later does not change
 * the copy. Only what the GM wrote is copied; nothing is filled in.
 */

export const SENDABLE_TYPES = ['monster', 'npc', 'custom_rule'];

const ABILITY_ORDER = [['str', 'STR'], ['dex', 'DEX'], ['con', 'CON'], ['int', 'INT'], ['wis', 'WIS'], ['cha', 'CHA']];

const text = (value) => (value === undefined || value === null ? '' : String(value).trim());
const list = (value) => (Array.isArray(value) ? value.filter(Boolean) : []);
const wholeNumber = (value) => {
  const parsed = Number.parseInt(String(value ?? '').trim(), 10);
  return Number.isFinite(parsed) ? parsed : undefined;
};
const entryLine = (entry) => {
  if (typeof entry === 'string') return entry.trim();
  const name = text(entry?.name || entry?.title);
  const body = text(entry?.description || entry?.rules_text || entry?.text);
  return [name && `${name}.`, body].filter(Boolean).join(' ');
};
const section = (title, entries) => {
  const lines = list(entries).map(entryLine).filter(Boolean);
  return lines.length ? `${title}\n${lines.join('\n')}` : '';
};
const labelled = (label, value) => {
  const shown = Array.isArray(value) ? list(value).map(entryLine).filter(Boolean).join('; ') : text(value);
  return shown ? `${label}: ${shown}` : '';
};
const withoutEmpty = (record) => Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined && value !== ''));

/** A Workshop monster as a campaign custom creature. */
export function monsterToCreature(draft = {}) {
  const scores = draft.abilities && typeof draft.abilities === 'object' ? draft.abilities : {};
  const scoreLine = ABILITY_ORDER
    .filter(([key]) => scores[key] !== undefined && scores[key] !== '')
    .map(([key, label]) => `${label} ${scores[key]}`)
    .join(' · ');
  const statBlock = [
    scoreLine,
    section('Traits', draft.traits),
    section('Actions', draft.actions),
    section('Bonus actions', draft.bonus_actions),
    section('Reactions', draft.reactions),
    section('Legendary actions', draft.legendary_actions),
    section('Lair actions', draft.lair_actions),
  ].filter(Boolean).join('\n\n');
  return withoutEmpty({
    name: text(draft.name),
    cr: text(draft.challenge_rating),
    hp: wholeNumber(draft.hit_points),
    ac: wholeNumber(draft.armor_class),
    type: text(draft.creature_type),
    size: text(draft.size),
    speed: text(draft.speed),
    abilities: statBlock,
    description: text(draft.description),
  });
}

/** A Workshop NPC as a campaign NPC. The GM-only details go in its notes. */
export function npcToCampaignNpc(draft = {}) {
  const image = text(draft.image_url);
  const notes = [
    labelled('Faction', draft.faction),
    labelled('Voice', draft.voice),
    labelled('Mannerisms', draft.mannerisms),
    labelled('Ideal', draft.ideal),
    labelled('Bond', draft.bond),
    labelled('Flaw', draft.flaw),
    labelled('Wants', draft.wants),
    labelled('Fears', draft.fears),
    labelled('Secret', draft.secret),
    labelled('Quest hooks', draft.quest_hooks),
    labelled('Stat notes', draft.stat_hint),
  ].filter(Boolean).join('\n');
  return withoutEmpty({
    name: text(draft.name),
    image_url: image,
    portrait_url: image,
    race: text(draft.ancestry),
    role: text(draft.role),
    location: text(draft.location),
    appearance: text(draft.appearance),
    personality: text(draft.personality),
    description: text(draft.description),
    notes,
    combat_ready: text(draft.combat_role) ? text(draft.combat_role) !== 'noncombatant' : undefined,
  });
}

/**
 * A Workshop custom rule as a campaign rule. Campaign rules are readable by
 * the campaign's players, so the rule's GM notes are left out.
 */
export function ruleToCampaignRule(draft = {}) {
  const content = [
    text(draft.summary),
    text(draft.rule_text),
    labelled('When', draft.trigger),
    labelled('Resolution', draft.resolution),
    section('Examples', draft.examples),
  ].filter(Boolean).join('\n\n');
  return { name: text(draft.name) || 'Custom rule', content, source_type: 'homebrew_workshop' };
}

/** The campaign route and body for sending one entry, or null if it can't be sent. */
export function campaignCopyRequest(type, draft, campaignId) {
  if (!campaignId || !text(draft?.name)) return null;
  const root = `/campaigns/${encodeURIComponent(campaignId)}`;
  if (type === 'monster') return { url: `${root}/custom-creatures`, body: monsterToCreature(draft), place: 'custom creatures' };
  if (type === 'npc') return { url: `${root}/npcs`, body: npcToCampaignNpc(draft), place: 'NPCs' };
  if (type === 'custom_rule') {
    const body = ruleToCampaignRule(draft);
    return body.content ? { url: `${root}/custom-rules`, body, place: 'campaign rules' } : null;
  }
  return null;
}
